import wasm from "../../wasm/node/oathlands.js";
import { execute, type Failure } from "./agent-orders.ts";
import { clockUp } from "./agent-clock.ts";
import { advised, failed, landed, noStep, reasonOf, refused } from "./agent-reply.ts";
import { settled, turnOpen, viewFor, waitForTurn, type Context, type Outcome } from "./agent-view.ts";
import { counselPlan, delegable, report, stepBody, strictRefusal, type Step } from "./counsel.ts";
import { adviserSteps, counselSteps, endStep } from "./fallback.ts";
import type { Params } from "./http.ts";
import { matchHeader } from "./program.ts";

/** One submission, confirmation and account refresh. A step is not started with less time than this. */
export const STEP_MS = 2_200;
const LATE = "There is too little time left in this call to confirm a step.";

export type Tried =
  | { kind: "applied"; ctx: Context; fresh: boolean; step: Step }
  | { kind: "refused" | "moved"; ctx: Context; reason: string }
  | { kind: "late"; ctx: Context }
  | { kind: Failure; ctx: Context; step: Step };

/** The round this call ended the turn in, when `step` ended it. */
export function endedIn(ctx: Context, step: Step): number | undefined {
  return step.action === "end_turn" ? matchHeader(ctx.snapshot.state).round : undefined;
}

export function position(ctx: Context): string {
  return `${matchHeader(ctx.snapshot.state).round}:${wasm.moveCounter(ctx.snapshot.state, ctx.seat)}`;
}

const CLOCK = "This round's time is up, so your advisers did not end your turn: the round ends without it.";

/**
 * Near or after the round's clock the match is cranked first, so the advisers act on the round that is really open:
 * an adviser turn ending built from the old round could otherwise land after the advance and end the next one.
 */
async function roundInPlay(ctx: Context, deadline: number): Promise<Context> {
  return clockUp(ctx.seat, ctx.snapshot.state) ? settled(ctx, deadline) : ctx;
}

/**
 * Tries the steps in order until one lands. Only a rules refusal moves on to the next step: a service failure stops
 * at once, and so does a chain refusal after which the round or the move number changed, so a step meant for one
 * round can never end the next. `refused`: every step was refused; `moved`: the position changed under the call.
 */
export async function tryInTurn(ctx: Context, steps: Step[], deadline: number): Promise<Tried> {
  const start = position(ctx);
  let current = ctx;
  let reason = "Your advisers have no step they can take.";
  for (const step of steps) {
    if (deadline - Date.now() < STEP_MS) return { kind: "late", ctx: current };
    // Never an adviser turn ending near or after the clock: the round ends without it (agent-clock.ts).
    if (step.action === "end_turn" && clockUp(current.seat, current.snapshot.state)) {
      reason = CLOCK;
      continue;
    }
    const result = await execute(current, step.action, stepBody(step), deadline);
    if (result.kind === "applied") return { ...result, step };
    if (result.kind === "local" || (result.kind === "unsent" && result.clock)) {
      reason = result.kind === "local" ? result.reason : CLOCK;
      continue;
    }
    current = result.ctx;
    if (result.kind !== "rejected") return { kind: result.kind, ctx: current, step };
    reason = result.reason;
    if (position(current) !== start) return { kind: "moved", ctx: current, reason };
  }
  return { kind: "refused", ctx: current, reason };
}

/**
 * The second refusal in a row at one position: the advisers take one routine step, or end the turn when no routine
 * step is left. `reason` is the agent's refusal, reported first.
 */
export async function adviseOnce(struck: Context, action: string, reason: string, deadline: number,
  params?: Params): Promise<Outcome> {
  const ctx = await roundInPlay(struck, deadline);
  // The round turned under the strike: it belonged to a position that is gone, so nothing is done for it.
  if (position(ctx) !== position(struck)) return refused(ctx, action, reason, deadline, false, params);
  const view = viewFor(ctx);
  const tried = await tryInTurn(ctx, [...adviserSteps(view), endStep(view)], deadline);
  const lead = `Refused: ${reasonOf(ctx, action, reason, params)} `;
  switch (tried.kind) {
    case "applied":
      return advised(tried.ctx, action, reason, tried.fresh, deadline, [tried.step], endedIn(ctx, tried.step), params);
    case "late": return noStep(tried.ctx, action, deadline, `${lead}${LATE} Nothing was done.`);
    case "refused":
    case "moved": return refused(tried.ctx, action, reason, deadline, false, params);
    default: return failed(tried.ctx, action, tried.kind, deadline, lead);
  }
}

async function hold(ctx: Context, step: Step, deadline: number): Promise<Outcome> {
  return { payload: { ...await waitForTurn(ctx, deadline), error: null, carriedOut: report([step]) } };
}

/**
 * The agent delegating on purpose: acts on the first call, carries out `counsel.plan` only, and on an open turn
 * keeps the turn ending behind every step so the call always does something. `strict` never forces the end.
 */
export async function followCounsel(called: Context, body: Params, deadline: number): Promise<Outcome> {
  const ctx = await roundInPlay(called, deadline);
  const view = viewFor(ctx);
  const forced = turnOpen(view) && !strictRefusal(body.strict);
  const plan = forced ? [...counselSteps(view), endStep(view)] : delegable(counselPlan(view));
  const waitAt = plan.findIndex(step => step.action === "wait");
  const acting = waitAt < 0 ? plan : plan.slice(0, waitAt);
  const tried: Tried = acting.length ? await tryInTurn(ctx, acting, deadline)
    : { kind: "refused", ctx, reason: "Your advisers have no step they can take." };
  if (tried.kind === "refused" && waitAt >= 0) return hold(tried.ctx, plan[waitAt], deadline);
  switch (tried.kind) {
    case "applied":
      return landed(tried.ctx, tried.fresh, deadline, { carried: [tried.step], endedRound: endedIn(ctx, tried.step) });
    case "late": return noStep(tried.ctx, "follow_counsel", deadline, `${LATE} Nothing was done.`);
    case "refused":
    case "moved": return refused(tried.ctx, "follow_counsel", tried.reason, deadline);
    default: return failed(tried.ctx, "follow_counsel", tried.kind, deadline);
  }
}
