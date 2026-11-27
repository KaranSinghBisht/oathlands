// Turns new chronicle events into cues for the map (effects), the banner (announcements) and reason bubbles.
// Each event's seq is played once.

import { cleanText } from "../data/sanitize";
import type { GameEvent, WorldView } from "../data/types";

export type CueKind =
  | "battle" | "pillage" | "capture" | "founded" | "upgrade" | "age" | "contact" | "ruin" | "treaty" | "oath" | "war"
  | "eliminated" | "built" | "recruit";

export interface Cue {
  id: string;
  kind: CueKind;
  tile: string | null;
  seat: number;
  other: number | null;
  /** performance.now() time at which to play, so a batch of events is spread across the poll interval. */
  at: number;
  numbers: [number, number] | null;
  capital: boolean;
}

export interface Bubble {
  id: string;
  tile: string;
  seat: number;
  text: string;
  from: number;
  until: number;
}

const KIND_TO_CUE: Record<string, CueKind> = {
  battle_won: "battle", battle_lost: "battle", pillaged: "pillage", city_captured: "capture", city_founded: "founded",
  city_upgraded: "upgrade", age_advanced: "age", first_contact: "contact", ruin_taken: "ruin", treaty_signed: "treaty",
  oath_broken: "oath", war_declared: "war", realm_eliminated: "eliminated", built: "built", recruited: "recruit",
};

export function battleNumbers(text: string): [number, number] | null {
  const m = /(\d{1,4})\s*(?:vs\.?|to|against)\s*(\d{1,4})/i.exec(text);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

export function cuesFor(events: GameEvent[], world: WorldView, now: number, spreadMs: number): Cue[] {
  const relevant = events.filter((e) => KIND_TO_CUE[e.kind]);
  const step = relevant.length > 1 ? spreadMs / relevant.length : 0;
  return relevant.map((e, i) => {
    const city = world.cities.find((c) => c.tile === e.tile);
    return {
      id: `cue-${e.seq}`,
      kind: KIND_TO_CUE[e.kind],
      tile: e.tile,
      seat: e.seat,
      other: e.other,
      at: now + i * step,
      numbers: battleNumbers(e.text),
      capital: !!city?.capital,
    };
  });
}

export function bubblesFor(events: GameEvent[], world: WorldView, now: number, spreadMs: number): Bubble[] {
  const capitalOf = (seat: number) => world.cities.find((c) => c.owner === seat && c.capital)?.tile ?? null;
  const out: Bubble[] = [];
  const withWhy = events.filter((e) => e.why);
  withWhy.forEach((e, i) => {
    const tile = e.tile ?? capitalOf(e.seat);
    if (!tile) return;
    const start = now + (withWhy.length > 1 ? (i * spreadMs) / withWhy.length : 0);
    out.push({ id: `why-${e.seq}`, tile, seat: e.seat, text: cleanText(e.why, 140), from: start, until: start + 6000 });
  });
  return out;
}
