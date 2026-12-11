// What a chronicle line means for the stream: which tile to look at, the caption, and the goods a trade moves.
// Sentences come from the engine (crates/wasm/src/events.rs). `why` is often null; the line still has to read.

import { cleanText } from "../data/sanitize";
import type { GameEvent, Stock, WorldView } from "../data/types";
import { TECH_UNLOCK } from "../strings";

export const RESOURCE_KEYS = [
  "grain",
  "timber",
  "iron",
  "gold",
  "lore",
] as const;
export type ResourceKey = (typeof RESOURCE_KEYS)[number];

const SKIP = new Set(["explored", "turn_ended", "round_advanced"]);
const BIG = new Set([
  "battle_won",
  "battle_lost",
  "city_founded",
  "city_captured",
  "war_declared",
  "treaty_signed",
  "oath_broken",
  "first_contact",
]);

const LEARNED = /learned ([A-Z][^.]*)/;
const BOUGHT = /bought (\d{1,4}) (grain|timber|iron|gold|lore) at market/i;
const SENT = /sent (\d{1,4}) (grain|timber|iron|gold|lore) to /i;

export interface ParcelLeg {
  resource: ResourceKey;
  /** Signed: positive goods travel `from` → `to`, negative the other way in the label. */
  amount: number;
  from: string;
  to: string;
}

export interface FollowShot {
  id: string;
  seq: number;
  seat: number;
  tile: string;
  text: string;
  why: string | null;
  note: string | null;
  legs: ParcelLeg[];
}

export function capitalTile(world: WorldView, seat: number): string | null {
  const cap =
    world.cities.find((c) => c.owner === seat && c.capital) ??
    world.cities.find((c) => c.owner === seat);
  return cap?.tile ?? null;
}

export function landIds(world: WorldView, seat: number): string[] {
  const owned = world.tiles
    .filter((t) => t.owner === seat && t.terrain !== "water")
    .map((t) => t.id);
  if (owned.length > 0) return owned;
  const cap = capitalTile(world, seat);
  return cap ? [cap] : [];
}

export function wantsFollow(e: GameEvent, seat: number): boolean {
  if (SKIP.has(e.kind) || e.seat === null) return false;
  return e.seat === seat || BIG.has(e.kind);
}

export function techPlate(text: string): string | null {
  const m = LEARNED.exec(text);
  return m ? m[1].trim() : null;
}

export function researchCaption(realm: string, text: string): string | null {
  const tech = techPlate(text);
  if (!tech) return null;
  const unlock = TECH_UNLOCK[tech];
  return unlock
    ? `${realm} learned ${tech}: ${unlock}`
    : `${realm} learned ${tech}`;
}

function marketTile(world: WorldView, seat: number): string | null {
  return (
    world.tiles.find((t) => t.owner === seat && t.improvement === "market")
      ?.id ?? null
  );
}

function tradeLegs(
  e: GameEvent,
  world: WorldView,
  prev: Stock | undefined,
): ParcelLeg[] {
  const seat = e.seat;
  if (seat === null) return [];
  const city = capitalTile(world, seat);
  if (!city) return [];
  if (e.kind === "tribute_sent") return tributeLegs(e, world, city);
  if (e.kind !== "traded") return [];
  const m = BOUGHT.exec(e.text);
  if (!m) return [];
  const got = m[2].toLowerCase() as ResourceKey;
  const n = Number(m[1]);
  const stall = marketTile(world, seat) ?? city;
  const realm = world.realms.find((r) => r.seat === seat);
  const legs: ParcelLeg[] = [
    { resource: got, amount: n, from: stall, to: city },
  ];
  const paid = paidLeg(prev, realm?.stock, got, n, city, stall);
  if (paid) legs.push(paid);
  return legs;
}

function paidLeg(
  prev: Stock | undefined,
  next: Stock | undefined,
  got: ResourceKey,
  n: number,
  city: string,
  stall: string,
): ParcelLeg | null {
  if (!prev || !next) return null;
  for (const key of RESOURCE_KEYS) {
    if (key === got || next[key] - prev[key] !== -2 * n) continue;
    return { resource: key, amount: -2 * n, from: city, to: stall };
  }
  return null;
}

function tributeLegs(
  e: GameEvent,
  world: WorldView,
  city: string,
): ParcelLeg[] {
  const m = SENT.exec(e.text);
  if (!m || e.other === null) return [];
  const dest = capitalTile(world, e.other);
  if (!dest) return [];
  return [
    {
      resource: m[2].toLowerCase() as ResourceKey,
      amount: -Number(m[1]),
      from: city,
      to: dest,
    },
  ];
}

export function cueNote(
  e: GameEvent,
  world: WorldView,
  prev: Stock | undefined,
): { note: string | null; legs: ParcelLeg[] } {
  const legs = tradeLegs(e, world, prev);
  if (e.kind === "researched" && e.seat !== null) {
    return { note: techPlate(e.text), legs };
  }
  // Built markets already get a standing Market plate from syncMarketLabels, and trades show flying parcels.
  return { note: null, legs };
}

export function shotsFrom(
  events: GameEvent[],
  world: WorldView,
  seat: number,
  prev: Map<number, Stock>,
): FollowShot[] {
  const out: FollowShot[] = [];
  for (const e of events) {
    const shot = shotOf(e, world, seat, prev);
    if (shot) out.push(shot);
  }
  return out;
}

function shotOf(
  e: GameEvent,
  world: WorldView,
  seat: number,
  prev: Map<number, Stock>,
): FollowShot | null {
  if (!wantsFollow(e, seat) || e.seat === null) return null;
  const tile = e.tile ?? capitalTile(world, e.seat);
  if (!tile) return null;
  const extra = cueNote(e, world, prev.get(e.seat));
  const realm = world.realms.find((r) => r.seat === e.seat)?.realm ?? "";
  const researched = e.kind === "researched" ? researchCaption(realm, e.text) : null;
  const text = researched ?? cleanText(e.text, 180);
  return {
    id: `shot-${e.seq}`,
    seq: e.seq,
    seat: e.seat,
    tile,
    text,
    why: e.why ? cleanText(e.why, 140) : null,
    note: extra.note,
    legs: extra.legs,
  };
}

export function rememberStock(
  into: Map<number, Stock>,
  world: WorldView,
): void {
  for (const r of world.realms) into.set(r.seat, { ...r.stock });
}
