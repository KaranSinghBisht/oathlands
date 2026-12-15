// Diffs consecutive world views by event seq. Events already in the first view are history (chronicle only); every
// later seq is played once: map cues, reason bubbles and announcements.

import { useEffect, useRef, useState } from "react";
import type { GameEvent, Stock, WorldView } from "../data/types";
import { rememberStock } from "./readout";
import { announcementsFor, type Announcement } from "./announce";
import { bubblesFor, cuesFor, type Bubble, type Cue } from "./cues";

const CHRONICLE_MAX = 240;

export interface Feed {
  chronicle: GameEvent[];
  cues: Cue[];
  bubbles: Bubble[];
  announcements: Announcement[];
  /** Seats whose oath broke recently, for the treaty web's crack animation. */
  cracks: { a: number; b: number; at: number }[];
}

/** A reason or signature the relay matched on a later poll replaces the chronicle line that lacked it. */
function withLateDetails(chronicle: GameEvent[], events: GameEvent[]): GameEvent[] {
  const latest = new Map(events.map((e) => [e.seq, e]));
  let changed = false;
  const out = chronicle.map((e) => {
    const now = latest.get(e.seq);
    if (!now || ((e.why || !now.why) && (e.signature || !now.signature))) return e;
    changed = true;
    return now;
  });
  return changed ? out : chronicle;
}

const EMPTY: Feed = {
  chronicle: [],
  cues: [],
  bubbles: [],
  announcements: [],
  cracks: [],
};

/**
 * `intervalMs` is how often a new world view arrives; a batch of new events is spread across it. A new `resetKey`
 * (a replay jumping to another round) starts the feed over, as a new match does.
 */
export function useFeed(
  world: WorldView | null,
  reducedMotion: boolean,
  intervalMs: number,
  resetKey = 0,
): Feed {
  const [feed, setFeed] = useState<Feed>(EMPTY);
  const lastSeq = useRef<number | null>(null);
  const matchRef = useRef<string | null>(null);
  const stocks = useRef(new Map<number, Stock>());

  useEffect(() => {
    if (!world) return;
    const key = `${world.matchId}#${resetKey}`;
    if (matchRef.current !== key) {
      matchRef.current = key;
      lastSeq.current = null;
      stocks.current = new Map();
      setFeed(EMPTY);
    }
    const prevStock = new Map(stocks.current);
    const prevSeq = lastSeq.current;
    const fresh =
      prevSeq === null ? [] : world.events.filter((e) => e.seq > prevSeq);
    const maxSeq = world.events.reduce(
      (m, e) => Math.max(m, e.seq),
      prevSeq ?? 0,
    );
    lastSeq.current = maxSeq;
    const now = performance.now();
    const spread = reducedMotion ? 0 : intervalMs * 0.85;
    setFeed((prev) => {
      const known = new Set(prev.chronicle.map((e) => e.seq));
      const added = (prevSeq === null ? world.events : fresh).filter(
        (e) => !known.has(e.seq),
      );
      const chronicle = [...added.slice().reverse(), ...withLateDetails(prev.chronicle, world.events)].slice(
        0,
        CHRONICLE_MAX,
      );
      if (fresh.length === 0) return { ...prev, chronicle };
      const keepAfter = now - 8000;
      // On a large reconnect jump, show only the recent cues so the map doesn't replay a backlog at once.
      const recent = fresh.length > 24 ? fresh.slice(-12) : fresh;
      return {
        chronicle,
        cues: [
          ...prev.cues.filter((c) => c.at > keepAfter),
          ...cuesFor(recent, world, now, spread, prevStock),
        ],
        bubbles: [
          ...prev.bubbles.filter((b) => b.until > now),
          ...bubblesFor(recent, world, now, spread),
        ].slice(-6),
        announcements: [
          ...prev.announcements.filter((a) => a.at > now - 60_000),
          ...announcementsFor(recent, world, now, spread),
        ],
        cracks: [
          ...prev.cracks.filter((c) => c.at > now - 6000),
          ...recent
            .filter(
              (e) =>
                e.kind === "oath_broken" && e.seat !== null && e.other !== null,
            )
            .map((e) => ({
              a: e.seat as number,
              b: e.other as number,
              at: now,
            })),
        ],
      };
    });
    rememberStock(stocks.current, world);
  }, [world, reducedMotion, intervalMs, resetKey]);

  return feed;
}
