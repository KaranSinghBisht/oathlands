/**
 * RPC hooks for the agent race tests: each test forces one interleaving (a refusal, a late advance, a failed read)
 * on top of the rig in agent.fixture.ts. Import after the fixture.
 */
import { VersionedTransaction } from "@solana/web3.js";
import wasm from "../../wasm/node/oathlands.js";
import { MATCH, now, rig } from "./agent.fixture.ts";

const { logMemo, step } = await import("./memo.ts");
const { matchHeader } = await import("./program.ts");

/** The rig's own RPC, for a hook that lets a call through after looking at it. */
export const base = globalThis.fetch;
export type Hook = (method: string, init: { body?: unknown }) => Promise<Response | undefined>;
let hook: Hook = async () => undefined;
globalThis.fetch = (async (url: unknown, init?: { body?: unknown }) => {
  const call = JSON.parse(String(init?.body)) as { method: string };
  return await hook(call.method, init ?? {}) ?? base(url as string, init as RequestInit);
}) as typeof fetch;

export const ROUND_OVER = "this round's 300 seconds are up; end_turn or wait for the next round";

/** The node's preflight refusal of instruction `instruction` with the engine's sentence. */
export function refusal(instruction: number, sentence: string, code = "TurnEnded", number = 6015) {
  return Response.json({ jsonrpc: "2.0", id: "x", error: { code: -32002,
    message: `Transaction simulation failed: Error processing Instruction ${instruction}: custom program error: 0x${number.toString(16)}`,
    data: { err: { InstructionError: [instruction, { Custom: number }] }, logs: ["Program log: Instruction: Order",
      `Program log: ${sentence}`, `Program log: AnchorError occurred. Error Code: ${code}. Error Number: ${number}. Error Message: x.`] } } });
}

/** Another caller's crank confirming the round's advance on the rig chain, whose clock runs `ahead` of ours. */
export function advanceRound(ahead = 0n) {
  const memo = Buffer.from(logMemo("round", matchHeader(rig.state).round, [step.advance()]).data).toString();
  rig.state = Buffer.from(wasm.replayApply(rig.state, memo, now() + ahead, new Uint8Array()));
}

export const you = () => JSON.parse(wasm.agentView(rig.state, 0, now(), MATCH.text)).you as
  { turnEnded: boolean; ordersLeft: number };
const decoded = (init: { body?: unknown }) =>
  VersionedTransaction.deserialize(Buffer.from(String(JSON.parse(String(init.body)).params[0]), "base64"));
export const ordersIn = (wire: unknown) =>
  VersionedTransaction.deserialize(Buffer.from(String(wire), "base64")).message.compiledInstructions.length - 2;
/** An agent's transaction carries two signatures (the fee payer and the seat's key); the crank's carry one. */
export const byAgent = (init: { body?: unknown }) => decoded(init).signatures.length > 1;

/** Runs `work` with `next` as the RPC hook, then restores the plain rig. */
export async function hooked<T>(next: Hook, work: () => Promise<T>): Promise<T> {
  hook = next;
  try {
    return await work();
  } finally {
    hook = async () => undefined;
    Object.assign(rig, { send: "ok", maxOrders: Infinity, lagTo: undefined });
  }
}
