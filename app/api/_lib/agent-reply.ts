import type { Failure } from "./agent-orders.ts";
import { settled, STATE, viewFor, type AgentView, type Context, type Outcome } from "./agent-view.ts";
import { report, type Step } from "./counsel.ts";
import type { Params } from "./http.ts";
import { crank } from "./crank.ts";
import { phrases } from "./fallback.ts";
import { logRefusal } from "./log.ts";
import wasm from "../../wasm/node/oathlands.js";
import { matchHeader, STALE_MOVE } from "./program.ts";
import { refusalText, type Seen } from "./refusals.ts";
import { PAYER_UNAVAILABLE, PayerFailure } from "./solana.ts";
import { clearStrikes } from "./strikes.ts";

export const NOTHING = "Nothing was done.";
/** Said after a first strike, so the rule is visible in the reply itself. */
export const WARNING = "If your next call also does nothing, your advisers will take one step for you.";
export const CONFIRMED_UNREAD = "Action confirmed. Call GET /api/state for the updated view.";
const PAYER_NEXT = "Wait 30 seconds, then call GET /api/state.";
const POST_CRANK_MS = 3_300;
const REPLY_CRANK_MS = 2_500;

function log(ctx: Context, action: string, error: string, instead?: Step[]) {
  logRefusal({ matchId: ctx.match.text, seat: ctx.seat, action, round: matchHeader(ctx.snapshot.state).round,
    refusal: error, instead: instead?.length ? phrases(instead) : undefined });
}

/**
 * The sentence for a rules refusal, in the state's terms. The chain's stale-move sentence asks for a GET, but every
 * reply's view is already current, so it says only what changed and `next` stays the one call to make.
 */
export function reasonOf(ctx: Context, action: string, reason: string, params?: Params): string {
  if (reason === STALE_MOVE) return `The moveNumber is now ${wasm.moveCounter(ctx.snapshot.state, ctx.seat)}.`;
  return refusalText(action, reason, { ...viewFor(ctx), params } as Seen);
}

/**
 * A reply that took no step. The match is cranked first, so the view is current and the clock turns even when the
 * only caller repeats a refused call. `error` null is a reply with nothing wrong in it, such as a `wait`.
 */
export async function noStep(ctx: Context, action: string, deadline: number, error: string | null): Promise<Outcome> {
  return held(ctx, action, viewFor(await settled(ctx, deadline)), error);
}

/** A reply built on a view the caller already cranked, such as the end of a `wait`. */
export function held(ctx: Context, action: string, view: AgentView, error: string | null, carried: Step[] = []): Outcome {
  if (error) log(ctx, action, error);
  return { payload: { ...view, error, ...(carried.length && { carriedOut: report(carried) }) } };
}

/**
 * A rules refusal with nothing taken: reason, then "Nothing was done."; `next` comes from the fresh view. `warn`: a
 * first strike, which also says what a second would do.
 */
export async function refused(ctx: Context, action: string, reason: string, deadline: number, warn = false,
  params?: Params): Promise<Outcome> {
  const latest = await settled(ctx, deadline);
  // The warning is about a second call at this position; once the crank has moved the round on it would be false.
  const stays = matchHeader(latest.snapshot.state).round === matchHeader(ctx.snapshot.state).round;
  const error = `${reasonOf(ctx, action, reason, params)} ${NOTHING}${warn && stays ? ` ${WARNING}` : ""}`;
  return held(ctx, action, viewFor(latest), error);
}

/**
 * What landed besides the agent's own action, and the round in which this call ended the turn, if it did.
 * `endSent: false`: the round ran out before the turn ending was sent, so the clock ends it instead; `error` says so.
 * `advised`: the advisers acted after a refusal, which `next` then says first.
 */
export type Landing = {
  carried?: Step[]; error?: string | null; endedRound?: number; endSent?: boolean; advised?: boolean;
};
export const ADVISED = "Your advisers just took a step for you (see error).";

/**
 * The crank before a reply that reports landed steps. A fee payer failing inside it (or still paused) must not turn
 * that reply into a bare 503 and lose what landed.
 */
async function crankKeeping(ctx: Context, deadline: number, waitMs: number) {
  try {
    return await crank(ctx.match, ctx.snapshot, Math.min(deadline, Date.now() + waitMs));
  } catch (error) {
    if (!(error instanceof PayerFailure)) throw error;
    // The crank already alerted the operator; the agent's next call that needs the crank is told to wait.
    return ctx.snapshot;
  }
}

/**
 * Something landed: the agent's own action, the advisers' steps, or both. A failed read-back leaves the view older
 * than the action, so `next` sends the agent to the state instead of inviting it to act on that view. When this
 * call ended the turn and the round turned before the reply, the reply says so, since the view already shows the
 * new round's open turn.
 */
export async function landed(ctx: Context, fresh: boolean, deadline: number, landing: Landing = {}): Promise<Outcome> {
  clearStrikes(ctx.match.text, ctx.seat);
  const view = viewFor(ctx, fresh ? await crankKeeping(ctx, deadline, POST_CRANK_MS) : ctx.snapshot);
  const { carried = [], endedRound } = landing;
  let error = landing.error ?? null;
  // A view from before the landed steps invites nothing: the agent reads the state first.
  let next = fresh ? view.next : error && !error.startsWith("Refused:") ? STATE : CONFIRMED_UNREAD;
  if (fresh && landing.endSent === false && view.phase === "playing" && Number(view.round) === endedRound) {
    // The crank has not turned the round yet: the view still shows the old turn as open, so it invites nothing.
    error = `Round ${endedRound} is about to end, so your turn ending was not sent: the round ends without it.`;
    next = STATE;
  } else if (fresh && endedRound !== undefined && view.phase === "playing" && Number(view.round) > endedRound) {
    const begun = `Round ${view.round} has begun.`;
    if (error) error = `${error} ${begun}`;
    else next = `Round ${endedRound} is over. ${begun} ${next}`;
  }
  // An agent that reads only `next` must still notice its realm was just played for it.
  if (landing.advised) next = `${ADVISED} ${next}`;
  const payload = { ...view, error, next };
  return { payload: carried.length ? { ...payload, carriedOut: report(carried) } : payload };
}

/** The advisers stepped in after a refusal. `endedRound`: their step ended the turn in that round. */
export function advised(ctx: Context, action: string, reason: string, fresh: boolean, deadline: number, steps: Step[],
  endedRound?: number, params?: Params) {
  const error = `Refused: ${reasonOf(ctx, action, reason, params)} Your advisers acted instead: ${phrases(steps)}.`;
  log(ctx, action, error, steps);
  return landed(ctx, fresh, deadline, { carried: steps, error, endedRound, advised: true });
}

/** What a failed submission says: by the agent's own call, by the advisers' step, or after steps that landed. */
function failure(kind: Failure | "unread", action: string, advisers: boolean, done: Step[]): { error: string; next: string } {
  if (kind === "unread") {
    const first = done.length ? `Your advisers ${phrases(done)}, but the` : "The";
    return { error: `${first} game state could not be read, so the turn ending was not sent.`, next: STATE };
  }
  if (done.length) {
    const landedFirst = `Your advisers ${phrases(done)}, but the turn ending`;
    if (kind === "unsent") return { error: `${landedFirst} was not sent. Send ${action} again.`, next: `Call ${action} again.` };
    if (kind === "unknown") return { error: `${landedFirst} is unconfirmed. Do not resend it.`, next: STATE };
    return { error: `${landedFirst} was not sent. ${PAYER_UNAVAILABLE}`, next: PAYER_NEXT };
  }
  if (advisers) {
    // After a refusal the call to make is follow_counsel, never the refused one again.
    if (kind === "unsent") return { error: `Your advisers' step could not be sent. ${NOTHING}`, next: "Call follow_counsel." };
    if (kind === "unknown") return { error: "Your advisers' step is unconfirmed. Do not resend this action.", next: STATE };
    return { error: `Your advisers' step was not sent. ${PAYER_UNAVAILABLE}`, next: PAYER_NEXT };
  }
  if (kind === "unsent") return { error: "Nothing was sent. Send it again.", next: `Call ${action} again.` };
  if (kind === "unknown") return { error: "Action unconfirmed. Do not resend this action.", next: STATE };
  return { error: PAYER_UNAVAILABLE, next: PAYER_NEXT };
}

/**
 * A service failure, never a rules refusal: nothing more is sent, nothing is counted against the agent. `lead`
 * names the refusal that came first when the failed submission was the advisers' step, and `done` any steps that
 * landed before it (then the reply keeps them, even while the fee payer is paused).
 */
export async function failed(ctx: Context, action: string, kind: Failure | "unread", deadline: number,
  lead = "", done: Step[] = [], fresh = true): Promise<Outcome> {
  const failedWith = failure(kind, action, lead !== "", done);
  const { error } = failedWith;
  // A view from before steps that landed invites nothing: the agent reads the state first.
  const next = done.length && !fresh ? STATE : failedWith.next;
  const text = `${lead}${error}`;
  log(ctx, action, text, done);
  // A crank from a snapshot older than the landed steps would only replay what the chain already has.
  const snapshot = !done.length ? (await settled(ctx, deadline)).snapshot
    : fresh ? await crankKeeping(ctx, deadline, REPLY_CRANK_MS) : ctx.snapshot;
  if (done.length) clearStrikes(ctx.match.text, ctx.seat);
  return { payload: { ...viewFor(ctx, snapshot), error: text, next, ...(done.length && { carriedOut: report(done) }) } };
}
