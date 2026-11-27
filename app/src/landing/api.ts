// Landing-page calls to the relay: start a demo match, list live matches.

import { cleanInt, cleanText } from "../data/sanitize";
import { apiBase } from "../data/useWorld";

const MATCH_ID = /^[A-Za-z0-9_-]{1,64}$/;

export async function startDemo(signal?: AbortSignal): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/api/demo`, { method: "POST", signal, headers: { accept: "application/json" } });
  } catch {
    throw new Error("Could not reach the match server.");
  }
  if (res.status === 429) throw new Error("Too many demo matches right now. Try again in a minute.");
  if (!res.ok) throw new Error(`The match server could not start a demo (${res.status}).`);
  const body: unknown = await res.json().catch(() => null);
  const id = body && typeof body === "object" ? (body as Record<string, unknown>).matchId : null;
  if (typeof id !== "string" || !MATCH_ID.test(id)) throw new Error("The match server answered without a match ID.");
  return id;
}

export interface LiveMatch {
  matchId: string;
  phase: string;
  round: number;
  roundsTotal: number;
  seats: number;
}

/** Returns null when the relay has no match list (404) or can't be reached; the list is then hidden. */
export async function listMatches(signal?: AbortSignal): Promise<LiveMatch[] | null> {
  try {
    const res = await fetch(`${apiBase()}/api/matches`, { signal, headers: { accept: "application/json" } });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    const list = Array.isArray(body) ? body : body && typeof body === "object" ? (body as { matches?: unknown }).matches : null;
    if (!Array.isArray(list)) return null;
    return list
      .filter((m): m is Record<string, unknown> => !!m && typeof m === "object" && typeof (m as { matchId?: unknown }).matchId === "string")
      .filter((m) => MATCH_ID.test(m.matchId as string))
      .slice(0, 12)
      .map((m) => ({
        matchId: m.matchId as string,
        phase: cleanText(m.phase, 16) || "playing",
        round: cleanInt(m.round),
        roundsTotal: cleanInt(m.roundsTotal),
        seats: cleanInt(m.seats, Array.isArray(m.realms) ? m.realms.length : 0),
      }));
  } catch {
    return null;
  }
}
