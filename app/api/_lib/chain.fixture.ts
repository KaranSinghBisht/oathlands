/**
 * A simulated chain for the relay's submission, plan and crank tests: match accounts by address, each signed
 * transaction landing once (its replay memo applied with the real rules), and `fault` to answer a call another way.
 * Importing it sets the relay's environment and replaces `fetch`, so import it before any relay module.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { Keypair, VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import idl from "../../idl/realms.json" with { type: "json" };
import * as wasm from "../../wasm/node/oathlands.js";

export const payer = Keypair.generate();
process.env.PROGRAM_ID = idl.address;
process.env.SOLANA_RPC_URL = "http://rpc.test";
process.env.RELAY_FEE_PAYER = JSON.stringify([...payer.secretKey]);
process.env.RELAY_SECRET = Buffer.alloc(32, 5).toString("hex");

const { matchAddress } = await import("./program.ts");

export type Call = { id: number | string; method: string; params: unknown[] };
export type Fault = (call: Call) => Response | undefined;
const MEMO = "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo";
const disc = Buffer.from(idl.accounts[0].discriminator);
export const now = () => BigInt(Math.floor(Date.now() / 1_000));
/** Match accounts by address; a transaction lands once per signature, as on a real cluster. */
export const chain = { states: new Map<string, Buffer>(), slot: 10, landed: new Map<string, number>(), latency: 0,
  calls: [] as Call[], wires: [] as string[], fault: undefined as Fault | undefined, lag: 0 };

export const rpcError = (call: Call, message: string) =>
  Response.json({ jsonrpc: "2.0", id: call.id, error: { code: -32002, message, data: { logs: [] } } });
export const httpStatus = (status: number) => new Response("unavailable", { status });

export function land(wire: string) {
  const tx = VersionedTransaction.deserialize(Buffer.from(wire, "base64"));
  const signature = bs58.encode(tx.signatures[0]);
  if (chain.landed.has(signature)) return signature;
  const keys = tx.message.staticAccountKeys;
  const program = tx.message.compiledInstructions.find(i => keys[i.programIdIndex].toBase58() === idl.address);
  const memo = tx.message.compiledInstructions.at(-1)!;
  if (program && keys[memo.programIdIndex].toBase58() === MEMO) {
    const address = matchAddress(Buffer.from(program.data.subarray(8, 24))).address.toBase58();
    const text = Buffer.from(memo.data).toString();
    chain.states.set(address, Buffer.from(wasm.replayApply(chain.states.get(address)!, text, now(), new Uint8Array(32).fill(9))));
  }
  chain.landed.set(signature, ++chain.slot);
  return signature;
}

class MinSlot extends Error {
  readonly slot: number;

  constructor(slot: number) {
    super("Minimum context slot has not been reached");
    this.slot = slot;
  }
}

function answer(call: Call): unknown {
  switch (call.method) {
    case "getLatestBlockhash": return { context: { slot: chain.slot }, value: { blockhash: payer.publicKey.toBase58(), lastValidBlockHeight: 1e9 } };
    case "sendTransaction":
      chain.wires.push(String(call.params[0]));
      return land(String(call.params[0]));
    case "getSignatureStatuses": return { context: { slot: chain.slot }, value: (call.params[0] as string[]).map(sig => chain.landed.has(sig)
      ? { slot: chain.landed.get(sig), confirmations: 1, err: null, confirmationStatus: "confirmed" } : null) };
    case "getTransaction": return null;
    case "getAccountInfo": {
      // A node `lag` slots behind answers a read that needs a newer slot the way an RPC node does.
      const min = (call.params[1] as { minContextSlot?: number } | undefined)?.minContextSlot;
      if (min !== undefined && min > chain.slot - chain.lag) throw new MinSlot(chain.slot - chain.lag);
      const state = chain.states.get(String(call.params[0]));
      return { context: { slot: chain.slot }, value: state ? { executable: false, owner: idl.address, lamports: 1, rentEpoch: 0,
        data: [Buffer.concat([disc, state]).toString("base64"), "base64"] } : null };
    }
    default: throw new Error(`unexpected RPC ${call.method}`);
  }
}

globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
  const call = JSON.parse(String(init?.body)) as Call;
  chain.calls.push(call);
  if (chain.latency) await sleep(chain.latency, undefined, { signal: init?.signal ?? undefined });
  const override = chain.fault?.(call);
  if (override) return override;
  try {
    return Response.json({ jsonrpc: "2.0", id: call.id, result: answer(call) });
  } catch (error) {
    if (!(error instanceof MinSlot)) throw error;
    return Response.json({ jsonrpc: "2.0", id: call.id, error: { code: -32016, message: error.message,
      data: { contextSlot: error.slot } } });
  }
}) as typeof fetch;

let matches = 30;
/** A fresh two-seat lobby with its agent joined and picked, so it is ready to start at once. */
export function readyLobby(fault?: Fault, latency = 0) {
  Object.assign(chain, { latency, calls: [], wires: [], fault, lag: 0 });
  const match = matchAddress(Buffer.alloc(16, matches++));
  let state = wasm.simNew(JSON.stringify({ seats: 2, agents: 1, length: "skirmish" }), payer.publicKey.toBytes(), now());
  state = wasm.simJoin(state, Keypair.generate().publicKey.toBytes(), "Scout", now());
  const snapshot = { state: Buffer.from(wasm.simPickRealm(state, 0, 1)), slot: chain.slot };
  chain.states.set(match.address.toBase58(), snapshot.state);
  return { match, snapshot };
}

/** The start lands; every later send is refused on its merits, so a crank settles right after starting. */
export const startOnly: Fault = call => call.method === "sendTransaction" && chain.wires.push(String(call.params[0])) > 1
  ? rpcError(call, "Transaction simulation failed: Error processing Instruction 1: custom program error: 0x1770") : undefined;

export const methods = (name: string) => chain.calls.filter(call => call.method === name);
export const failed = (work: Promise<unknown>) => work.then(() => undefined, (error: unknown) => error);

/** A preflight refusal of instruction `instruction` with the engine's sentence, as the program logs it. */
export function refusal(call: Call, instruction: number, sentence: string, code = "TurnEnded", number = 6015) {
  return Response.json({ jsonrpc: "2.0", id: call.id, error: { code: -32002,
    message: `Transaction simulation failed: Error processing Instruction ${instruction}: custom program error: 0x${number.toString(16)}`,
    data: { err: { InstructionError: [instruction, { Custom: number }] }, logs: ["Program log: Instruction: Order",
      `Program log: ${sentence}`, `Program log: AnchorError occurred. Error Code: ${code}. Error Number: ${number}. Error Message: x.`] } } });
}

/** A two-seat match in round 1 whose round began `startedAgo` seconds ago, with the agent at seat 0. */
export function playingMatch(startedAgo: bigint, fault?: Fault) {
  Object.assign(chain, { latency: 0, calls: [], wires: [], fault, lag: 0 });
  const agent = Keypair.generate();
  const match = matchAddress(Buffer.alloc(16, matches++));
  const at = now() - startedAgo;
  let state = wasm.simNew(JSON.stringify({ seats: 2, agents: 1, length: "skirmish" }), payer.publicKey.toBytes(), at - 5n);
  state = wasm.simJoin(state, agent.publicKey.toBytes(), "Scout", at - 5n);
  state = wasm.simStart(wasm.simPickRealm(state, 0, 1), new Uint8Array(32).fill(9), at);
  const snapshot = { state: Buffer.from(state), slot: chain.slot };
  chain.states.set(match.address.toBase58(), snapshot.state);
  return { match, agent, snapshot };
}
