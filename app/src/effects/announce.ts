// The loud moments get a banner across the top of the map: first contact, treaties, wars, broken oaths, a city
// falling, a new age, a renounced alliance, an abdication or a steward taking over, and a realm's end. Sentences come
// from the engine (crates/wasm/src/events.rs); numbers are read from them where the event carries no field for them.

import type { GameEvent, WorldView } from "../data/types";
import { AGES } from "../strings";
import { ageName, renownDelta } from "./kinds";

export type Tone = "gold" | "blood" | "ink" | "sky";

export interface Announcement {
  id: string;
  /** The event it announces. */
  seq: number;
  at: number;
  tone: Tone;
  title: string;
  sub: string;
  seat: number | null;
  other: number | null;
}

type Headline = Omit<Announcement, "id" | "seq" | "at" | "seat" | "other">;

function nameOf(world: WorldView, seat: number | null): string {
  if (seat === null) return "A realm";
  return world.realms.find((r) => r.seat === seat)?.realm ?? `Seat ${seat + 1}`;
}

function treatyHeadline(world: WorldView, e: GameEvent, a: string, b: string): Headline {
  if (/alliance/i.test(e.text)) {
    return { tone: "gold", title: `${a} and ${b} swear an alliance`, sub: "Shared sight, open borders. Breaking it is oathbreaking." };
  }
  const s = world.stances.find((x) => (x.a === e.seat && x.b === e.other) || (x.b === e.seat && x.a === e.other));
  const until = s?.stance === "truce" && s.endsRound !== null ? ` until round ${s.endsRound}` : "";
  return { tone: "sky", title: `${a} and ${b} swear a truce`, sub: `Sworn${until}. Breaking it costs Renown.` };
}

const CAPTURED = /captured (.+?) \(/;

function captureHeadline(world: WorldView, e: GameEvent, a: string, b: string): Headline {
  const delta = renownDelta(e.text);
  const city = world.cities.find((c) => c.tile === e.tile);
  const name = city?.name ?? CAPTURED.exec(e.text)?.[1] ?? null;
  if ((delta !== null && delta >= 15) || city?.capital) {
    return { tone: "blood", title: `The capital of ${b} falls`, sub: `${name ?? "It"} is taken by ${a}` };
  }
  return { tone: "blood", title: `${a} takes ${name ?? "a city"}`, sub: `from ${b}` };
}

function oathHeadline(e: GameEvent, a: string, b: string): Headline {
  const delta = renownDelta(e.text);
  const cost = delta !== null ? `${Math.abs(delta)} Renown` : "Renown";
  return { tone: "blood", title: `${a} breaks its oath to ${b}`, sub: `Oathbreaker: −${cost}, and Shaken` };
}

function ageHeadline(world: WorldView, e: GameEvent, a: string): Headline {
  const realm = world.realms.find((r) => r.seat === e.seat);
  const age = ageName(e.text) ?? AGES[realm?.age ?? 2] ?? "next age";
  return { tone: "gold", title: `${a} enters the ${age}`, sub: "Every unit fights harder" };
}

function headline(world: WorldView, e: GameEvent): Headline | null {
  const a = nameOf(world, e.seat);
  const b = nameOf(world, e.other);
  switch (e.kind) {
    case "first_contact":
      return { tone: "ink", title: "First contact", sub: `${a} meets ${b}` };
    case "treaty_signed":
      return treatyHeadline(world, e, a, b);
    case "war_declared":
      return { tone: "blood", title: `${a} declares war on ${b}`, sub: "Borders open. Farms burn." };
    case "oath_broken":
      return oathHeadline(e, a, b);
    case "alliance_renounced":
      return { tone: "ink", title: `${a} renounces its alliance with ${b}`, sub: "Honourably: a short truce follows" };
    case "city_captured":
      return captureHeadline(world, e, a, b);
    case "age_advanced":
      return ageHeadline(world, e, a);
    case "realm_eliminated":
      return { tone: "blood", title: `${a} is no more`, sub: "Its last city has fallen" };
    case "abdicated":
      return { tone: "ink", title: `${a} abdicates`, sub: "A steward plays on in its name" };
    case "silenced":
      return { tone: "ink", title: `${a}'s ruler falls silent`, sub: "A steward rules in their name" };
    default:
      return null;
  }
}

/** The banner for one event, or null when the event is not a loud one. */
export function announcementOf(world: WorldView, e: GameEvent, at: number): Announcement | null {
  const h = headline(world, e);
  return h ? { ...h, id: `ann-${e.seq}`, seq: e.seq, at, seat: e.seat, other: e.other } : null;
}

export function announcementsFor(events: GameEvent[], world: WorldView, now: number, spreadMs: number): Announcement[] {
  const loud = events
    .map((e) => ({ e, h: headline(world, e) }))
    .filter((x): x is { e: GameEvent; h: Headline } => x.h !== null);
  return loud.map(({ e, h }, i) => ({
    ...h,
    id: `ann-${e.seq}`,
    seq: e.seq,
    at: now + (loud.length > 1 ? (i * spreadMs) / loud.length : 0),
    seat: e.seat,
    other: e.other,
  }));
}
