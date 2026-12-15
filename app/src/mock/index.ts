// Mock match source. `?fixture=1` and any `/watch/demo-*` match ID use it. Each tick is one 2-second poll; three
// ticks make a round.

import { tileId } from "../data/hex";
import type { StanceKind, WorldView } from "../data/types";
import { advanceRound, renownOf, tickDiplomacy } from "./beats";
import { createState, idOf, type MState } from "./state";
import { scriptShowcase } from "./showcase";
import { realmTurn } from "./turns";

export const TICKS_PER_ROUND = 3;
export const TICK_SECONDS = 2;
const MOCK_PROGRAM_ID = "Rea1msMockProgram111111111111111111111111111";

export function isMockMatch(matchId: string, fixture: boolean): boolean {
  return fixture || /^demo(-|$)/i.test(matchId);
}

function seatsFor(matchId: string): number {
  const m = /^demo-(\d)/i.exec(matchId);
  const n = m ? Number(m[1]) : 6;
  return Math.min(8, Math.max(4, n));
}

const isOver = (s: MState): boolean => s.phase === "finished";

function tick(s: MState): void {
  if (isOver(s)) return;
  s.tick += 1;
  if (s.tick % TICKS_PER_ROUND === 0) {
    advanceRound(s);
    if (isOver(s)) return;
  }
  const n = s.realms.length;
  for (let k = 0; k < n; k++) realmTurn(s, (k + s.tick) % n);
  tickDiplomacy(s);
  scriptShowcase(s);
}

function stancesOf(s: MState): WorldView["stances"] {
  const out: WorldView["stances"] = [];
  for (let a = 0; a < s.realms.length; a++) {
    for (let b = a + 1; b < s.realms.length; b++) {
      const st = s.stances[a][b];
      if (st.stance === "unmet") continue;
      out.push({
        a,
        b,
        stance: st.stance as StanceKind,
        endsRound: st.endsRound,
      });
    }
  }
  return out;
}

function realmsOf(s: MState): WorldView["realms"] {
  const scored = s.realms.map((r) => ({ r, renown: renownOf(s, r.seat) }));
  const ranked = scored.slice().sort((x, y) => {
    const alive =
      (x.r.status === "alive" ? 0 : 1) - (y.r.status === "alive" ? 0 : 1);
    return alive || y.renown - x.renown || x.r.seat - y.r.seat;
  });
  return scored.map(({ r, renown }) => ({
    seat: r.seat,
    callsign: r.callsign,
    picked: true,
    realm: r.info.name,
    epithet: r.info.epithet,
    color: r.info.color,
    emblem: r.info.emblem,
    temperament: r.temperament,
    kind: r.kind,
    status: r.status,
    team: null,
    age: r.age,
    renown,
    rank: ranked.findIndex((x) => x.r === r) + 1,
    cities: s.cities.filter((c) => c.owner === r.seat).length,
    tiles: s.tiles.filter((t) => t.owner === r.seat).length,
    oathsBroken: r.oathsBroken,
    stock: { ...r.stock },
    techs: { ...r.techs },
    turnEnded: null,
    steward: false,
  }));
}

/** `eventWindow` is how many recent events the view carries; the engine's chronicle ring holds 128. */
export function toWorldView(s: MState, eventWindow = 128): WorldView {
  const events = s.events.slice(-eventWindow);
  return {
    matchId: s.matchId,
    programId: MOCK_PROGRAM_ID,
    phase: s.phase,
    mode: "crown",
    round: s.round,
    roundsTotal: s.roundsTotal,
    roundEndsInSeconds:
      s.phase === "finished"
        ? 0
        : (TICKS_PER_ROUND - (s.tick % TICKS_PER_ROUND)) * TICK_SECONDS,
    map: { cols: s.cols, rows: s.rows },
    tiles: s.tiles.map((t) => ({
      id: tileId(t.col, t.row),
      col: t.col,
      row: t.row,
      terrain: t.terrain,
      owner: t.owner,
      city: t.city,
      improvement: t.improvement,
      feature: t.feature,
      exploredBy: s.realms
        .map((r) => r.seat)
        .filter((seat) => (t.explored & (1 << seat)) !== 0),
    })),
    cities: s.cities.map((c) => ({
      id: c.id,
      name: c.name,
      tile: idOf(s, c.tile),
      owner: c.owner,
      level: c.level,
      capital: c.capital,
      walls: c.walls,
    })),
    armies: s.armies.map((a) => ({
      id: a.id,
      tile: idOf(s, a.tile),
      owner: a.owner,
      units: { ...a.units },
    })),
    realms: realmsOf(s),
    stances: stancesOf(s),
    offers: s.offers.map((o) => ({ ...o })),
    events: events.map((e) => ({ ...e })),
    winner: s.winner,
    winnerTeam: null,
    victory: s.victory,
    recentSignatures: events
      .filter((e) => e.signature)
      .slice(-5)
      .reverse()
      .map((e) => e.signature as string),
  };
}

export class MockMatch {
  private state: MState;

  constructor(matchId: string, startTick = 0) {
    this.state = createState(matchId, seatsFor(matchId));
    for (let i = 0; i < startTick; i++) tick(this.state);
  }

  /** Advances one tick and returns the new world view. */
  next(): WorldView {
    tick(this.state);
    return toWorldView(this.state);
  }

  current(eventWindow?: number): WorldView {
    return toWorldView(this.state, eventWindow);
  }

  get finished(): boolean {
    return this.state.phase === "finished";
  }
}
