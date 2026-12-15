// What a chronicle line means for the stream: which tile to look at, the caption, and the goods a trade moves.
// Sentences come from the engine (crates/wasm/src/events.rs). `why` is often null; the line still has to read.

import { cleanText } from "../data/sanitize";
import type { GameEvent, Stock, WorldView } from "../data/types";
import { TECH_UNLOCK } from "../strings";
import { announcementOf, type Announcement } from "./announce";

export const RESOURCE_KEYS = [
  "grain",
  "timber",
  "iron",
  "gold",
  "lore",
] as const;
export type ResourceKey = (typeof RESOURCE_KEYS)[number];

// The victory card covers the end of a match, so `match_won` is not a shot.
const SKIP = new Set(["explored", "turn_ended", "round_advanced", "match_won"]);
/** Moments of any realm that are never dropped from the follow queue and always carry their banner. */
const MAJOR = new Set([
  "city_captured",
  "realm_eliminated",
  "war_declared",
  "treaty_signed",
  "oath_broken",
  "alliance_renounced",
  "silenced",
  "abdicated",
]);
/** Kept ahead of other realms' routine shots when the queue has to drop something. */
const NOTABLE = new Set(["first_contact", "age_advanced"]);
/** Other realms' events worth a shot at all; the rest of what they do is not followed. */
const FOLLOWED = new Set([...MAJOR, ...NOTABLE, "battle_won", "battle_lost", "city_founded"]);

/** 0: never dropped (also any of the followed realm's own). 1: dropped only after 2. 2: other realms' routine. */
export type ShotTier = 0 | 1 | 2;

function tierOf(kind: string): ShotTier {
  return MAJOR.has(kind) ? 0 : NOTABLE.has(kind) ? 1 : 2;
}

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
  /** The acting realm's name, so merged orders can drop it from every clause after the first. */
  actor: string;
  /** Anything louder than a routine order (a founding, battle, contact, age or any major moment) gets its own caption. */
  big: boolean;
  /** How hard the follow queue holds on to this shot when the followed realm is not the actor. */
  tier: ShotTier;
  /** The banner that plays with this shot, built from the event so it never depends on the feed still holding it. */
  banner: Announcement | null;
  /** Which world view the event first appeared in; only one view's orders are merged together. */
  batch: number;
  /** Every event this caption covers; more than one when several orders were merged into it. */
  seqs: number[];
  /** Tiles the camera keeps in view: the acted tile and both ends of any goods in flight. */
  frame: string[];
  /** The single shots a merged caption was built from. */
  parts?: FollowShot[];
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
  return e.seat === seat || FOLLOWED.has(e.kind);
}

/** Where the camera goes. A fallen realm has no city left, so it looks at the city whose capture ended it. */
function shotTile(e: GameEvent & { seat: number }, world: WorldView): string | null {
  const own = e.tile ?? capitalTile(world, e.seat);
  if (own) return own;
  const lost = world.events.filter((x) => x.kind === "city_captured" && x.other === e.seat && x.tile).at(-1);
  return lost?.tile ?? (e.other !== null ? capitalTile(world, e.other) : null);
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
  // The event does not name what was paid. Read it from the stock only when exactly one other resource fell by the
  // price; if two fell (a recruit in the same poll, say), either could be the payment, so none is drawn.
  const fell = RESOURCE_KEYS.filter((key) => key !== got && next[key] < prev[key]);
  if (fell.length !== 1 || next[fell[0]] - prev[fell[0]] !== -2 * n) return null;
  return { resource: fell[0], amount: -2 * n, from: city, to: stall };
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
  batch = 0,
): FollowShot[] {
  const out: FollowShot[] = [];
  for (const e of events) {
    const shot = shotOf(e, world, seat, prev, batch);
    if (shot) out.push(shot);
  }
  return out;
}

function shotOf(
  e: GameEvent,
  world: WorldView,
  seat: number,
  prev: Map<number, Stock>,
  batch: number,
): FollowShot | null {
  if (!wantsFollow(e, seat) || e.seat === null) return null;
  const tile = shotTile({ ...e, seat: e.seat }, world);
  if (!tile) return null;
  const extra = cueNote(e, world, prev.get(e.seat));
  const realm = world.realms.find((r) => r.seat === e.seat)?.realm ?? "";
  const researched = e.kind === "researched" ? researchCaption(realm, e.text) : null;
  const text = researched ?? cleanText(e.text, 180);
  const ends = extra.legs.flatMap((l) => [l.from, l.to]);
  return {
    id: `shot-${e.seq}`,
    seq: e.seq,
    seat: e.seat,
    tile,
    text,
    why: e.why ? cleanText(e.why, 140) : null,
    note: extra.note,
    legs: extra.legs,
    actor: realm,
    big: FOLLOWED.has(e.kind),
    tier: tierOf(e.kind),
    banner: announcementOf(world, e, 0),
    batch,
    seqs: [e.seq],
    frame: [...new Set([tile, ...ends])],
  };
}

export function rememberStock(
  into: Map<number, Stock>,
  world: WorldView,
): void {
  for (const r of world.realms) into.set(r.seat, { ...r.stock });
}
