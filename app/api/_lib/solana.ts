import {
  ComputeBudgetProgram, SendTransactionError, TransactionInstruction, TransactionMessage, VersionedTransaction,
  type BlockhashWithExpiryBlockHeight, type Keypair, type SignatureStatus,
} from "@solana/web3.js";
import bs58 from "bs58";
import { feePayer } from "./config.ts";
import { delay, rpc, RpcDeadline, rpcMetrics, rpcProblem, within } from "./rpc.ts";

type Blockhash = BlockhashWithExpiryBlockHeight;
type StatusResult = { context: { slot: number }; value: (SignatureStatus | null)[] };
type Receipt = { signature: string; slot: number };
type Batch = { signatures: string[]; deadline: number; result: Promise<StatusResult> };

let cached: { blockhash: Blockhash; expires: number } | undefined;
let loading: Promise<Blockhash> | undefined;
let batch: Batch | undefined;

export class TxFailure extends Error {
  readonly code: unknown;
  readonly logs: readonly string[];

  constructor(code: unknown, logs: readonly string[] = []) {
    super("Transaction was refused");
    this.code = code;
    this.logs = logs;
  }
}

export class TxTooLarge extends Error {}

function blockhash(deadline: number): Promise<Blockhash> {
  if (cached && cached.expires > Date.now()) return Promise.resolve(cached.blockhash);
  loading ??= rpc(deadline, conn => conn.getLatestBlockhash()).then(blockhash => {
    cached = { blockhash, expires: Date.now() + 20_000 };
    return blockhash;
  }).finally(() => { loading = undefined; });
  return within(loading, deadline, null).then(hash => {
    if (!hash) throw new RpcDeadline();
    return hash;
  });
}

function build(instructions: TransactionInstruction[], units: number, hash: string, signer?: Keypair) {
  const payer = feePayer();
  const message = new TransactionMessage({
    payerKey: payer.publicKey,
    recentBlockhash: hash,
    instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units }), ...instructions],
  }).compileToLegacyMessage();
  const tx = new VersionedTransaction(message);
  tx.sign(signer && !signer.publicKey.equals(payer.publicKey) ? [payer, signer] : [payer]);
  return tx;
}

function nextStatus(signature: string, deadline: number) {
  if (!batch) {
    const next: Batch = { signatures: [], deadline, result: Promise.resolve({ context: { slot: 0 }, value: [] }) };
    next.result = delay(70, deadline).then(() => {
      if (batch === next) batch = undefined;
      return rpc(next.deadline, conn => conn.getSignatureStatuses(next.signatures));
    }).finally(() => { if (batch === next) batch = undefined; });
    batch = next;
  }
  const next = batch;
  next.deadline = Math.max(next.deadline, deadline);
  let index = next.signatures.indexOf(signature);
  if (index < 0) index = next.signatures.push(signature) - 1;
  return within(next.result, deadline, null).then(result => result?.value[index]);
}

function blockhashExpired(error: unknown): boolean {
  return error instanceof Error && /blockhash not found|block height exceeded/i.test(error.message);
}

export function computeExceeded(error: unknown): boolean {
  return error instanceof TxFailure &&
    /ComputationalBudgetExceeded|exceeded CUs|exceeded (?:the )?compute|compute budget exceeded|meter exceeded|maximum number of instructions/iu
      .test([JSON.stringify(error.code), ...error.logs].join(" "));
}

async function submit(wire: Uint8Array, deadline: number): Promise<void> {
  try {
    await rpc(deadline, conn => conn.sendRawTransaction(wire, {
      preflightCommitment: "confirmed", maxRetries: 2,
    }), "submit");
    const metrics = rpcMetrics();
    if (metrics) metrics.submitted++;
  } catch (error) {
    if (blockhashExpired(error)) throw error;
    if (error instanceof SendTransactionError) throw new TxFailure(error.message, error.logs);
    // A transport failure may arrive after the validator received the transaction.
    const problem = rpcProblem(error);
    if (problem !== "timeout" && problem !== "network" && problem !== "rpc-unavailable") throw error;
  }
}

async function lookup(signature: string, deadline: number) {
  return rpc(deadline, conn => conn.getTransaction(signature, {
    commitment: "confirmed", maxSupportedTransactionVersion: 0,
  })).catch(() => null);
}

async function confirm(signature: string, deadline: number): Promise<Receipt> {
  await delay(830, deadline);
  for (let attempt = 0; Date.now() < deadline; attempt++) {
    const status = await nextStatus(signature, Math.min(deadline, Date.now() + 900)).catch(error => {
      const problem = rpcProblem(error);
      if (!problem || problem.startsWith("rpc-")) throw error;
      return null;
    });
    const confirmed = status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized";
    if (confirmed && !status.err) return { signature, slot: status.slot };

    if (confirmed || attempt === 1 || attempt % 3 === 2) {
      const tx = await lookup(signature, Math.min(deadline, Date.now() + 900));
      if (tx?.meta && !tx.meta.err && !status?.err) return { signature, slot: tx.slot };
      if (tx?.meta?.err || (confirmed && status.err)) {
        throw new TxFailure(tx?.meta?.err ?? status?.err, tx?.meta?.logMessages ?? []);
      }
    }
    await delay(650, deadline);
  }
  throw new RpcDeadline();
}

export async function send(
  instructions: TransactionInstruction[], units: number, deadline: number, signer?: Keypair,
): Promise<Receipt> {
  for (let attempt = 0; ; attempt++) {
    const { blockhash: hash } = await blockhash(deadline);
    let tx: VersionedTransaction;
    let wire: Uint8Array;
    try {
      tx = build(instructions, units, hash, signer);
      wire = tx.serialize();
    } catch (error) {
      if (error instanceof Error && /too (?:large|small)|overrun|out of (?:range|bounds)/i.test(error.message)) {
        throw new TxTooLarge();
      }
      throw error;
    }
    if (wire.length > 1_232) throw new TxTooLarge();
    const signature = bs58.encode(tx.signatures[0]);
    try {
      await submit(wire, deadline);
    } catch (error) {
      if (!(error instanceof SendTransactionError) || !blockhashExpired(error) || attempt >= 1) throw error;
      if (cached?.blockhash.blockhash === hash) cached = undefined;
      await delay(100, deadline);
      continue;
    }
    return confirm(signature, deadline);
  }
}

export async function simulate(instructions: TransactionInstruction[], units: number, deadline: number) {
  const { blockhash: hash } = await blockhash(deadline);
  const tx = build(instructions, units, hash);
  const { value } = await rpc(deadline, conn => conn.simulateTransaction(tx, {
    commitment: "confirmed", replaceRecentBlockhash: true,
  }));
  if (value.err) throw new TxFailure(value.err, value.logs ?? []);
}
