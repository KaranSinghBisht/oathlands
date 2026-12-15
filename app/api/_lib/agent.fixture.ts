/**
 * Shared rig for the agent-path tests: a mocked RPC that replays each submitted transaction's memo on one match
 * account, with switches for the failures the relay must tell apart. Import it before any relay module.
 */
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { Keypair, VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import idl from "../../idl/realms.json" with { type: "json" };
import wasm from "../../wasm/node/oathlands.js";
import type { Context } from "./agent-view.ts";

process.env.PROGRAM_ID ??= "Hv4RYJm87qQbCvKkXm4CeJMbCwzfnoL6ebF6MmJ9nu3Z";
process.env.SOLANA_RPC_URL = "http://rpc.test";
export const payer = Keypair.generate();
process.env.RELAY_FEE_PAYER = JSON.stringify([...payer.secretKey]);

const { matchAddress, ix } = await import("./program.ts");
const { localMetrics } = await import("./rpc.ts");
const { resetStrikes } = await import("./strikes.ts");

type Rpc = { method: string; params: unknown[] };
export const calls: Rpc[] = [];
const hash = Keypair.generate().publicKey.toBase58();
const disc = Buffer.from(idl.accounts[0].discriminator);
/** `lost`: the node applies it but the response is lost; `busy`: every send answers 429; `payer`: the fee payer is empty. */
/** `maxOrders`: the node's preflight runs out of compute on a transaction with more orders than this. */
/**
 * `slot` rises with every applied transaction and `history` keeps each state by slot. `lagTo`: a lagging node that
 * serves the newest state at or before that slot; a read that asks for a newer `minContextSlot` gets the node's error.
 */
export const rig = {
  send: "ok" as "ok" | "lost" | "busy" | "payer", failConfirmation: false, failRead: false,
  state: Buffer.alloc(0) as Buffer, maxOrders: Infinity,
  slot: 30, history: [] as { slot: number; state: Buffer }[], lagTo: undefined as number | undefined,
};
export const MATCH = matchAddress(Buffer.alloc(16, 4));
export const now = () => BigInt(Math.floor(Date.now() / 1_000));

/** The account as the node serves it, or the node's error when it is behind the asked `minContextSlot`. */
function account(call: Rpc & { id: string }): Response {
  const lagging = rig.lagTo === undefined ? undefined : rig.history.filter(entry => entry.slot <= rig.lagTo!).at(-1);
  const served = lagging ?? { slot: rig.slot, state: rig.state };
  const asked = (call.params[1] as { minContextSlot?: number } | undefined)?.minContextSlot ?? 0;
  if (asked > served.slot) {
    return Response.json({ jsonrpc: "2.0", id: call.id,
      error: { code: -32016, message: "Minimum context slot has not been reached", data: { contextSlot: served.slot } } });
  }
  const data = Buffer.concat([disc, served.state]);
  return Response.json({ jsonrpc: "2.0", id: call.id, result: { context: { slot: served.slot }, value: { executable: false,
    owner: process.env.PROGRAM_ID, lamports: 1, data: [data.toString("base64"), "base64"], rentEpoch: 0 } } });
}

/** Signatures already applied, with their slot: the cluster deduplicates a transaction sent again with the same bytes. */
export const applied = new Map<string, number>();

/** Checks that each signed agent order matches its replay memo and move guard, then replays the memo. */
function applySubmitted(wire: unknown) {
  const tx = VersionedTransaction.deserialize(Buffer.from(String(wire), "base64"));
  const signature = bs58.encode(tx.signatures[0]);
  if (applied.has(signature)) return hash;
  const { message } = tx;
  const ixs = message.compiledInstructions;
  const memo = Buffer.from(ixs.at(-1)!.data).toString();
  type Logged = { seat: number; order: never; why: string | null; whyDropped: boolean };
  const steps = JSON.parse(wasm.memoDecode(memo)).steps as { order?: Logged }[];
  assert.equal(ixs.length, steps.length + 2, "one on-chain instruction per memo step");
  const expected = wasm.moveCounter(rig.state, 0);
  for (const [i, entry] of steps.entries()) {
    if (!entry.order || entry.order.seat !== 0) continue;
    const authority = message.staticAccountKeys[ixs[i + 1].accountKeyIndexes[1]];
    assert.equal(wasm.signerSeat(rig.state, authority.toBytes()), 0);
    // A compact memo drops its copy of the why; the signed order still carries it.
    if (entry.order.whyDropped) continue;
    const actual = ix.order(MATCH, authority, entry.order.order, entry.order.why, expected + i, null);
    assert.deepEqual(Buffer.from(ixs[i + 1].data), actual.data, "the signed order and move guard match the replay");
  }
  rig.state = Buffer.from(wasm.replayApply(rig.state, memo, now(), new Uint8Array()));
  applied.set(signature, ++rig.slot);
  rig.history.push({ slot: rig.slot, state: rig.state });
  return hash;
}

function sendReply(call: Rpc & { id: string }): Response | undefined {
  if (rig.send === "busy") return new Response("Too many requests", { status: 429 });
  const { message } = VersionedTransaction.deserialize(Buffer.from(String(call.params[0]), "base64"));
  if (message.compiledInstructions.length - 2 > rig.maxOrders) {
    return Response.json({ jsonrpc: "2.0", id: call.id, error: { code: -32002,
      message: "Transaction simulation failed: Error processing Instruction 1: Program failed to complete",
      data: { err: { InstructionError: [1, "ProgramFailedToComplete"] },
        logs: ["Program log: Instruction: Order", "Program failed: exceeded CUs meter at BPF instruction"] } } });
  }
  if (rig.send === "payer") {
    return Response.json({ jsonrpc: "2.0", id: call.id, error: { code: -32002,
      message: "Transaction simulation failed: Attempt to debit an account but found no record of a prior credit.",
      data: { err: "AccountNotFound", logs: [] } } });
  }
  if (rig.send === "lost") {
    applySubmitted(call.params[0]);
    return new Response("gateway unavailable", { status: 503 });
  }
  return undefined;
}

globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
  const call = JSON.parse(String(init?.body)) as Rpc & { id: string };
  calls.push(call);
  if (call.method === "sendTransaction") {
    const special = sendReply(call);
    if (special) return special;
  }
  if (rig.failConfirmation && call.method === "getSignatureStatuses") throw new Error("status unavailable");
  if (rig.failRead && call.method === "getAccountInfo") throw new Error("snapshot unavailable");
  let result: unknown;
  switch (call.method) {
    case "getLatestBlockhash": result = { context: { slot: 1 }, value: { blockhash: hash, lastValidBlockHeight: 1_000 } }; break;
    case "sendTransaction": result = applySubmitted(call.params[0]); break;
    case "getSignatureStatuses":
      result = { context: { slot: rig.slot }, value: (call.params[0] as string[]).map(sig => applied.has(sig)
        ? { slot: applied.get(sig), confirmations: 10, err: null, confirmationStatus: "confirmed" } : null) };
      break;
    case "getAccountInfo": return account(call);
    default: throw new Error(`unexpected RPC ${call.method}`);
  }
  return Response.json({ jsonrpc: "2.0", id: call.id, result });
}) as typeof fetch;

/** No house bots: the crank leaves a match alone unless the relay's fee payer created it. */
export function silence(state: Uint8Array) {
  const copy = Buffer.alloc(state.length);
  copy.set(state);
  copy.fill(0, 48, 80);
  return copy;
}

export function lobbyMatch(): Context {
  const agent = Keypair.generate();
  const lobby = wasm.simNew(JSON.stringify({ seats: 3, agents: 1, length: "skirmish" }), payer.publicKey.toBytes(), now());
  const state = wasm.simJoin(lobby, agent.publicKey.toBytes(), "Byte Scout", now());
  return { match: MATCH, authority: agent, snapshot: { state: Buffer.from(state), slot: 7 }, seat: 0 };
}

/**
 * A fresh round-1 turn; `startedAgo` seconds since the round began. Every test starts with no strikes counted.
 * `bots`: the relay's crank plays the house bots and turns the round, as in a real match.
 */
export function playingMatch(startedAgo = 0n, bots = false) {
  resetStrikes();
  // Each test is its own chain: the same transaction in an earlier test is not a duplicate here.
  applied.clear();
  Object.assign(rig, { slot: 30, lagTo: undefined });
  const ctx = lobbyMatch();
  const picked = wasm.simPickRealm(ctx.snapshot.state, 0, 3);
  const started = Buffer.from(wasm.simStart(picked, new Uint8Array(32).fill(9), now() - startedAgo));
  ctx.snapshot.state = bots ? started : silence(started);
  rig.state = ctx.snapshot.state;
  rig.history = [{ slot: rig.slot, state: rig.state }];
  return ctx;
}

/** `state` with the creator of `from`, so the crank plays house bots again after `apply` or `exhaust`. */
export function withCreator(state: Buffer, from: Buffer) {
  const copy = Buffer.from(state);
  from.copy(copy, 48, 48, 80);
  return copy;
}

export function orderOf(state: Buffer, action: string, params: Record<string, unknown>) {
  const parsed = JSON.parse(wasm.parseAction(state, 0, action, JSON.stringify(params))) as { order?: unknown; error?: string };
  if (!parsed.order) throw new Error(parsed.error ?? "no order");
  return JSON.stringify(parsed.order);
}

export function apply(state: Buffer, action: string, params: Record<string, unknown>) {
  return silence(Buffer.from(wasm.simApply(state, 0, orderOf(state, action, params), now())));
}

/** The advisers' plan in a state. */
export function planOf(state: Buffer) {
  return JSON.parse(wasm.agentView(state, 0, now(), MATCH.text)).counsel.plan as
    { action: string; params: Record<string, string>; because?: string | null; grave?: boolean }[];
}

/** Spends every routine step the advisers would take, so only the turn ending is left. */
export function exhaust(state: Buffer) {
  let current = state;
  for (let i = 0; i < 12; i++) {
    const step = planOf(current).find(s => !s.grave && !["end_turn", "wait"].includes(s.action) &&
      ["move", "recruit", "build", "found_city", "upgrade_city", "research", "advance_age"].includes(s.action));
    if (!step) return current;
    current = apply(current, step.action, step.params);
  }
  throw new Error("the plan did not run out");
}

/** Runs `work` and counts its RPC calls and submitted transactions. */
export async function counted<T>(work: () => Promise<T>) {
  calls.length = 0;
  const metrics = { calls: 0, submitted: 0, rateLimited: 0 };
  const result = await localMetrics.run(metrics, work);
  return { result, calls: metrics.calls, sent: calls.filter(call => call.method === "sendTransaction").length };
}

/** Replaces the advisers' plan in every view for the rest of the test; the rules still check and replay orders. */
export function advise(t: TestContext, plan: readonly object[]) {
  const original = wasm.agentView;
  t.mock.method(wasm, "agentView", (...args: Parameters<typeof original>) => {
    const view = JSON.parse(original(...args));
    if (view.counsel) view.counsel.plan = plan;
    return JSON.stringify(view);
  });
}

export const YOUR_TURN = "It is your turn: call follow_counsel, or give your own order.";
export type Reply = { error: string | null; next: string; moveNumber: number; round: number;
  carriedOut?: { action: string; params: Record<string, string> }[]; you: { turnEnded: boolean; status: string; outcome: string | null } };
export const reply = (result: { payload: object }) => result.payload as unknown as Reply;
