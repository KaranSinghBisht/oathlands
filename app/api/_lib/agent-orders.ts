import type { TransactionInstruction } from "@solana/web3.js";
import wasm from "../../wasm/node/oathlands.js";
import type { Context } from "./agent-view.ts";
import { reportError, type Params } from "./http.ts";
import { actionParams, RuleError, trimWhy } from "./input.ts";
import { logMemo, step } from "./memo.ts";
import { ix, Phase, readMatch, type Order } from "./program.ts";
import { transactionRefusal } from "./refusals.ts";
import { sendByOf } from "./plan.ts";
import { secondsNow, within } from "./rpc.ts";
import { NotSubmitted, PayerFailure, send, TxFailure, TxTooLarge, Unconfirmed } from "./solana.ts";

/** `sendBy`: a turn ending must start its send before the round's clock margin (agent-clock.ts). */
type Plan = { instructions: TransactionInstruction[]; smaller?: TransactionInstruction[]; units: number; sendBy?: number };
type Parsed = { error?: string; pickRealm?: number; order?: Order };
type Entry = { order: Order; why: string | null };

/**
 * `local`: the relay's own rules check refused it; `rejected`: the chain refused it. Both are rules refusals.
 * `unsent`: no attempt reached the node, so nothing can have landed. `unknown`: it may have landed.
 * `payer`: the relay's fee payer cannot pay. The last three are failures of the service, not of the agent.
 */
export type Failure = "unsent" | "unknown" | "payer";
/** `fresh`: `ctx` holds a read made after the submission (or nothing was sent), not the snapshot from before it. */
export type Result =
  | { kind: "applied"; ctx: Context; fresh: boolean }
  | { kind: "local" | "rejected"; ctx: Context; reason: string; fresh: boolean }
  | { kind: Failure; ctx: Context; fresh: boolean; clock?: boolean };
/** `clock`: a turn ending not sent because its round's send-by time had passed; the round ends without it. */
export type Submitted = { kind: "rejected"; reason: string } | { kind: Failure; clock?: boolean };

export const TOO_LARGE = "This order is too large to send; shorten its why.";
const REFUSED = "The chain refused this action.";

/** The order a request stands for, checked against the rules on the current state. Throws `RuleError` if refused. */
export function parse(ctx: Context, action: string, body: Params): Parsed {
  const parsed: Parsed = JSON.parse(wasm.parseAction(ctx.snapshot.state, ctx.seat, action,
    JSON.stringify(actionParams(body))));
  if (parsed.error) throw new RuleError(parsed.error);
  if (parsed.order) {
    const reason = wasm.checkOrder(ctx.snapshot.state, ctx.seat, JSON.stringify(parsed.order), secondsNow());
    if (reason) throw new RuleError(reason);
  }
  return parsed;
}

function pick(ctx: Context, realm: number): Plan {
  const { match, authority, seat, snapshot } = ctx;
  if (wasm.phase(snapshot.state) !== Phase.Lobby) throw new RuleError("Realms can only be picked in the lobby.");
  const taken = wasm.pickRealmError(snapshot.state, seat, realm);
  if (taken) throw new RuleError(taken);
  return { instructions: [ix.pick(match, authority.publicKey, realm),
    logMemo("pick", snapshot.slot, [step.pick(seat, realm)])], units: 30_000 };
}

/** Orders signed by the agent's key with consecutive move guards from `expected`, and one replay memo. */
function orderInstructions(ctx: Context, entries: Entry[], expected: number, compact = false) {
  const instructions = entries.map(({ order, why }, i) =>
    ix.order(ctx.match, ctx.authority.publicKey, order, why, expected + i, null));
  const memo = logMemo("order", expected, entries.map(({ order, why }) =>
    step.order(ctx.seat, false, order, compact ? null : why, compact && !!why)));
  return [...instructions, memo];
}

function orders(ctx: Context, entry: Entry): Plan {
  const expected = wasm.moveCounter(ctx.snapshot.state, ctx.seat);
  return { instructions: orderInstructions(ctx, [entry], expected),
    smaller: entry.why ? orderInstructions(ctx, [entry], expected, true) : undefined, units: 650_000 };
}

function plan(ctx: Context, action: string, body: Params): Plan {
  const parsed = parse(ctx, action, body);
  if (parsed.pickRealm !== undefined) return pick(ctx, parsed.pickRealm);
  if (!parsed.order) throw new Error("Missing order");
  const planned = orders(ctx, { order: parsed.order, why: trimWhy(body.why) });
  return "endTurn" in parsed.order ? { ...planned, sendBy: sendByOf(ctx.snapshot.state) } : planned;
}

async function submit(ctx: Context, planned: Plan, deadline: number) {
  try {
    return await send(planned.instructions, planned.units, deadline, ctx.authority, planned.sendBy);
  } catch (error) {
    // Size is checked before submission, so the smaller copy cannot follow a landed one.
    if (!(error instanceof TxTooLarge) || !planned.smaller) throw error;
    return send(planned.smaller, planned.units, deadline, ctx.authority, planned.sendBy);
  }
}

/** Sorts a failed submission into a rules refusal or one of the service failures. */
export function classify(error: unknown): Submitted {
  if (error instanceof PayerFailure) return { kind: "payer" };
  if (error instanceof NotSubmitted) return error.problem === "send-by" ? { kind: "unsent", clock: true } : { kind: "unsent" };
  if (error instanceof TxTooLarge) return { kind: "rejected", reason: TOO_LARGE };
  if (error instanceof TxFailure) return { kind: "rejected", reason: transactionRefusal(error) ?? REFUSED };
  // Unconfirmed is expected under load; anything else reaching here is a defect worth a log line.
  if (!(error instanceof Unconfirmed)) reportError("agent-action", error);
  return { kind: "unknown" };
}

export async function refresh(ctx: Context, deadline: number, slot: number): Promise<Context | null> {
  try {
    const snapshot = await within(readMatch(ctx.match, deadline, slot), deadline, null);
    return snapshot && { ...ctx, snapshot };
  } catch (error) {
    reportError("action-state", error);
    return null;
  }
}

export async function execute(ctx: Context, action: string, body: Params, deadline: number): Promise<Result> {
  let planned: Plan;
  try {
    planned = plan(ctx, action, body);
  } catch (error) {
    if (error instanceof RuleError) return { kind: "local", ctx, reason: error.message, fresh: true };
    throw error;
  }
  let slot: number;
  try {
    slot = (await submit(ctx, planned, deadline - 350)).slot;
  } catch (error) {
    const outcome = classify(error);
    const latest = outcome.kind === "unsent" ? ctx : await refresh(ctx, deadline, ctx.snapshot.slot);
    return { ...outcome, ctx: latest ?? ctx, fresh: !!latest };
  }
  const latest = await refresh(ctx, deadline, slot);
  return { kind: "applied", ctx: latest ?? ctx, fresh: !!latest };
}
