// The loud moments get a banner across the top of the map: first contact, treaties, wars, broken oaths, a capital
// falling, a new age and a realm's end.

import type { GameEvent, WorldView } from "../data/types";
import { AGES } from "../strings";

export type Tone = "gold" | "blood" | "ink" | "sky";

export interface Announcement {
  id: string;
  at: number;
  tone: Tone;
  title: string;
  sub: string;
  seat: number;
  other: number | null;
}

function nameOf(world: WorldView, seat: number | null): string {
  if (seat === null) return "";
  return world.realms.find((r) => r.seat === seat)?.realm ?? `Seat ${seat + 1}`;
}

function treatyKind(world: WorldView, e: GameEvent): string {
  const s = world.stances.find((x) => (x.a === e.seat && x.b === e.other) || (x.b === e.seat && x.a === e.other));
  if (s?.stance === "alliance" || /alliance/i.test(e.text)) return "an alliance";
  const m = /(\d+)-round truce/i.exec(e.text);
  return m ? `a ${m[1]}-round truce` : "a truce";
}

function headline(world: WorldView, e: GameEvent): Omit<Announcement, "id" | "at" | "seat" | "other"> | null {
  const a = nameOf(world, e.seat);
  const b = nameOf(world, e.other);
  switch (e.kind) {
    case "first_contact":
      return { tone: "ink", title: "First contact", sub: `${a} meets ${b}` };
    case "treaty_signed": {
      const kind = treatyKind(world, e);
      return { tone: kind === "an alliance" ? "gold" : "sky", title: `${a} and ${b} swear ${kind}`, sub: "Sworn on-chain. Breaking it costs 8 Renown." };
    }
    case "war_declared":
      return { tone: "blood", title: `${a} declares war on ${b}`, sub: "Borders open. Farms burn." };
    case "oath_broken":
      return { tone: "blood", title: `${a} breaks its oath to ${b}`, sub: "Oathbreaker: −8 Renown, Shaken for 2 rounds" };
    case "city_captured": {
      const city = world.cities.find((c) => c.tile === e.tile);
      if (!city?.capital) return null;
      return { tone: "blood", title: `The capital of ${b} falls`, sub: `${city.name} is taken by ${a}` };
    }
    case "age_advanced": {
      const realm = world.realms.find((r) => r.seat === e.seat);
      return { tone: "gold", title: `${a} enters the ${AGES[realm?.age ?? 2] ?? "next age"}`, sub: "Every unit fights harder" };
    }
    case "realm_eliminated":
      return { tone: "blood", title: `${a} is no more`, sub: "Its last city has fallen" };
    default:
      return null;
  }
}

export function announcementsFor(events: GameEvent[], world: WorldView, now: number, spreadMs: number): Announcement[] {
  const out: Announcement[] = [];
  const loud = events.filter((e) => headline(world, e) !== null);
  loud.forEach((e, i) => {
    const h = headline(world, e);
    if (!h) return;
    out.push({ ...h, id: `ann-${e.seq}`, at: now + (loud.length > 1 ? (i * spreadMs) / loud.length : 0), seat: e.seat, other: e.other });
  });
  return out;
}
