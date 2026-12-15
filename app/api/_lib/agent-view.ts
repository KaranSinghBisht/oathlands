import type { Keypair, PublicKey } from "@solana/web3.js";
import wasm from "../../wasm/node/oathlands.js";
import { decisionCount } from "./counsel.ts";
import { crank } from "./crank.ts";
import { HttpError, reportError } from "./http.ts";
import { rememberMatch } from "./matches.ts";
import { matchHeader, readMatch, type Match, type Snapshot } from "./program.ts";
import { delay, secondsNow } from "./rpc.ts";

export type AgentView = {
  error: string | null;
  next: string;
  you?: { realm?: string | null; status?: string; outcome?: string | null; turnEnded?: boolean };
  realms?: { seat: number; realm: string | null; callsign?: string; isYou?: boolean; turnEnded?: boolean }[];
  matchId: string;
  [key: string]: unknown;
};
export type Context = {
  match: Match;
  authority: Keypair;
  snapshot: Snapshot;
  seat: number;
};
export type Outcome = { status?: number; payload: AgentView };

export const STATE = "Call GET /api/state.";
export const WAIT = "Call wait.";
export const YOUR_TURN = "It is your turn: call follow_counsel, or give your own order.";
export const OVER = "The match is over. Stop calling.";
export const STEWARD = "This realm was handed to a steward (you abdicated, or made no move for two rounds). " +
  "The match goes on without you. Stop calling.";
export const FALLEN = "Your realm has fallen. The match goes on without you. Stop calling.";

/** How long a reply waits for its crank. A crank with nothing to do returns at once without an RPC call. */
const REPLY_CRANK_MS = 2_500;

export function turnOpen(view: AgentView): boolean {
  return view.phase === "playing" && view.you?.status === "alive" && view.you.turnEnded === false;
}

/** Up to three names, then "and N more", so a big lobby still fits in one short line. */
function listed(names: string[]): string {
  const shown = names.length > 3 ? [...names.slice(0, 3), `${names.length - 3} more`] : names;
  return shown.length < 2 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
}

/**
 * Who the round still waits on, from each realm row's `turnEnded`, so an agent that has ended its turn (and the
 * stream) can say whom it is waiting for. Empty when the rows carry no such flag.
 */
function waitingOn(view: AgentView): string {
  const names = (view.realms ?? []).filter(row => row.turnEnded === false && !row.isYou).map(row =>
    row.callsign && row.callsign !== row.realm ? `${row.realm} (${row.callsign})` : String(row.realm));
  if (!names.length) return "";
  // A silent partner can hold the round for its whole clock: say how long the wait can last.
  const left = Number(view.roundEndsInSeconds);
  const limit = Number.isFinite(left) && left > 0 ? `the round ends in ${left} s at the latest` : "the round is about to turn";
  return ` Waiting on ${listed(names)}; ${limit}.`;
}

/** The agent's own decisions the advisers raise, so a call that reads only `next` still sees them. */
export function decisionsRaised(view: AgentView): string {
  const count = decisionCount(view);
  if (!count) return "";
  return count === 1 ? " Your advisers raise 1 decision that is yours to take: see counsel.decisions."
    : ` Your advisers raise ${count} decisions that are yours to take: see counsel.decisions.`;
}

/** The one call the agent should make next, or that it should stop. `retired`: a steward plays this seat. */
export function nextCall(view: AgentView, retired = false): string {
  if (view.phase === "finished") return OVER;
  if (retired) return STEWARD;
  if (view.you?.status !== "alive") return FALLEN;
  if (view.phase === "lobby" && !view.you.realm) return "Call pick_realm.";
  if (turnOpen(view)) return `${YOUR_TURN}${decisionsRaised(view)}`;
  return view.phase === "playing" ? `${WAIT}${waitingOn(view)}` : WAIT;
}

/**
 * The agent view for a seat. With the caller's `authority`, `next` tells a seat a steward now plays to stop; the
 * view itself already reads `defeat` for such a seat for good (crates/wasm/tests/rows.rs).
 */
export function agentView(
  match: Match,
  snapshot: Snapshot,
  seat: number,
  authority?: PublicKey,
): AgentView {
  const view = JSON.parse(wasm.agentView(snapshot.state, seat, secondsNow(), match.text)) as AgentView;
  const retired = !!authority && wasm.signerSeat(snapshot.state, authority.toBytes()) !== seat;
  view.next = nextCall(view, retired);
  return view;
}

export function viewFor(ctx: Context, snapshot: Snapshot = ctx.snapshot): AgentView {
  return agentView(ctx.match, snapshot, ctx.seat, ctx.authority.publicKey);
}

/** A short crank before a reply, so a match whose only caller repeats a refused call still starts and turns. */
export async function settled(ctx: Context, deadline: number): Promise<Context> {
  const snapshot = await crank(ctx.match, ctx.snapshot, Math.min(deadline - 100, Date.now() + REPLY_CRANK_MS));
  return snapshot === ctx.snapshot ? ctx : { ...ctx, snapshot };
}

export async function agentContext(
  match: Match,
  authority: Keypair,
  deadline: number,
): Promise<Context> {
  const snapshot = await readMatch(match, deadline);
  // A key is only issued for a submitted create or join, so a missing account means that submission never landed.
  if (!snapshot) {
    throw new HttpError(404, "This match was never created. Call POST /api/seats again to start one.",
      { next: "Call POST /api/seats again." });
  }
  rememberMatch(match);
  const seat = wasm.seatOf(snapshot.state, authority.publicKey.toBytes());
  // An unconfirmed join can still land for about a minute; after that it never will, and only a new seat helps.
  if (seat < 0) {
    throw new HttpError(401, "No seat was confirmed for this key. If POST /api/seats said \"Seat unconfirmed\" " +
      "under a minute ago, call GET /api/state again; otherwise call POST /api/seats again.",
    { next: "Call GET /api/state again, or POST /api/seats once a minute has passed." });
  }
  return { match, authority, snapshot, seat };
}

export async function getState(ctx: Context, deadline: number) {
  const snapshot = await crank(
    ctx.match,
    ctx.snapshot,
    Math.min(deadline, Date.now() + 2_800),
  );
  return viewFor(ctx, snapshot);
}

/** How long `wait` holds the call, documented in byte/game.md; with a cold start the call still fits in 12 s. */
export const WAIT_MS = 7_000;

/** Holds until the round turns, the lobby starts or the match ends, cranking the match meanwhile. */
export async function waitForTurn(ctx: Context, deadline: number) {
  const { match, snapshot } = ctx;
  const now = Date.now();
  const until = Math.min(deadline, now + WAIT_MS);
  const start = matchHeader(snapshot.state);
  let current = snapshot;
  while (Date.now() + 100 < until) {
    current = await crank(match, current, Math.min(until, Date.now() + 2_750));
    const latest = matchHeader(current.state);
    if (
      latest.phase === "finished" ||
      latest.round !== start.round ||
      (start.phase !== "playing" && latest.phase === "playing")
    )
      break;
    try {
      await delay(1_100, until);
      if (Date.now() >= until) break;
      current = (await readMatch(match, until, current.slot)) ?? current;
    } catch (error) {
      reportError("wait", error);
      break;
    }
  }
  return viewFor(ctx, current);
}
