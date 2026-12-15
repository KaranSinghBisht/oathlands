/**
 * Calls that landed nothing on an open turn, per seat, so one honest mistake costs nothing and only a repeat at the
 * same position (same round, same move number) hands a step to the advisers.
 *
 * The count lives in this relay instance's memory. Instances start, stop and share no state, so it is best effort:
 * a lost count costs the agent one more plain refusal, never a stall, because the next strike counts again.
 */
const TTL_MS = 10 * 60_000;
const MAX_ENTRIES = 5_000;

type Entry = { position: string; count: number; at: number };
const entries = new Map<string, Entry>();
/** The last grace given per seat (see `noteStrike`); kept apart so a landed step does not hand out another. */
const graces = new Map<string, { grace: string; at: number }>();

function keyOf(matchId: string, seat: number) {
  return `${matchId}:${seat}`;
}

function prune(map: Map<string, { at: number }>, now: number) {
  for (const [key, entry] of map) {
    if (map.size <= MAX_ENTRIES && now - entry.at < TTL_MS) break;
    map.delete(key);
  }
}

/** Whether this grace is new for the seat; records it. Re-inserting keeps last-used order for pruning. */
function newGrace(key: string, grace: string, now: number): boolean {
  const before = graces.get(key);
  const fresh = !before || before.grace !== grace || now - before.at >= TTL_MS;
  graces.delete(key);
  graces.set(key, { grace, at: fresh ? now : before.at });
  prune(graces, now);
  return fresh;
}

/**
 * Records a strike at this position and returns how many there have been in a row there, this one included.
 * `grace`: a stale call naming what came just before (the previous round, or the previous move number, as a late
 * duplicate or a resend of an action that landed does); the first one with a given grace returns 0 and is not
 * counted, so the agent's own first mistake stays free. Each grace is given once (the previous round once per round,
 * not once per position), and later stale calls count as usual, so a caller stuck on an old value still gets help.
 */
export function noteStrike(matchId: string, seat: number, round: number, move: number, grace?: string): number {
  const key = keyOf(matchId, seat);
  const position = `${round}:${move}`;
  const now = Date.now();
  if (grace && newGrace(key, grace, now)) return 0;
  const before = entries.get(key);
  const same = !!before && before.position === position && now - before.at < TTL_MS;
  const count = same ? before.count + 1 : 1;
  entries.delete(key);
  entries.set(key, { position, count, at: now });
  prune(entries, now);
  return count;
}

/** A landed step is progress: the next mistake is free again. */
export function clearStrikes(matchId: string, seat: number) {
  entries.delete(keyOf(matchId, seat));
}

/** For tests that load unrelated states under one match id. */
export function resetStrikes() {
  entries.clear();
  graces.clear();
}
