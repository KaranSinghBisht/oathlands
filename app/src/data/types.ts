// World view, as served by GET /api/world/:matchId (CONTRACT.md §5). Field names are frozen.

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
  | "abdicated";

export interface Tile {
  id: string;
  col: number;
  row: number;
  terrain: Terrain;
  owner: number | null;
  city: number | null;
  improvement: Improvement;
  feature: string;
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
  realm: string;
  epithet: string;
  color: string;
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
}

export interface GameEvent {
  seq: number;
  round: number;
  seat: number;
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
  victory: VictoryKind | string | null;
  recentSignatures: string[];
}
