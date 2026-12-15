import wasm from "../../wasm/node/oathlands.js";
import { STEP_MS } from "./agent-advisers.ts";
import { clockUp, stillOwed } from "./agent-clock.ts";
import { classify, execute, parse, refresh, type Failure, type Result } from "./agent-orders.ts";
import type { Context } from "./agent-view.ts";
import { holdsOrders, stepBody, type Step } from "./counsel.ts";
import { sendByOf, sendPlan, type PlanResult, type PlanStep } from "./crank.ts";
import { adviserSteps } from "./fallback.ts";
import type { Params } from "./http.ts";
import { RuleError, trimWhy } from "./input.ts";
import { matchHeader, type Order } from "./program.ts";
import { secondsNow } from "./rpc.ts";
import { NotSubmitted } from "./solana.ts";

type Item = { entry: PlanStep; step: Step };
/**
 * `done`: the turn ended (or was already over). `moved`: the round turned before the turn ending was sent, so
 * nothing more was sent. `unread`: the state could not be read, so the turn ending was not sent. `steps` always
 * lists the advisers' steps that landed, all in the call's round; `fresh` says whether `ctx` was read after them.
 */
export type Ended =
  | { kind: "done" | "moved" | "unread"; ctx: Context; fresh: boolean; steps: Step[] }
  | { kind: "local" | "rejected"; ctx: Context; reason: string; fresh: boolean; steps: Step[] }
  | { kind: Failure; ctx: Context; fresh: boolean; steps: Step[] };

const END = JSON.stringify({ endTurn: {} });
const MAX_STEPS = 8;
// Below the measured p95 of one confirmed transaction plus a refresh, only the turn ending is sent.
const BUNDLE_MS = 4_850;

function legal(ctx: Context, state: Buffer, steps: Step[]): Item | null {
  for (const step of steps) {
    try {
      const body = stepBody(step);
      const { order } = parse({ ...ctx, snapshot: { ...ctx.snapshot, state } }, step.action, body);
      if (order) return { entry: { order, why: trimWhy(body.why) }, step };
    } catch (error) {
      if (!(error instanceof RuleError)) throw error;
    }
  }
  return null;
}

/**
 * The routine steps the advisers would take before the turn ends, in order, each checked on the state after the
 * steps before it. None are kept if the turn ending would not be legal after them.
 */
function plannedSteps(ctx: Context): Item[] {
  const now = secondsNow();
  let state = ctx.snapshot.state;
  const items: Item[] = [];
  for (let i = 0; i < MAX_STEPS; i++) {
    const view = JSON.parse(wasm.agentView(state, ctx.seat, now, ctx.match.text)) as Record<string, unknown>;
    const item = legal(ctx, state, adviserSteps(view));
    if (!item) break;
    state = Buffer.from(wasm.simApply(state, ctx.seat, JSON.stringify(item.entry.order), now));
    items.push(item);
  }
  return wasm.checkOrder(state, ctx.seat, END, now) ? [] : items;
}

/** What a read after the plan says about the turn: over, gone with the round, out of time, or still to end. */
function turnAfter(ctx: Context, latest: Context): "moved" | "done" | "send" {
  const { state } = latest.snapshot;
  if (matchHeader(state).round !== matchHeader(ctx.snapshot.state).round) return "moved";
  if (!stillOwed(ctx.seat)(state)) return "done";
  return clockUp(ctx.seat, state) ? "moved" : "send";
}

function fromResult(result: Result, steps: Step[]): Ended {
  if (result.kind === "applied") return { kind: "done", ctx: result.ctx, fresh: result.fresh, steps };
  // Its send-by time passed before a node took it: the round ends without it, as near the clock.
  if (result.kind === "unsent" && result.clock) return { kind: "moved", ctx: result.ctx, fresh: result.fresh, steps };
  return { ...result, steps };
}

/** The state at or after `slot`, the newest the plan saw; never the call's own older snapshot. */
async function reread(ctx: Context, deadline: number, slot: number) {
  return refresh(ctx, deadline, Math.max(slot, ctx.snapshot.slot));
}

/**
 * The plan used up its share of time, or a resume read failed: the bare turn ending, only when a read at or after
 * the newest slot the plan saw shows the call's round with the turn still owed. Nothing is sent otherwise.
 */
async function endAlone(ctx: Context, body: Params, deadline: number, steps: Step[], slot: number): Promise<Ended> {
  const latest = await reread(ctx, deadline, slot);
  if (!latest) return { kind: "unread", ctx, fresh: false, steps };
  const turn = turnAfter(ctx, latest);
  if (turn !== "send") return { kind: turn, ctx: latest, fresh: true, steps };
  return fromResult(await execute(latest, "end_turn", body, deadline), steps);
}

/** Why a plan that did not land its turn ending stopped, as the reply should tell it. */
async function afterPlan(ctx: Context, body: Params, deadline: number, result: PlanResult,
  done: Step[]): Promise<Ended> {
  const slot = result.seenSlot ?? ctx.snapshot.slot;
  const { halt, stopped } = result;
  // A failed resume read sent nothing: read again; a turn ending goes only on a fresh read, else the unread reply.
  const unread = halt === "not-sent" && !(stopped instanceof NotSubmitted);
  if (halt === "time" || unread || halt === undefined) return endAlone(ctx, body, deadline, done, slot);
  const latest = await reread(ctx, deadline, slot);
  const read = { ctx: latest ?? ctx, fresh: !!latest, steps: done };
  if (halt === "round-moved") return { ...read, kind: "moved" };
  // `pending` stops the plan once the turn is over or the clock is up; the read says which.
  if (halt === "turn-over") return { ...read, kind: latest && turnAfter(ctx, latest) === "done" ? "done" : "moved" };
  if (stopped !== undefined) return { ...read, ...classify(stopped) };
  const refusal = result.skipped.find(entry => "endTurn" in entry.step.order)?.reason ?? "The chain refused this action.";
  return { ...read, kind: "rejected", reason: refusal };
}

/**
 * Sends the routine steps and the turn ending through the house bots' plan sender, bound to the call's round: the
 * plan re-checks what is left on the freshest state before every send, sends nothing once that state is in another
 * round, and after the round's clock sends only the turn ending. Time for a bare turn ending is kept back.
 */
async function sendTurn(ctx: Context, body: Params, items: Item[], ending: PlanStep, deadline: number): Promise<Ended> {
  const steps = new Map(items.map(item => [item.entry, item.step]));
  const turn = { match: ctx.match, seat: ctx.seat, round: matchHeader(ctx.snapshot.state).round,
    deadline: deadline - STEP_MS, signer: ctx.authority, state: ctx.snapshot.state, stopAtClock: true,
    sendBy: sendByOf(ctx.snapshot.state),
    pending: (state: Buffer) => stillOwed(ctx.seat)(state) && !clockUp(ctx.seat, state) };
  const result = await sendPlan(turn, [...items.map(item => item.entry), ending],
    wasm.moveCounter(ctx.snapshot.state, ctx.seat));
  const done = result.landed.flatMap(entry => steps.get(entry) ?? []);
  if (!result.landed.includes(ending)) return afterPlan(ctx, body, deadline, result, done);
  const latest = await reread(ctx, deadline, result.seenSlot ?? ctx.snapshot.slot);
  return { kind: "done", ctx: latest ?? ctx, fresh: !!latest, steps: done };
}

/**
 * `end_turn`, as the agent's document says: the advisers first spend the Orders and the Council action left, then
 * the turn ends. `"hold": true` ends it at once. `carriedOut` lists every step taken, in order.
 */
export async function endTurn(ctx: Context, body: Params, deadline: number): Promise<Ended> {
  let order: Order | undefined;
  try {
    order = parse(ctx, "end_turn", body).order;
  } catch (error) {
    if (error instanceof RuleError) return { kind: "local", ctx, reason: error.message, fresh: true, steps: [] };
    throw error;
  }
  if (!order) throw new Error("Missing order");
  if (clockUp(ctx.seat, ctx.snapshot.state)) return { kind: "moved", ctx, fresh: true, steps: [] };
  const items = !holdsOrders(body.hold) && deadline - Date.now() >= BUNDLE_MS ? plannedSteps(ctx) : [];
  if (!items.length) return fromResult(await execute(ctx, "end_turn", body, deadline), []);
  return sendTurn(ctx, body, items, { order, why: trimWhy(body.why) }, deadline);
}
