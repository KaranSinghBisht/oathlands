// Diffs consecutive world views by event seq. Events already in the first view are history (chronicle only); every
// later seq is played once: map cues, reason bubbles and announcements.

import { useEffect, useRef, useState } from "react";
import type { GameEvent, WorldView } from "../data/types";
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

const EMPTY: Feed = { chronicle: [], cues: [], bubbles: [], announcements: [], cracks: [] };

/**
 * `intervalMs` is how often a new world view arrives; a batch of new events is spread across it. A new `resetKey`
 * (a replay jumping to another round) starts the feed over, as a new match does.
 */
export function useFeed(world: WorldView | null, reducedMotion: boolean, intervalMs: number, resetKey = 0): Feed {
  const [feed, setFeed] = useState<Feed>(EMPTY);
  const lastSeq = useRef<number | null>(null);
  const matchRef = useRef<string | null>(null);

  useEffect(() => {
    if (!world) return;
    const key = `${world.matchId}#${resetKey}`;
    if (matchRef.current !== key) {
      matchRef.current = key;
      lastSeq.current = null;
      setFeed(EMPTY);
    }
    const prevSeq = lastSeq.current;
    const fresh = prevSeq === null ? [] : world.events.filter((e) => e.seq > prevSeq);
    const maxSeq = world.events.reduce((m, e) => Math.max(m, e.seq), prevSeq ?? 0);
    lastSeq.current = maxSeq;
    const now = performance.now();
    const spread = reducedMotion ? 0 : intervalMs * 0.85;
    setFeed((prev) => {
      const known = new Set(prev.chronicle.map((e) => e.seq));
      const added = (prevSeq === null ? world.events : fresh).filter((e) => !known.has(e.seq));
      const chronicle = [...added.slice().reverse(), ...prev.chronicle].slice(0, CHRONICLE_MAX);
      if (fresh.length === 0) return { ...prev, chronicle };
      const keepAfter = now - 8000;
      return {
        chronicle,
        cues: [...prev.cues.filter((c) => c.at > keepAfter), ...cuesFor(fresh, world, now, spread)],
        bubbles: [...prev.bubbles.filter((b) => b.until > now), ...bubblesFor(fresh, world, now, spread)].slice(-6),
        announcements: [...prev.announcements.filter((a) => a.at > now - 60_000), ...announcementsFor(fresh, world, now, spread)],
        cracks: [
          ...prev.cracks.filter((c) => c.at > now - 6000),
          ...fresh
            .filter((e) => e.kind === "oath_broken" && e.seat !== null && e.other !== null)
            .map((e) => ({ a: e.seat as number, b: e.other as number, at: now })),
        ],
      };
    });
  }, [world, reducedMotion, intervalMs, resetKey]);

  return feed;
}
