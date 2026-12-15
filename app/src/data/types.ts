// World view, as served by GET /api/world/:matchId (CONTRACT.md §5) and built by `worldView` in app/wasm. Field
// names are frozen; app/scripts/check-world.mjs validates a payload against these expectations.

import type { EmblemKey } from "../strings";

export type Phase = "lobby" | "generating" | "playing" | "finished";
export type Mode = "crown" | "banners";
export type Terrain = "plains" | "forest" | "hills" | "wastes" | "mountain" | "water";
export type Improvement =
  | "none"
  | "farm"
  | "lumber_camp"
  | "mine"
  | "fort"
  | "market"
  | "academy"
  | "barracks"
  | "wonder";
export type Feature = "none" | "ruin" | "horses" | "yew" | "starmetal" | "salt" | "amber" | "runes";
export type RareNode = Exclude<Feature, "none" | "ruin">;
export type StanceKind = "unmet" | "peace" | "war" | "truce" | "alliance";
export type VictoryKind = "conquest" | "dominion" | "renown";

export type EventKind =
  | "moved"
  | "explored"
  | "battle_won"
  | "battle_lost"
  | "city_captured"
  | "pillaged"
  | "recruited"
  | "built"
  | "city_founded"
  | "city_upgraded"
  | "researched"
  | "age_advanced"
  | "treaty_offered"
  | "treaty_signed"
  | "treaty_refused"
  | "war_declared"
  | "oath_broken"
  | "alliance_renounced"
  | "tribute_sent"
  | "traded"
  | "ruin_taken"
  | "first_contact"
  | "realm_eliminated"
  | "round_advanced"
  | "match_won"
  | "abdicated"
  | "turn_ended";

export interface Tile {
  id: string;
  col: number;
  row: number;
  terrain: Terrain;
  owner: number | null;
  city: number | null;
  improvement: Improvement;
  feature: Feature;
  exploredBy: number[];
}

export interface City {
  id: number;
  name: string;
  tile: string;
  owner: number;
  level: number;
  capital: boolean;
  walls: boolean;
}

export interface Units {
  spears: number;
  archers: number;
  riders: number;
}

export interface Army {
  id: number;
  tile: string;
  owner: number;
  units: Units;
}

export interface Stock {
  grain: number;
  timber: number;
  iron: number;
  gold: number;
  lore: number;
}

export interface Techs {
  war: number;
  crown: number;
  coin: number;
  lore: number;
}

export interface Realm {
  seat: number;
  callsign: string;
  /** False in the lobby until the seat has picked a realm; `realm` and `color` are then placeholders. */
  picked: boolean;
  realm: string;
  epithet: string;
  color: string;
  emblem: EmblemKey;
  temperament: string | null;
  kind: "agent" | "bot";
  status: "alive" | "eliminated";
  team: number | null;
  age: number;
  renown: number;
  rank: number;
  cities: number;
  tiles: number;
  oathsBroken: number;
  stock: Stock;
  techs: Techs;
  /**
   * Whether this realm has ended its turn this round (also true once eliminated or finished); in play, the rows with
   * false are the realms the round waits on. Null when the world view does not say (relays before Dec 15).
   */
  turnEnded: boolean | null;
  /** A steward (house AI) now rules a seat that joined as an agent; `callsign` is still the agent's. */
  steward: boolean;
}

export interface Stance {
  a: number;
  b: number;
  stance: StanceKind;
  endsRound: number | null;
}

export interface Offer {
  from: number;
  to: number;
  kind: "truce" | "alliance";
  rounds: number | null;
  expiresRound: number | null;
}

export interface GameEvent {
  seq: number;
  round: number;
  /** Null for match-wide events (a round beginning, a match ending without a sovereign). */
  seat: number | null;
  kind: EventKind | string;
  tile: string | null;
  other: number | null;
  text: string;
  why: string | null;
  signature: string | null;
}

export interface Winner {
  seat: number;
  team?: number | null;
}

export interface WorldView {
  matchId: string;
  programId: string;
  phase: Phase;
  mode: Mode;
  round: number;
  roundsTotal: number;
  roundEndsInSeconds: number;
  map: { cols: number; rows: number };
  tiles: Tile[];
  cities: City[];
  armies: Army[];
  realms: Realm[];
  stances: Stance[];
  offers: Offer[];
  events: GameEvent[];
  winner: number | Winner | null;
  winnerTeam: number | null;
  victory: VictoryKind | string | null;
  recentSignatures: string[];
  /**
   * How long ago the relay confirmed this board from the chain; it grows while the relay serves a cached board.
   * Absent (older relays, saved fixtures) means live.
   */
  snapshotAgeMs?: number | null;
}
