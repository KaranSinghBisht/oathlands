// Turns new chronicle events into cues for the map (effects), the banner (announcements) and reason bubbles.
// Each event's seq is played once.

import { cleanText } from "../data/sanitize";
import type { GameEvent, Stock, WorldView } from "../data/types";
import {
  battleLosses,
  builtCue,
  renownDelta,
  treatmentOf,
  type CueKind,
} from "./kinds";
import { cueNote, type ParcelLeg } from "./readout";

export type { CueKind } from "./kinds";

export interface Cue {
  id: string;
  kind: CueKind;
  tile: string | null;
  /** The acting realm; null for match-wide events. */
  seat: number | null;
  other: number | null;
  /** performance.now() time at which to play, so a batch of events is spread across the update interval. */
  at: number;
  /** Battle losses from the sentence: units the actor lost and units it killed. */
  losses: { lost: number; killed: number } | null;
  capital: boolean;
  /** Map callout, when the event has one (research, a market, a trade). */
  note: string | null;
  legs: ParcelLeg[];
}

export interface Bubble {
  id: string;
  tile: string;
  seat: number;
  text: string;
  from: number;
  until: number;
}

function cueKindOf(e: GameEvent, world: WorldView): CueKind | null {
  const base = treatmentOf(e.kind).cue;
  if (base !== "built") return base;
  const tile = e.tile ? world.tiles.find((t) => t.id === e.tile) : undefined;
  return builtCue(e.text, tile?.improvement);
}

function isCapitalCapture(e: GameEvent, world: WorldView): boolean {
  const delta = renownDelta(e.text);
  if (delta !== null && delta >= 15) return true;
  return !!world.cities.find((c) => c.tile === e.tile)?.capital;
}

export function cuesFor(
  events: GameEvent[],
  world: WorldView,
  now: number,
  spreadMs: number,
  prev?: Map<number, Stock>,
): Cue[] {
  const relevant = events
    .map((e) => ({ e, kind: cueKindOf(e, world) }))
    .filter((x): x is { e: GameEvent; kind: CueKind } => x.kind !== null);
  const step = relevant.length > 1 ? spreadMs / relevant.length : 0;
  return relevant.map(({ e, kind }, i) => {
    const extra = cueNote(
      e,
      world,
      e.seat === null ? undefined : prev?.get(e.seat),
    );
    return {
      id: `cue-${e.seq}`,
      kind,
      tile: e.tile,
      seat: e.seat,
      other: e.other,
      at: now + i * step,
      losses: battleLosses(e.text),
      capital: kind === "capture" && isCapitalCapture(e, world),
      note: extra.note,
      legs: extra.legs,
    };
  });
}

export function bubblesFor(
  events: GameEvent[],
  world: WorldView,
  now: number,
  spreadMs: number,
): Bubble[] {
  const capitalOf = (seat: number) =>
    world.cities.find((c) => c.owner === seat && c.capital)?.tile ?? null;
  const out: Bubble[] = [];
  const withWhy = events.filter(
    (e): e is GameEvent & { seat: number } => !!e.why && e.seat !== null,
  );
  withWhy.forEach((e, i) => {
    const tile = e.tile ?? capitalOf(e.seat);
    if (!tile) return;
    const start =
      now + (withWhy.length > 1 ? (i * spreadMs) / withWhy.length : 0);
    out.push({
      id: `why-${e.seq}`,
      tile,
      seat: e.seat,
      text: cleanText(e.why, 140),
      from: start,
      until: start + 6000,
    });
  });
  return out;
}
