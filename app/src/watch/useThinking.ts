// "<Realm> is thinking…": while the followed realm's turn is open and it has done nothing new for a while, so a still
// map reads as an agent deciding rather than a frozen stream. Needs `turnEnded` in the world view; without it, nothing.
// Never for a seat a steward runs (no agent to wait on) or while the board is stale (the page cannot know). The wait
// before it shows follows the agent's own pace, so it does not flash up just before an order that was due anyway.
// After a minute of quiet it says how long, and how long the round clock still allows.

import { useEffect, useRef, useState } from "react";
import type { Realm, WorldView } from "../data/types";

const QUIET_MIN_MS = 8000;
const QUIET_MAX_MS = 20_000;
/** The line appears once the quiet is this much longer than the agent's usual gap between orders. */
const PACE_FACTOR = 1.5;
const LONG_QUIET_MS = 60_000;
const PACE_SAMPLES = 6;

export interface Thinking {
  realm: Realm;
  /** Set after a minute of quiet: how long the realm has been quiet, in ms. */
  quietMs: number | null;
  /** Seconds the round clock still allows, when the quiet is long. */
  endsInS: number;
}

function lastSeqOf(world: WorldView, seat: number | null): number {
  let last = -1;
  for (const e of world.events) if (e.seat === seat && e.seq > last) last = e.seq;
  return last;
}

function median(xs: number[]): number {
  const s = xs.slice().sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
}

/** How long to wait before saying the realm is thinking, from the gaps between its recent orders. */
function usePatience(lastOwn: number, round: number): number {
  const arrivals = useRef<number[]>([]);
  const roundRef = useRef(round);
  useEffect(() => {
    if (roundRef.current !== round) {
      roundRef.current = round;
      arrivals.current = [];
    }
    if (lastOwn >= 0) arrivals.current = [...arrivals.current, performance.now()].slice(-PACE_SAMPLES);
  }, [lastOwn, round]);
  const a = arrivals.current;
  const gaps = a.slice(1).map((t, i) => t - a[i]);
  if (gaps.length === 0) return QUIET_MIN_MS;
  return Math.min(QUIET_MAX_MS, Math.max(QUIET_MIN_MS, PACE_FACTOR * median(gaps)));
}

export function useThinking(
  world: WorldView,
  seat: number | null,
  following: boolean,
  stale: boolean,
  receivedAt: number,
): Thinking | null {
  const realm = seat === null ? null : (world.realms.find((r) => r.seat === seat) ?? null);
  const open =
    following && !stale && world.phase === "playing" && realm?.status === "alive" && !realm.steward &&
    realm.turnEnded === false;
  const lastOwn = lastSeqOf(world, seat);
  const patience = usePatience(lastOwn, world.round);
  const [since, setSince] = useState(() => performance.now());
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const t = performance.now();
    setSince(t);
    setNow(t);
  }, [lastOwn, world.round, open, seat]);
  useEffect(() => {
    if (!open) return;
    const id = window.setInterval(() => setNow(performance.now()), 1000);
    return () => window.clearInterval(id);
  }, [open]);
  const quiet = now - since;
  if (!open || !realm || quiet < patience) return null;
  const endsInS = Math.max(0, world.roundEndsInSeconds - (now - receivedAt) / 1000);
  return { realm, quietMs: quiet >= LONG_QUIET_MS ? quiet : null, endsInS };
}
