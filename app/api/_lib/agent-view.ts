import type { Keypair } from "@solana/web3.js";
import * as wasm from "../../wasm/node/oathlands.js";
import { crank } from "./crank.ts";
import { HttpError, reportError } from "./http.ts";
import { rememberMatch } from "./matches.ts";
import { matchHeader, readMatch, type Match, type Snapshot } from "./program.ts";
import { delay, secondsNow } from "./rpc.ts";

export type AgentView = {
  error: string | null;
  you?: { status?: string; turnEnded?: boolean; stock?: { lore?: number } };
  realms?: { seat: number; realm: string | null }[];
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
/** A track the realm cannot buy stays listed, with a bare lore cost. Name the gap so it is not read as available. */
function noteAffordability(view: AgentView): AgentView {
  const council = view.council as
    { research?: Record<string, unknown>[] } | undefined;
  const lore = view.you?.stock?.lore;
  if (typeof lore !== "number" || !Array.isArray(council?.research))
    return view;
  for (const tech of council.research) {
    if (
      tech.affordable === false &&
      typeof tech.cost === "number" &&
      tech.cost > lore
    ) {
      tech.cannotAfford = `need ${tech.cost - lore} more lore`;
    }
  }
  return view;
}

export function agentView(
  match: Match,
  snapshot: Snapshot,
  seat: number,
): AgentView {
  return noteAffordability(
    JSON.parse(
      wasm.agentView(snapshot.state, seat, secondsNow(), match.text),
    ) as AgentView,
  );
}

export async function agentContext(
  match: Match,
  authority: Keypair,
  deadline: number,
): Promise<Context> {
  const snapshot = await readMatch(match, deadline);
  if (!snapshot) throw new HttpError(404, "Match unavailable. Call GET /api/matches to find it.");
  rememberMatch(match);
  const seat = wasm.seatOf(snapshot.state, authority.publicKey.toBytes());
  if (seat < 0)
    throw new HttpError(401, "No confirmed seat for this key. Call GET /api/state with the key issued for your seat.");
  return { match, authority, snapshot, seat };
}

export async function getState(ctx: Context, deadline: number) {
  const snapshot = await crank(
    ctx.match,
    ctx.snapshot,
    Math.min(deadline, Date.now() + 2_800),
  );
  return agentView(ctx.match, snapshot, ctx.seat);
}

/** How long `wait` holds the call, documented in byte/game.md; with a cold start the call still fits in 12 s. */
export const WAIT_MS = 7_000;

export async function waitForTurn(ctx: Context, deadline: number) {
  const { match, seat, snapshot } = ctx;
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
  return agentView(match, current, seat);
}

