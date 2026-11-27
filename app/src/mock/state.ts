// Mock match state and the helpers every mock module shares (claiming land, exploring, emitting events).

import { hexDistance, neighbours, tileId, type ColRow } from "../data/hex";
import type { Feature, GameEvent, Improvement, StanceKind, Terrain, Units } from "../data/types";
import { REALMS, type RealmInfo } from "../strings";
import { generateMap, passable } from "./mapgen";
import { fakeSignature, hashString, mulberry32, shuffle, type Rng } from "./rng";

export type Temperament = "warden" | "reaver" | "chancellor";

export interface MTile {
  col: number;
  row: number;
  terrain: Terrain;
  feature: Feature;
  owner: number | null;
  city: number | null;
  claimedBy: number | null;
  improvement: Improvement;
  explored: number;
}

export interface MCity {
  id: number;
  name: string;
  tile: number;
  owner: number;
  level: number;
  capital: boolean;
  walls: boolean;
}

export type Task =
  | { kind: "idle" }
  | { kind: "explore"; target: number }
  | { kind: "settle"; target: number }
  | { kind: "attack"; target: number; foe: number; hunt?: boolean };

export interface MArmy {
  id: number;
  tile: number;
  owner: number;
  units: Units;
  task: Task;
}

export interface MRealm {
  seat: number;
  info: RealmInfo;
  callsign: string;
  kind: "agent" | "bot";
  temperament: Temperament;
  status: "alive" | "eliminated";
  age: number;
  techs: { war: number; crown: number; coin: number; lore: number };
  stock: { grain: number; timber: number; iron: number; gold: number; lore: number };
  oathsBroken: number;
  captures: number;
  battlesWon: number;
  ruins: number;
  namesUsed: number;
}

export interface MStance {
  stance: StanceKind;
  endsRound: number | null;
  since: number;
}

export interface MOffer {
  from: number;
  to: number;
  kind: "truce" | "alliance";
  rounds: number;
  expiresRound: number;
}

export interface MState {
  matchId: string;
  rng: Rng;
  sigRng: Rng;
  tick: number;
  round: number;
  roundsTotal: number;
  phase: "playing" | "finished";
  cols: number;
  rows: number;
  tiles: MTile[];
  cities: MCity[];
  armies: MArmy[];
  realms: MRealm[];
  stances: MStance[][];
  offers: MOffer[];
  events: GameEvent[];
  seq: number;
  nextArmyId: number;
  winner: number | null;
  victory: string | null;
  flags: Set<string>;
}

const CALLSIGNS = [
  "byte-kestrel", "house-warden", "claude-ember", "house-reaver", "gpt-lantern", "house-chancellor",
  "grok-tide", "house-sentinel",
];

export const at = (s: MState, i: number): ColRow => ({ col: i % s.cols, row: Math.floor(i / s.cols) });
export const idOf = (s: MState, i: number): string => tileId(i % s.cols, Math.floor(i / s.cols));
export const dist = (s: MState, a: number, b: number): number => hexDistance(at(s, a), at(s, b));

export function around(s: MState, i: number, radius: number): number[] {
  const out: number[] = [];
  for (let j = 0; j < s.tiles.length; j++) if (dist(s, i, j) <= radius) out.push(j);
  return out;
}

export function adjacent(s: MState, i: number): number[] {
  const { col, row } = at(s, i);
  return neighbours(col, row, s.cols, s.rows).map((n) => n.row * s.cols + n.col);
}

export function stance(s: MState, a: number, b: number): MStance {
  return s.stances[a][b];
}

export function setStance(s: MState, a: number, b: number, kind: StanceKind, endsRound: number | null): void {
  const v = { stance: kind, endsRound, since: s.round };
  s.stances[a][b] = v;
  s.stances[b][a] = { ...v };
}

export function realmName(s: MState, seat: number): string {
  return s.realms[seat]?.info.name ?? "Unknown";
}

export function emit(
  s: MState,
  e: { seat: number | null; kind: string; tile?: number | null; other?: number | null; text: string; why?: string | null },
): void {
  s.seq += 1;
  const signed = e.kind !== "explored";
  s.events.push({
    seq: s.seq,
    round: s.round,
    seat: e.seat,
    kind: e.kind,
    tile: e.tile == null ? null : idOf(s, e.tile),
    other: e.other ?? null,
    text: e.text,
    why: e.why ?? null,
    signature: signed ? fakeSignature(s.sigRng) : null,
  });
  if (s.events.length > 400) s.events.splice(0, s.events.length - 400);
}

export function explore(s: MState, seat: number, center: number, radius: number): void {
  for (const j of around(s, center, radius)) s.tiles[j].explored |= 1 << seat;
}

export function claimAround(s: MState, city: MCity): void {
  const radius = city.level >= 3 ? 2 : 1;
  for (const j of around(s, city.tile, radius)) {
    const t = s.tiles[j];
    if (t.owner === null) {
      t.owner = city.owner;
      t.claimedBy = city.id;
    }
  }
  explore(s, city.owner, city.tile, radius + 1);
}

export function addCity(s: MState, seat: number, tile: number, capital: boolean): MCity {
  const realm = s.realms[seat];
  const city: MCity = {
    id: s.cities.length,
    name: realm.info.cities[realm.namesUsed % realm.info.cities.length],
    tile,
    owner: seat,
    level: 1,
    capital,
    walls: capital && realm.info.id === 1,
  };
  realm.namesUsed += 1;
  s.cities.push(city);
  const t = s.tiles[tile];
  t.city = city.id;
  t.owner = seat;
  t.claimedBy = city.id;
  t.improvement = "none";
  claimAround(s, city);
  return city;
}

export function addArmy(s: MState, seat: number, tile: number, units: Units): MArmy {
  const army: MArmy = { id: s.nextArmyId++, tile, owner: seat, units, task: { kind: "idle" } };
  s.armies.push(army);
  return army;
}

export function armySize(a: MArmy): number {
  return a.units.spears + a.units.archers + a.units.riders;
}

export function canEnter(s: MState, seat: number, tile: number): boolean {
  const t = s.tiles[tile];
  if (!passable(t.terrain)) return false;
  if (t.owner === null || t.owner === seat) return true;
  const st = stance(s, seat, t.owner).stance;
  // The real rules close borders at peace too; the mock relaxes that so wars on a crowded map can reach.
  return st !== "truce";
}

function pickTemperaments(n: number): Temperament[] {
  const list: Temperament[] = ["reaver", "chancellor", "warden", "reaver", "warden", "chancellor", "warden", "warden"];
  return list.slice(0, n);
}

export function createState(matchId: string, seats: number): MState {
  const seed = hashString(matchId);
  const rng = mulberry32(seed);
  const map = generateMap(rng, 15, 11, seats);
  const realmOrder = shuffle(rng, REALMS).slice(0, seats);
  const temperaments = pickTemperaments(seats);
  const s: MState = {
    matchId, rng, sigRng: mulberry32(seed ^ 0x5eed), tick: 0, round: 1, roundsTotal: 18, phase: "playing",
    cols: map.cols, rows: map.rows,
    tiles: map.tiles.map((t) => ({ ...t, owner: null, city: null, claimedBy: null, improvement: "none", explored: 0 })),
    cities: [], armies: [], offers: [], events: [], seq: 0, nextArmyId: 1, winner: null, victory: null,
    flags: new Set(),
    realms: realmOrder.map((info, seat) => ({
      seat, info, callsign: CALLSIGNS[seat], kind: seat % 2 === 0 ? "agent" : "bot", temperament: temperaments[seat],
      status: "alive", age: 1, techs: { war: 0, crown: 0, coin: 0, lore: 0 },
      stock: { grain: 12, timber: 10, iron: 2, gold: 6, lore: 0 }, oathsBroken: 0, captures: 0, battlesWon: 0,
      ruins: 0, namesUsed: 0,
    })),
    stances: Array.from({ length: seats }, () =>
      Array.from({ length: seats }, () => ({ stance: "unmet" as StanceKind, endsRound: null, since: 0 })),
    ),
  };
  map.capitals.forEach((tile, seat) => {
    addCity(s, seat, tile, true);
    explore(s, seat, tile, 2);
    const riders = s.realms[seat].info.id === 3 ? 2 : 0;
    addArmy(s, seat, tile, { spears: 3, archers: 1, riders });
  });
  return s;
}
