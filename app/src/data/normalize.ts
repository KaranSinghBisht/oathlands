// Turns an untrusted world-view payload into a clean WorldView. Unknown values fall back to safe defaults rather
// than throwing, except when the payload is not a world view at all.

import { cleanColor, cleanInt, cleanSignature, cleanText } from "./sanitize";
import { parseTileId, tileId } from "./hex";
import { EMBLEM_KEYS, REALMS, UNPICKED_REALM, realmByName, type EmblemKey } from "../strings";
import type {
  Army,
  City,
  Feature,
  GameEvent,
  Improvement,
  Offer,
  Phase,
  Realm,
  Stance,
  StanceKind,
  Terrain,
  Tile,
  WorldView,
} from "./types";

type Obj = Record<string, unknown>;

const TERRAINS: Terrain[] = ["plains", "forest", "hills", "wastes", "mountain", "water"];
const IMPROVEMENTS: Improvement[] = [
  "none", "farm", "lumber_camp", "mine", "fort", "market", "academy", "barracks", "wonder",
];
const FEATURES: Feature[] = ["none", "ruin", "horses", "yew", "starmetal", "salt", "amber", "runes"];
const PHASES: Phase[] = ["lobby", "generating", "playing", "finished"];
const STANCES: StanceKind[] = ["unmet", "peace", "war", "truce", "alliance"];

function isObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function arr(v: unknown): Obj[] {
  return Array.isArray(v) ? v.filter(isObj) : [];
}

function oneOf<T extends string>(v: unknown, list: readonly T[], fallback: T): T {
  return typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : fallback;
}

function seatOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v < 8 ? v : null;
}

function normTile(t: Obj): Tile | null {
  const parsed = parseTileId(typeof t.id === "string" ? t.id : null);
  const col = cleanInt(t.col, parsed?.col ?? -1);
  const row = cleanInt(t.row, parsed?.row ?? -1);
  if (col < 0 || row < 0 || col > 25 || row > 40) return null;
  const explored = Array.isArray(t.exploredBy) ? t.exploredBy.map(seatOrNull).filter((s): s is number => s !== null) : [];
  return {
    id: tileId(col, row),
    col,
    row,
    terrain: oneOf(t.terrain, TERRAINS, "plains"),
    owner: seatOrNull(t.owner),
    city: typeof t.city === "number" ? cleanInt(t.city) : null,
    improvement: oneOf(t.improvement, IMPROVEMENTS, "none"),
    feature: oneOf(t.feature, FEATURES, "none"),
    exploredBy: explored,
  };
}

function normCity(c: Obj): City | null {
  const owner = seatOrNull(c.owner);
  if (owner === null || !parseTileId(c.tile as string)) return null;
  return {
    id: cleanInt(c.id),
    name: cleanText(c.name, 28) || "City",
    tile: String(c.tile).toUpperCase(),
    owner,
    level: Math.min(3, Math.max(1, cleanInt(c.level, 1))),
    capital: c.capital === true,
    walls: c.walls === true,
  };
}

function normArmy(a: Obj): Army | null {
  const owner = seatOrNull(a.owner);
  if (owner === null || !parseTileId(a.tile as string)) return null;
  const u = isObj(a.units) ? a.units : {};
  return {
    id: cleanInt(a.id),
    tile: String(a.tile).toUpperCase(),
    owner,
    units: {
      spears: Math.max(0, cleanInt(u.spears)),
      archers: Math.max(0, cleanInt(u.archers)),
      riders: Math.max(0, cleanInt(u.riders)),
    },
  };
}

function realmIdentity(r: Obj, seat: number): Pick<Realm, "picked" | "realm" | "epithet" | "color" | "emblem"> {
  const info = realmByName(cleanText(r.realm, 24));
  const emblem = oneOf<EmblemKey>(r.emblem, EMBLEM_KEYS, info?.emblem ?? REALMS[seat % REALMS.length].emblem);
  if (!info && typeof r.realm !== "string") {
    return { picked: false, realm: UNPICKED_REALM.name, epithet: UNPICKED_REALM.epithet, color: UNPICKED_REALM.color, emblem };
  }
  const fallback = info ?? REALMS[seat % REALMS.length];
  return {
    picked: true,
    realm: cleanText(r.realm, 24) || fallback.name,
    epithet: cleanText(r.epithet, 40) || fallback.epithet,
    color: cleanColor(r.color, fallback.color),
    emblem,
  };
}

function normRealm(r: Obj): Realm | null {
  const seat = seatOrNull(r.seat);
  if (seat === null) return null;
  const stock = isObj(r.stock) ? r.stock : {};
  const techs = isObj(r.techs) ? r.techs : {};
  return {
    seat,
    callsign: cleanText(r.callsign, 32) || `seat-${seat}`,
    ...realmIdentity(r, seat),
    temperament: cleanText(r.temperament, 16) || null,
    kind: r.kind === "agent" ? "agent" : "bot",
    status: r.status === "eliminated" ? "eliminated" : "alive",
    team: seatOrNull(r.team),
    age: Math.min(4, Math.max(0, cleanInt(r.age, 1))),
    renown: cleanInt(r.renown),
    rank: Math.max(1, cleanInt(r.rank, seat + 1)),
    cities: Math.max(0, cleanInt(r.cities)),
    tiles: Math.max(0, cleanInt(r.tiles)),
    oathsBroken: Math.max(0, cleanInt(r.oathsBroken)),
    stock: {
      grain: cleanInt(stock.grain), timber: cleanInt(stock.timber), iron: cleanInt(stock.iron),
      gold: cleanInt(stock.gold), lore: cleanInt(stock.lore),
    },
    techs: { war: cleanInt(techs.war), crown: cleanInt(techs.crown), coin: cleanInt(techs.coin), lore: cleanInt(techs.lore) },
    turnEnded: typeof r.turnEnded === "boolean" ? r.turnEnded : null,
    steward: r.steward === true,
  };
}

/**
 * Relays before Dec 15 rank a winning team's members 1 and 2, which reads as if one of them lost; there every member
 * ranks first and everyone else after them in their existing order. Newer views rank finished matches themselves
 * (credited winners share 1; fallen or steward-run seats follow the finishers) and carry `turnEnded` on every row,
 * which marks them: their ranks are kept as they are.
 */
function shareTeamRanks(realms: Realm[], phase: Phase, winnerTeam: number | null): Realm[] {
  if (phase !== "finished" || winnerTeam === null) return realms;
  if (realms.some((r) => r.turnEnded !== null)) return realms;
  const winners = realms.filter((r) => r.team === winnerTeam);
  if (winners.length === 0) return realms;
  const rest = realms.filter((r) => r.team !== winnerTeam).sort((a, b) => a.rank - b.rank || a.seat - b.seat);
  const rank = new Map<number, number>(winners.map((r) => [r.seat, 1]));
  rest.forEach((r, i) => rank.set(r.seat, winners.length + i + 1));
  return realms.map((r) => ({ ...r, rank: rank.get(r.seat) ?? r.rank }));
}

function normStance(s: Obj): Stance | null {
  const a = seatOrNull(s.a);
  const b = seatOrNull(s.b);
  if (a === null || b === null || a === b) return null;
  return { a, b, stance: oneOf(s.stance, STANCES, "unmet"), endsRound: typeof s.endsRound === "number" ? cleanInt(s.endsRound) : null };
}

function normOffer(o: Obj): Offer | null {
  const from = seatOrNull(o.from);
  const to = seatOrNull(o.to);
  if (from === null || to === null) return null;
  return {
    from,
    to,
    kind: o.kind === "alliance" ? "alliance" : "truce",
    rounds: typeof o.rounds === "number" ? cleanInt(o.rounds) : null,
    expiresRound: typeof o.expiresRound === "number" ? cleanInt(o.expiresRound) : null,
  };
}

function normEvent(e: Obj): GameEvent | null {
  if (typeof e.seq !== "number" || !Number.isFinite(e.seq)) return null;
  const tile = parseTileId(e.tile as string) ? String(e.tile).toUpperCase() : null;
  const why = cleanText(e.why, 160);
  return {
    seq: cleanInt(e.seq),
    round: cleanInt(e.round),
    seat: seatOrNull(e.seat),
    kind: cleanText(e.kind, 32) || "unknown",
    tile,
    other: seatOrNull(e.other),
    text: cleanText(e.text, 200),
    why: why || null,
    signature: cleanSignature(e.signature),
  };
}

function compact<T>(list: Obj[], fn: (o: Obj) => T | null): T[] {
  const out: T[] = [];
  for (const o of list) {
    const v = fn(o);
    if (v !== null) out.push(v);
  }
  return out;
}

function dedupe(events: GameEvent[]): GameEvent[] {
  return events.filter((e, i) => i === 0 || events[i - 1].seq !== e.seq);
}

export function normalizeWorld(raw: unknown): WorldView {
  if (!isObj(raw) || !isObj(raw.map)) throw new Error("The server did not return a world view.");
  const cols = Math.min(25, Math.max(1, cleanInt((raw.map as Obj).cols, 15)));
  const rows = Math.min(40, Math.max(1, cleanInt((raw.map as Obj).rows, 11)));
  const tiles = compact(arr(raw.tiles), normTile).filter((t) => t.col < cols && t.row < rows);
  const phase = oneOf(raw.phase, PHASES, "playing");
  const winnerTeam = seatOrNull(raw.winnerTeam);
  return {
    matchId: cleanText(raw.matchId, 64),
    programId: cleanText(raw.programId, 64),
    phase,
    mode: raw.mode === "banners" ? "banners" : "crown",
    round: cleanInt(raw.round),
    roundsTotal: cleanInt(raw.roundsTotal),
    roundEndsInSeconds: Math.max(0, cleanInt(raw.roundEndsInSeconds)),
    map: { cols, rows },
    tiles,
    cities: compact(arr(raw.cities), normCity),
    armies: compact(arr(raw.armies), normArmy),
    realms: shareTeamRanks(compact(arr(raw.realms), normRealm), phase, winnerTeam),
    stances: compact(arr(raw.stances), normStance),
    offers: compact(arr(raw.offers), normOffer),
    events: dedupe(compact(arr(raw.events), normEvent).sort((a, b) => a.seq - b.seq)),
    winner: normWinner(raw.winner),
    winnerTeam,
    victory: raw.victory == null ? null : cleanText(raw.victory, 16),
    snapshotAgeMs: typeof raw.snapshotAgeMs === "number" && raw.snapshotAgeMs >= 0 ? cleanInt(raw.snapshotAgeMs) : null,
    recentSignatures: Array.isArray(raw.recentSignatures)
      ? raw.recentSignatures.map(cleanSignature).filter((s): s is string => s !== null).slice(0, 8)
      : [],
  };
}

function normWinner(v: unknown): WorldView["winner"] {
  if (typeof v === "number") return seatOrNull(v);
  if (isObj(v) && seatOrNull(v.seat) !== null) return { seat: v.seat as number, team: typeof v.team === "number" ? v.team : null };
  return null;
}

export function winnerSeat(world: WorldView): number | null {
  const w = world.winner;
  if (w === null) return null;
  return typeof w === "number" ? w : w.seat;
}
