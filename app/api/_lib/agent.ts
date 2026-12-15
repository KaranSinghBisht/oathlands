import * as wasm from "../../wasm/node/oathlands.js";
import { execute, type Result } from "./agent-orders.ts";
import {
  agentView, nextCall, STATE, turnOpen, waitForTurn, type AgentView, type Context, type Outcome,
} from "./agent-view.ts";
import { counselPlan, delegable, report, stepBody, strictRefusal, type Step } from "./counsel.ts";
import { crank } from "./crank.ts";
import { chooseStep, endStep, holdStep, mayRecover, phrase } from "./fallback.ts";
import type { Params } from "./http.ts";
import { expectedMove, RuleError, staleRound } from "./input.ts";
import { logRefusal } from "./log.ts";
import { matchHeader, Phase, STALE_MOVE } from "./program.ts";
import { readableReason } from "./refusals.ts";

export { agentContext, agentView, getState, WAIT_MS } from "./agent-view.ts";

const actions = new Set([
  "pick_realm", "move", "recruit", "build", "found_city", "upgrade_city", "research", "advance_age",
  "propose_treaty", "answer_treaty", "declare_war", "renounce_alliance", "send_tribute", "trade",
  "end_turn", "wait", "abdicate", "follow_counsel",
]);
const STEP_MS = 2_200; // One submission, confirmation and account refresh, with no second transaction reserved.
const COUNSEL = "Call follow_counsel now.";
const ABDICATED = "You have abdicated. A steward controls this realm. Call GET /api/state to watch.";

function viewOf(ctx: Context) {
  return agentView(ctx.match, ctx.snapshot, ctx.seat);
}

function refused(ctx: Context, action: string, view: AgentView, reason: string, next: string, instead?: Step): Outcome {
  const message = readableReason(reason, view.realms).replace(/[.!]?$/, ".");
  const error = instead
    ? `Refused: ${message} Your advisers acted instead: ${phrase(instead)}. ${next}`
    : [message, next].filter(Boolean).join(" ");
  logRefusal({ matchId: ctx.match.text, seat: ctx.seat, action, round: matchHeader(ctx.snapshot.state).round,
    refusal: error, instead: instead && phrase(instead) });
  return { payload: { ...view, error, ...(instead && { carriedOut: report([instead]) }) } };
}

function guard(ctx: Context, body: Params): string | null {
  const { state } = ctx.snapshot;
  if (wasm.signerSeat(state, ctx.authority.publicKey.toBytes()) !== ctx.seat) return ABDICATED;
  if (wasm.phase(state) === Phase.Finished) return "This match is over. Call GET /api/state for the result.";
  try {
    const stale = staleRound(body.round, matchHeader(state).round);
    if (stale) return stale;
    const move = wasm.moveCounter(state, ctx.seat);
    return expectedMove(body.moveNumber, move) === move ? null : STALE_MOVE;
  } catch (error) {
    if (error instanceof RuleError) return `${error.message} ${STATE}`;
    throw error;
  }
}

async function finish(action: string, result: Result, deadline: number, adviser?: Step): Promise<Outcome> {
  const { ctx } = result;
  if (result.kind !== "applied") {
    const view = viewOf(ctx);
    if (result.kind === "rejected" && wasm.signerSeat(ctx.snapshot.state, ctx.authority.publicKey.toBytes()) !== ctx.seat) {
      return refused(ctx, action, view, ABDICATED, "");
    }
    const next = result.kind === "unknown" || result.reason === STALE_MOVE ? "" : nextCall(view);
    return refused(ctx, action, view, result.reason, next);
  }
  const carried = adviser ?? result.carried;
  const latest = result.fresh
    ? await crank(ctx.match, ctx.snapshot, Math.min(deadline, Date.now() + 3_300)) : ctx.snapshot;
  const payload = agentView(ctx.match, latest, ctx.seat);
  if (!result.fresh) payload.error = "Action confirmed. Call GET /api/state for the updated view.";
  if (carried) payload.carriedOut = report([carried]);
  return { payload };
}

async function followCounsel(ctx: Context, body: Params, deadline: number): Promise<Outcome> {
  const view = viewOf(ctx);
  const mustAct = turnOpen(view) && !strictRefusal(body.strict);
  const plan = delegable(counselPlan(view));
  // The planner can return a lone wait. Keep one turn ending behind all usable steps.
  const steps = mustAct ? plan.filter(s => s.action !== "wait" && s.action !== "end_turn") : plan;
  if (mustAct) steps.push(endStep(view));
  let reason = "Your advisers have no available step.";
  for (const step of steps) {
    if (step.action === "wait") return { payload: { ...await waitForTurn(ctx, deadline), carriedOut: report([step]) } };
    if (mustAct && deadline - Date.now() < STEP_MS)
      return refused(ctx, "follow_counsel", view, "There is too little time to confirm a step.", COUNSEL);
    const result = await execute(ctx, step.action, stepBody(step), deadline);
    if (result.kind !== "local") return finish("follow_counsel", result, deadline, step);
    reason = result.reason;
  }
  return refused(ctx, "follow_counsel", view, reason, STATE);
}

async function recover(ctx: Context, action: string, body: Params, reason: string, deadline: number): Promise<Outcome> {
  const view = viewOf(ctx);
  const allowed = mayRecover(action, body.strict, turnOpen(view));
  if (action === "wait" && !allowed) return { payload: await waitForTurn(ctx, deadline) };
  if (view.phase !== "playing" || view.you?.status !== "alive" || !allowed) {
    return refused(ctx, action, view, reason, nextCall(view));
  }
  const choice = chooseStep(action, body, view);
  if (choice === "hold") {
    const held = await waitForTurn(ctx, deadline);
    return refused(ctx, action, held, reason, nextCall(held), holdStep(view));
  }
  if (deadline - Date.now() < STEP_MS) {
    const next = action === "wait" ? COUNSEL : `${COUNSEL} Do not send this action again this round.`;
    return refused(ctx, action, view, reason, next);
  }
  let step = choice === "end" ? endStep(view) : choice;
  let result = await execute(ctx, step.action, stepBody(step), deadline);
  const sameTurn = result.kind === "local" || (result.kind === "rejected" && result.ctx !== ctx &&
    !guard(result.ctx, { round: view.round, moveNumber: view.moveNumber }) && result.reason !== STALE_MOVE);
  if (sameTurn && step.action !== "end_turn" && deadline - Date.now() >= STEP_MS) {
    step = endStep(view);
    result = await execute(result.ctx, step.action, stepBody(step), deadline);
  }
  if (result.kind !== "applied") {
    const latest = viewOf(result.ctx);
    const message = readableReason(result.reason, latest.realms);
    const next = result.kind === "unknown" ? `Adviser step unconfirmed. ${STATE}` :
      result.reason === STALE_MOVE ? message : `Adviser step refused. ${STATE}`;
    return refused(ctx, action, latest, reason, next);
  }
  const { payload } = await finish(action, result, deadline);
  const next = result.fresh ? nextCall(payload) : "Call GET /api/state for the updated view.";
  const advice = action === "wait" ? next : `Do not send the refused action again this round. ${next}`;
  return refused(ctx, action, payload, reason, advice, step);
}

export async function act(ctx: Context, action: string, body: Params, deadline: number): Promise<Outcome> {
  if (!actions.has(action)) {
    const view = viewOf(ctx);
    return { ...refused(ctx, action, view, "This action is unknown.", nextCall(view)), status: 404 };
  }
  const blocked = guard(ctx, body);
  if (blocked) return refused(ctx, action, viewOf(ctx), blocked, "");
  if (action === "wait") return recover(ctx, action, body, "It is your turn, so there is nothing to wait for.", deadline);
  if (action === "follow_counsel") return followCounsel(ctx, body, deadline);
  // Below the measured transaction p95, keep even the optional instruction out of the turn ending.
  const spend = action === "end_turn" && deadline - Date.now() >= 4_850;
  const result = await execute(ctx, action, body, deadline, spend);
  return result.kind === "local" ? recover(ctx, action, body, result.reason, deadline) : finish(action, result, deadline);
}
