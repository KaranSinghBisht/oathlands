import wasm from "../../wasm/node/oathlands.js";
import { adviseOnce, followCounsel } from "./agent-advisers.ts";
import { endTurn, type Ended } from "./agent-end.ts";
import { execute, type Result } from "./agent-orders.ts";
import { ADVISED, failed, held, landed, noStep, NOTHING, reasonOf, refused } from "./agent-reply.ts";
import {
  decisionsRaised, turnOpen, viewFor, waitForTurn, type AgentView, type Context, type Outcome,
} from "./agent-view.ts";
import { strictRefusal } from "./counsel.ts";
import { holdStep, phrases } from "./fallback.ts";
import type { Params } from "./http.ts";
import { isPlaceholder, staleMove, staleRound, wholeNumber } from "./input.ts";
import { matchHeader, STALE_MOVE } from "./program.ts";
import { noteStrike } from "./strikes.ts";

export { agentContext, agentView, getState, WAIT_MS } from "./agent-view.ts";

const actions = new Set([
  "pick_realm", "move", "recruit", "build", "found_city", "upgrade_city", "research", "advance_age",
  "propose_treaty", "answer_treaty", "declare_war", "renounce_alliance", "send_tribute", "trade",
  "end_turn", "wait", "abdicate", "follow_counsel",
]);
const UNKNOWN = "This action is unknown; the actions are follow_counsel, the orders and the treaties in the manifest.";
const OPEN_WAIT = "It is your turn, so there is nothing to wait for.";
export const OPEN_WAIT_NEXT =
  "It is your turn, so there is nothing to wait for: call follow_counsel, or give your own order.";

type Stale = { reason: string; grace?: string; round: boolean };

/**
 * The rule-free part of a stale guard, in the state's own terms. The view in the reply has the current values.
 * `grace`: the value names what came just before (the previous round, or the previous move number: a late duplicate,
 * or a resend of an action that did land), which is not the agent's mistake here (strikes.ts `noteStrike`).
 */
function staleReason(ctx: Context, body: Params): Stale | null {
  const { state } = ctx.snapshot;
  const round = matchHeader(state).round;
  const sent = staleRound(body.round, round);
  if (sent !== null) {
    const grace = sent === round - 1 ? `round ${round}` : undefined;
    return { reason: `It is round ${round}, not round ${sent}.`, grace, round: true };
  }
  const move = wasm.moveCounter(state, ctx.seat);
  const expected = staleMove(body.moveNumber, move);
  if (expected === null) return null;
  return { reason: `The moveNumber is now ${move}, not ${expected}.`,
    grace: expected === move - 1 ? `move ${round}:${move}` : undefined, round: false };
}

/** The chain's stale-move refusal: this call lost a race to another one, once per position it moved to. */
function raceGrace(ctx: Context, reason: string): string | undefined {
  if (reason !== STALE_MOVE) return undefined;
  return `move ${matchHeader(ctx.snapshot.state).round}:${wasm.moveCounter(ctx.snapshot.state, ctx.seat)}`;
}

/**
 * `end_turn` must name the round it ends: a missing or unreadable `round` gave whole rounds away when an agent sent
 * end_turn twice. Other actions keep reading a missing guard as absent.
 */
function roundless(action: string, body: Params, view: AgentView): string | null {
  // An unfilled template (`{{round}}`) is the platform failing to fill the field, not a stale value: current round.
  if (action !== "end_turn" || wholeNumber(body.round) !== null || isPlaceholder(body.round)) return null;
  return `An end_turn needs the current round: send round ${view.round}.`;
}

/**
 * A call that landed nothing. On an open turn the first one at a position is free; a second in a row there lets
 * the advisers take one routine step. `strict` never acts and is not counted. Elsewhere it is a plain refusal.
 * `grace`: a stale call from just before (a race loser, a late duplicate); the first with that grace is not counted,
 * so the agent's own first mistake stays free.
 */
async function strike(ctx: Context, action: string, body: Params, reason: string, deadline: number,
  grace?: string): Promise<Outcome> {
  const view = viewFor(ctx);
  if (view.phase === "finished" || view.you?.status !== "alive") return ended(ctx, action, view, deadline);
  if (view.phase === "playing" && view.you.turnEnded) {
    return holdTurn(ctx, action, deadline, reason);
  }
  if (!turnOpen(view) || strictRefusal(body.strict)) return refused(ctx, action, reason, deadline, false, body);
  const count = noteStrike(ctx.match.text, ctx.seat, Number(view.round), Number(view.moveNumber), grace);
  if (count === 0) return refused(ctx, action, reason, deadline, false, body);
  if (count >= 2) return adviseOnce(ctx, action, reason, deadline, body);
  if (action === "wait") return freeWait(ctx, deadline);
  return refused(ctx, action, reason, deadline, true, body);
}

/**
 * An end_turn refused for its round: `error` names the round to send, so `next` names the same call while the
 * turn is still open, after any note that the advisers just acted.
 */
function roundNamed(action: string, aboutRound: boolean, outcome: Outcome): Outcome {
  const { payload } = outcome;
  if (action !== "end_turn" || !aboutRound || !turnOpen(payload)) return outcome;
  // A view older than landed steps already sends the agent to the state; it must not invite an action on it.
  if (payload.next.includes("Call GET /api/state")) return outcome;
  const lead = payload.next.startsWith(ADVISED) ? `${ADVISED} ` : "";
  payload.next = `${lead}Call end_turn with round ${payload.round}, or call follow_counsel.`;
  return outcome;
}

/** A first `wait` on an open turn did its job (it is the agent's turn), so `error` is null and `next` says why. */
async function freeWait(ctx: Context, deadline: number): Promise<Outcome> {
  const outcome = await noStep(ctx, "wait", deadline, null);
  if (turnOpen(outcome.payload)) outcome.payload.next = `${OPEN_WAIT_NEXT}${decisionsRaised(outcome.payload)}`;
  return outcome;
}

/**
 * After the turn has ended, every action behaves like `wait`: it holds for the round to turn, cranking meanwhile.
 * `wait`, `end_turn` and `follow_counsel` asked for nothing the ended turn refuses, so they carry no error.
 */
async function holdTurn(ctx: Context, action: string, deadline: number, reason?: string): Promise<Outcome> {
  const before = viewFor(ctx);
  const view = await waitForTurn(ctx, deadline);
  const quiet = !reason && (action === "wait" || action === "end_turn" || action === "follow_counsel");
  const why = reason ?? (action === "pick_realm" ? "Realms can only be picked in the lobby."
    : "Your turn has already ended this round.");
  // A hold that ends in a new round must not say the turn has ended above a view where it is open.
  const turned = view.round !== before.round && view.phase === "playing";
  const error = quiet ? null : turned ? `Round ${view.round} has begun; your ${action} was not sent. ${NOTHING}`
    : `${reasonOf(ctx, action, why)} ${NOTHING}`;
  return held(ctx, action, view, error, action === "follow_counsel" ? [holdStep(before)] : []);
}

function ended(ctx: Context, action: string, view: AgentView, deadline: number): Promise<Outcome> {
  const error = view.phase === "finished" ? `This match is over. ${NOTHING}` : view.next;
  return noStep(ctx, action, deadline, error);
}

async function settle(action: string, body: Params, result: Result, deadline: number) {
  switch (result.kind) {
    case "applied": return landed(result.ctx, result.fresh, deadline);
    case "local":
    case "rejected":
      return strike(result.ctx, action, body, result.reason, deadline, raceGrace(result.ctx, result.reason));
    default: return failed(result.ctx, action, result.kind, deadline);
  }
}

async function settleEnd(body: Params, result: Ended, round: number, deadline: number): Promise<Outcome> {
  const { ctx, fresh, steps } = result;
  switch (result.kind) {
    case "done": return landed(ctx, fresh, deadline, { carried: steps, endedRound: round });
    case "moved": {
      const error = `Round ${round}'s time ran out, so your turn ending was not sent.`;
      return landed(ctx, fresh, deadline, { carried: steps, endedRound: round, endSent: false, error });
    }
    case "unread": return failed(ctx, "end_turn", "unread", deadline, "", steps, false);
    case "local":
    case "rejected": {
      const { reason } = result;
      if (!steps.length) return strike(ctx, "end_turn", body, reason, deadline, raceGrace(ctx, reason));
      // Said only when a read after the steps shows it; the chain's reason may be that the turn had already ended.
      const open = fresh && turnOpen(viewFor(ctx)) ? "; the turn is still open" : "";
      const error = `${reasonOf(ctx, "end_turn", reason)} Your advisers had already ${phrases(steps)}${open}.`;
      return landed(ctx, fresh, deadline, { carried: steps, error });
    }
    default: return failed(ctx, "end_turn", result.kind, deadline, "", steps, fresh);
  }
}

export async function act(ctx: Context, action: string, body: Params, deadline: number): Promise<Outcome> {
  const view = viewFor(ctx);
  if (view.phase === "finished" || view.you?.status !== "alive") return ended(ctx, action, view, deadline);
  if (!actions.has(action)) {
    // The route does not exist (404), unless the advisers acted on a second strike: then a step landed (200).
    const outcome = await strike(ctx, action, body, UNKNOWN, deadline);
    return outcome.payload.carriedOut ? outcome : { ...outcome, status: 404 };
  }
  if (view.phase === "playing" && view.you.turnEnded && action !== "abdicate") return holdTurn(ctx, action, deadline);
  const stale = turnOpen(view) ? staleReason(ctx, body) : null;
  if (stale) {
    return roundNamed(action, stale.round, await strike(ctx, action, body, stale.reason, deadline, stale.grace));
  }
  const roundMissing = turnOpen(view) ? roundless(action, body, view) : null;
  if (roundMissing) return roundNamed(action, true, await strike(ctx, action, body, roundMissing, deadline));
  if (action === "wait") {
    if (turnOpen(view) && !strictRefusal(body.strict)) return strike(ctx, action, body, OPEN_WAIT, deadline);
    return { payload: { ...await waitForTurn(ctx, deadline), error: null } };
  }
  if (action === "follow_counsel") return followCounsel(ctx, body, deadline);
  if (action === "end_turn") {
    return settleEnd(body, await endTurn(ctx, body, deadline), matchHeader(ctx.snapshot.state).round, deadline);
  }
  return settle(action, body, await execute(ctx, action, body, deadline), deadline);
}
