import {
  ComputeBudgetProgram, TransactionInstruction, TransactionMessage, VersionedTransaction, type SendTransactionError,
  type BlockhashWithExpiryBlockHeight, type Keypair, type SignatureStatus,
} from "@solana/web3.js";
import bs58 from "bs58";
import { feePayer } from "./config.ts";
import { reportError } from "./http.ts";
import { noteLanded } from "./landed.ts";
import {
  attemptOutcome, NotSubmitted, payerFailure, payerProblem, payerRecovered, refusalOf, TxFailure, TxTooLarge, Unconfirmed,
} from "./outcomes.ts";
import { delay, rpc, RpcDeadline, rpcMetrics, rpcProblem, within } from "./rpc.ts";

export {
  NotSubmitted, PAYER_SECONDS, PAYER_UNAVAILABLE, PayerFailure, submitFailure, TxFailure, TxTooLarge, Unconfirmed,
  type SubmitFailure,
} from "./outcomes.ts";

type Blockhash = BlockhashWithExpiryBlockHeight;
type StatusResult = { context: { slot: number }; value: (SignatureStatus | null)[] };
type Receipt = { signature: string; slot: number };
type Batch = { signatures: string[]; deadline: number; result: Promise<StatusResult> };

/** A shared blockhash load outlives the caller that started it, so a slow answer still serves the next one. */
const BLOCKHASH_MS = 8_000;
/** Time kept after the last submission attempt for at least one confirmation poll. */
const CONFIRM_RESERVE = 1_000;
const SEND_ATTEMPTS = 6;
/** One poll may take this long on a slow node; the fetch itself is capped at 4 s. */
const POLL_MS = 4_000;

let cached: { blockhash: Blockhash; expires: number } | undefined;
let loading: Promise<Blockhash> | undefined;
let batch: Batch | undefined;

function blockhash(deadline: number): Promise<Blockhash> {
  if (cached && cached.expires > Date.now()) return Promise.resolve(cached.blockhash);
  loading ??= rpc(Date.now() + BLOCKHASH_MS, conn => conn.getLatestBlockhash()).then(blockhash => {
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

export function computeExceeded(error: unknown): boolean {
  return error instanceof TxFailure &&
    /ComputationalBudgetExceeded|exceeded CUs|exceeded (?:the )?compute|comput(?:e|ational) budget exceeded|meter exceeded|maximum number of instructions/iu
      .test([JSON.stringify(error.code), ...error.logs].join(" "));
}

type Delivery = { accepted: boolean; maybe: boolean; problem?: string; blockhash?: boolean };

/**
 * Sends the same signed bytes until a node takes them, retrying rate limits and transport failures while time is
 * left for a confirmation poll. One signature can land only once, so a resend is never a second move.
 */
async function deliver(wire: Uint8Array, until: number): Promise<Delivery> {
  const delivery: Delivery = { accepted: false, maybe: false };
  for (let attempt = 0; attempt < SEND_ATTEMPTS && Date.now() < until; attempt++) {
    try {
      await rpc(until, conn => conn.sendRawTransaction(wire, { preflightCommitment: "confirmed", maxRetries: 2 }), "submit");
      const metrics = rpcMetrics();
      if (metrics) metrics.submitted++;
      return { ...delivery, accepted: true };
    } catch (error) {
      const outcome = attemptOutcome(error);
      if (outcome === "accepted") return { ...delivery, accepted: true };
      // Once an earlier copy may have reached a node, a later copy's refusal does not decide: its signature does.
      if ((outcome === "blockhash" || outcome === "rules" || outcome === "payer") && delivery.maybe) return delivery;
      if (outcome === "blockhash") return { ...delivery, blockhash: true };
      if (outcome === "rules" || outcome === "payer") throw refusalOf(outcome, error as SendTransactionError);
      delivery.maybe ||= outcome === "maybe";
      delivery.problem = rpcProblem(error) ?? delivery.problem;
    }
    try {
      // A 429 also sets the shared cooldown that the next request waits out.
      await delay(150 * 2 ** attempt + Math.random() * 100, until);
    } catch {
      break;
    }
  }
  return delivery;
}

async function lookup(signature: string, deadline: number) {
  return rpc(deadline, conn => conn.getTransaction(signature, {
    commitment: "confirmed", maxSupportedTransactionVersion: 0,
  })).catch(() => null);
}

/** Polls continue through rate limits and transport failures; only an unrecognised error ends them. */
function pollFailed(error: unknown): null {
  if (!rpcProblem(error)) throw error;
  return null;
}

async function confirm(signature: string, deadline: number): Promise<Receipt> {
  await delay(830, deadline);
  for (let attempt = 0; Date.now() < deadline; attempt++) {
    const status = await nextStatus(signature, Math.min(deadline, Date.now() + POLL_MS)).catch(pollFailed);
    const confirmed = status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized";
    if (confirmed && !status.err) return { signature, slot: status.slot };
    // The transaction itself is read only when it can tell more than the status: the logs of a failure, or a status
    // that is still missing (the public RPC limits these reads per method).
    const lagging = !status && (attempt === 1 || attempt % 3 === 2);
    const tx = confirmed || lagging ? await lookup(signature, Math.min(deadline, Date.now() + POLL_MS)) : null;
    if (tx?.meta && !tx.meta.err && !status?.err) return { signature, slot: tx.slot };
    if (tx?.meta?.err || (confirmed && status.err)) {
      throw new TxFailure(tx?.meta?.err ?? status?.err, tx?.meta?.logMessages ?? []);
    }
    await delay(650, deadline);
  }
  throw new RpcDeadline();
}

/** After a node may have taken the transaction: confirmed, refused on chain, or unconfirmed (it may still land). */
async function settle(signature: string, deadline: number): Promise<Receipt> {
  try {
    const receipt = await confirm(signature, deadline);
    payerRecovered();
    return receipt;
  } catch (error) {
    if (error instanceof TxFailure) throw payerProblem(error) ? payerFailure() : error;
    if (!rpcProblem(error)) reportError("confirm", error);
    throw new Unconfirmed(signature);
  }
}

function signed(instructions: TransactionInstruction[], units: number, hash: string, signer?: Keypair) {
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
  return { wire, signature: bs58.encode(tx.signatures[0]) };
}

/** Why nothing was sent, naming the send-by time when that is what cut the attempts short. */
function notSent(problem: string | undefined, sendBy: number) {
  return new NotSubmitted(Date.now() >= sendBy ? "send-by" : problem);
}

async function recentBlockhash(until: number, sendBy: number) {
  try {
    return (await blockhash(until)).blockhash;
  } catch (error) {
    throw notSent(rpcProblem(error) ?? "blockhash", sendBy);
  }
}

/**
 * Resolves once the transaction is confirmed. Otherwise throws `TxFailure` (refused by the chain), `TxTooLarge`,
 * `NotSubmitted` (nothing can land), `Unconfirmed` (it may still land) or `PayerFailure`. No submission attempt
 * starts at or after `sendBy` (epoch ms; a turn ending must reach a node before its round's clock), and a 429
 * cooldown that runs past it ends the attempts: then the outcome is `NotSubmitted("send-by")` unless an earlier copy
 * may already have been accepted, in which case its signature decides.
 */
export async function send(
  instructions: TransactionInstruction[], units: number, deadline: number, signer?: Keypair, sendBy = Infinity,
): Promise<Receipt> {
  const until = Math.min(deadline - CONFIRM_RESERVE, sendBy);
  for (let attempt = 0; ; attempt++) {
    if (Date.now() >= sendBy) throw new NotSubmitted("send-by");
    const hash = await recentBlockhash(until, sendBy);
    const { wire, signature } = signed(instructions, units, hash, signer);
    const delivery = await deliver(wire, until);
    // Re-signing makes a new signature, so only when no earlier attempt can have reached a node.
    if (delivery.blockhash && !delivery.maybe) {
      if (cached?.blockhash.blockhash === hash) cached = undefined;
      if (attempt >= 1) throw notSent("blockhash", sendBy);
      continue;
    }
    if (!delivery.accepted && !delivery.maybe) throw notSent(delivery.problem, sendBy);
    const receipt = await settle(signature, deadline);
    try {
      noteLanded(instructions, receipt.signature, receipt.slot);
    } catch (error) {
      reportError("landed-note", error);
    }
    return receipt;
  }
}
