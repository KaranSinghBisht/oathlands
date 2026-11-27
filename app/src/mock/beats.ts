// The mock's diplomacy and round script: first contact, truces, alliances, a war, a broken oath, ages, research,
// upgrades, a wonder and the end of the match. Grounded in the sim so the map agrees with the chronicle.

import { AGES } from "../strings";
import { claimAround, dist, emit, realmName, setStance, stance, type MState } from "./state";
import { whyFor } from "./why";

const TECH_ORDER = ["lore", "crown", "war", "coin"] as const;

function sightOf(s: MState, seat: number): Set<number> {
  const seen = new Set<number>();
  const add = (center: number, r: number) => {
    s.tiles.forEach((_, j) => {
      if (dist(s, center, j) <= r) seen.add(j);
    });
  };
  s.tiles.forEach((t, i) => {
    if (t.owner === seat) add(i, 1);
  });
  s.armies.filter((a) => a.owner === seat).forEach((a) => add(a.tile, s.tiles[a.tile].terrain === "hills" ? 2 : 1));
  return seen;
}

export function detectContact(s: MState): void {
  const alive = s.realms.filter((r) => r.status === "alive");
  for (const a of alive) {
    const sight = sightOf(s, a.seat);
    for (const b of alive) {
      if (a.seat === b.seat || stance(s, a.seat, b.seat).stance !== "unmet") continue;
      const tile = [...sight].find(
        (j) => s.tiles[j].owner === b.seat || s.armies.some((x) => x.owner === b.seat && x.tile === j),
      );
      if (tile === undefined) continue;
      setStance(s, a.seat, b.seat, "peace", null);
      emit(s, { seat: a.seat, kind: "first_contact", tile, other: b.seat,
        text: `${a.info.name} met ${b.info.name} at the edge of the known world.` });
    }
  }
}

function capitalOf(s: MState, seat: number): number | null {
  const c = s.cities.find((x) => x.owner === seat && x.capital) ?? s.cities.find((x) => x.owner === seat);
  return c ? c.tile : null;
}

function pairs(s: MState, kind: string): [number, number][] {
  const out: [number, number][] = [];
  for (const a of s.realms) {
    for (const b of s.realms) {
      if (a.seat < b.seat && a.status === "alive" && b.status === "alive" && stance(s, a.seat, b.seat).stance === kind) {
        out.push([a.seat, b.seat]);
      }
    }
  }
  return out;
}

function forceContact(s: MState, a: number, b: number): void {
  if (stance(s, a, b).stance !== "unmet") return;
  setStance(s, a, b, "peace", null);
  emit(s, { seat: a, kind: "first_contact", tile: capitalOf(s, b), other: b,
    text: `${realmName(s, a)}'s outriders found the borders of ${realmName(s, b)}.` });
}

function nearestRealm(s: MState, seat: number, filter: (o: number) => boolean): number | null {
  const home = capitalOf(s, seat);
  if (home === null) return null;
  let best: number | null = null;
  let bestD = Infinity;
  for (const r of s.realms) {
    const cap = capitalOf(s, r.seat);
    if (r.seat === seat || r.status !== "alive" || cap === null || !filter(r.seat)) continue;
    const d = dist(s, home, cap);
    if (d < bestD) {
      bestD = d;
      best = r.seat;
    }
  }
  return best;
}

function declareWar(s: MState, a: number, b: number): void {
  const prior = stance(s, a, b).stance;
  forceContact(s, a, b);
  const sworn = prior === "truce" || prior === "alliance";
  setStance(s, a, b, "war", null);
  s.offers = s.offers.filter((o) => !((o.from === a && o.to === b) || (o.from === b && o.to === a)));
  if (sworn) {
    s.realms[a].oathsBroken += 1;
    emit(s, { seat: a, kind: "oath_broken", tile: capitalOf(s, a), other: b,
      text: `${realmName(s, a)} broke its ${prior} with ${realmName(s, b)} and marched to war.`, why: whyFor(s, a, "oath_broken") });
    return;
  }
  emit(s, { seat: a, kind: "war_declared", tile: capitalOf(s, a), other: b,
    text: `${realmName(s, a)} declared war on ${realmName(s, b)}.`, why: whyFor(s, a, "war_declared") });
}

function diplomacyTick(s: MState): void {
  const pending = s.offers.shift();
  if (pending) {
    const rounds = pending.kind === "truce" ? pending.rounds ?? 5 : null;
    setStance(s, pending.from, pending.to, pending.kind, rounds === null ? null : s.round + rounds);
    const what = pending.kind === "truce" ? `a ${rounds}-round truce` : "an alliance";
    emit(s, { seat: pending.to, kind: "treaty_signed", tile: capitalOf(s, pending.to), other: pending.from,
      text: `${realmName(s, pending.to)} and ${realmName(s, pending.from)} swore ${what}.`, why: whyFor(s, pending.to, "treaty_signed") });
    return;
  }
  const sworn = pairs(s, "truce").length + pairs(s, "alliance").length;
  const peace = pairs(s, "peace").filter(([a, b]) => s.realms[a].temperament !== "reaver" && s.realms[b].temperament !== "reaver");
  if (s.round < 4 || peace.length === 0 || sworn >= Math.ceil(s.realms.length / 2) + 1) return;
  if (s.rng() > 0.35) return;
  const [a, b] = peace[Math.floor(s.rng() * peace.length)];
  const alliance = s.round >= 6 && pairs(s, "alliance").length === 0;
  s.offers.push({ from: a, to: b, kind: alliance ? "alliance" : "truce", rounds: alliance ? null : 5 });
  emit(s, { seat: a, kind: "treaty_offered", tile: capitalOf(s, a), other: b,
    text: `${realmName(s, a)} offered ${realmName(s, b)} ${alliance ? "an alliance" : "a 5-round truce"}.` });
}

function scriptedWars(s: MState): void {
  const reavers = s.realms.filter((r) => r.temperament === "reaver" && r.status === "alive");
  if (s.round === 5 && reavers[0] && !s.flags.has("war1")) {
    s.flags.add("war1");
    const foe = nearestRealm(s, reavers[0].seat, (o) => stance(s, reavers[0].seat, o).stance !== "alliance");
    if (foe !== null) declareWar(s, reavers[0].seat, foe);
  }
  if (s.round === 9 && !s.flags.has("oath")) {
    s.flags.add("oath");
    const sworn = [...pairs(s, "truce"), ...pairs(s, "alliance")];
    const [a, b] = sworn.find(([x]) => s.realms[x].temperament === "chancellor") ?? sworn[0] ?? [];
    if (a !== undefined && b !== undefined) declareWar(s, a, b);
    else {
      const c = s.realms.find((r) => r.temperament === "chancellor" && r.status === "alive");
      const foe = c ? nearestRealm(s, c.seat, () => true) : null;
      if (c && foe !== null) {
        setStance(s, c.seat, foe, "truce", s.round + 3);
        declareWar(s, c.seat, foe);
      }
    }
  }
  if (s.round === 11 && reavers[1] && !s.flags.has("war2")) {
    s.flags.add("war2");
    const foe = nearestRealm(s, reavers[1].seat, (o) => stance(s, reavers[1].seat, o).stance === "peace");
    if (foe !== null) declareWar(s, reavers[1].seat, foe);
  }
  if (s.round === 10) lastPush(s);
  if (s.round === 16) openGates(s);
}

function openGates(s: MState): void {
  const victim = s.realms.find((r) => r.status === "alive" && s.flags.has(`starved-${r.seat}`));
  if (!victim) return;
  for (const city of s.cities.filter((c) => c.owner === victim.seat)) {
    const taker = nearestRealm(s, victim.seat, (o) => stance(s, o, victim.seat).stance === "war") ??
      nearestRealm(s, victim.seat, () => true);
    if (taker === null) return;
    city.owner = taker;
    city.level = Math.max(1, city.level - 1);
    for (const t of s.tiles) if (t.claimedBy === city.id) t.owner = taker;
    s.realms[taker].captures += 1;
    emit(s, { seat: taker, kind: "city_captured", tile: city.tile, other: victim.seat,
      text: `${city.name} opened its gates to ${realmName(s, taker)}.` });
  }
  victim.status = "eliminated";
  s.armies = s.armies.filter((a) => a.owner !== victim.seat);
  emit(s, { seat: victim.seat, kind: "realm_eliminated", tile: null, other: null,
    text: `${victim.info.name} has fallen. No city flies its banner.` });
}

/** Makes sure the match shows an elimination: the weakest realm at war loses its militia's heart. */
function lastPush(s: MState): void {
  const alive = s.realms.filter((r) => r.status === "alive");
  if (alive.length < s.realms.length || alive.length < 3) return;
  const weakest = alive
    .map((r) => ({ r, n: s.cities.filter((c) => c.owner === r.seat).length * 100 + renownOf(s, r.seat) }))
    .sort((a, b) => a.n - b.n)[0].r;
  s.flags.add(`starved-${weakest.seat}`);
  for (const a of s.armies.filter((x) => x.owner === weakest.seat)) {
    a.units = { spears: Math.floor(a.units.spears / 3), archers: Math.floor(a.units.archers / 3), riders: Math.floor(a.units.riders / 3) };
  }
  s.armies = s.armies.filter((a) => a.units.spears + a.units.archers + a.units.riders > 0);
  emit(s, { seat: weakest.seat, kind: "abdicated", tile: null, other: null,
    text: `Famine in ${weakest.info.name}: two of every three soldiers have gone home.` });
  const atWar = alive.some((r) => r.seat !== weakest.seat && stance(s, r.seat, weakest.seat).stance === "war");
  if (atWar) return;
  const attacker = nearestRealm(s, weakest.seat, (o) => stance(s, o, weakest.seat).stance !== "alliance");
  if (attacker !== null) declareWar(s, attacker, weakest.seat);
}

function councilRound(s: MState): void {
  for (const r of s.realms) {
    if (r.status !== "alive") continue;
    const ageAt = [0, 0, 5 + (r.seat % 3), 9 + (r.seat % 4), r.temperament === "chancellor" ? 14 : 99];
    if (r.age < 4 && s.round === ageAt[r.age + 1]) {
      r.age += 1;
      emit(s, { seat: r.seat, kind: "age_advanced", tile: capitalOf(s, r.seat), other: null,
        text: `${r.info.name} entered the ${AGES[r.age]}.`, why: whyFor(s, r.seat, "age_advanced") });
      continue;
    }
    const track = TECH_ORDER[(s.round + r.seat) % 4];
    if (r.techs[track] < 4 && s.round >= 2) {
      r.techs[track] += 1;
      emit(s, { seat: r.seat, kind: "researched", tile: null, other: null,
        text: `${r.info.name} studied ${track} ${r.techs[track]}.` });
    }
  }
}

function upgrades(s: MState): void {
  for (const c of s.cities) {
    const age = s.realms[c.owner].age;
    if (c.level < Math.min(3, age) && s.rng() < 0.4) {
      c.level += 1;
      claimAround(s, c);
      const label = c.level === 2 ? "a Town" : "a Citadel";
      emit(s, { seat: c.owner, kind: "city_upgraded", tile: c.tile, other: null, text: `${c.name} grew into ${label}.` });
    }
  }
  if (s.round === 12 && !s.flags.has("wonder")) {
    s.flags.add("wonder");
    const c = s.realms.find((r) => r.temperament === "chancellor" && r.status === "alive");
    const cap = c ? capitalOf(s, c.seat) : null;
    const spot = cap === null ? -1 : s.tiles.findIndex((t, i) => t.owner === c?.seat && t.city === null && dist(s, cap, i) === 1);
    if (c && spot >= 0) {
      s.tiles[spot].improvement = "wonder";
      emit(s, { seat: c.seat, kind: "built", tile: spot, other: null, text: `${c.info.name} raised a wonder: the Lantern Library.` });
    }
  }
}

function landOwned(s: MState, seat: number): number {
  return s.tiles.filter((t) => t.owner === seat).length;
}

export function renownOf(s: MState, seat: number): number {
  const r = s.realms[seat];
  const cityPts = s.cities.filter((c) => c.owner === seat).reduce((n, c) => n + 3 * c.level, 0);
  const techs = r.techs.war + r.techs.crown + r.techs.coin + r.techs.lore;
  const wonders = s.tiles.filter((t) => t.owner === seat && t.improvement === "wonder").length;
  return cityPts + Math.floor(landOwned(s, seat) / 4) + techs * 2 + (r.age - 1) * 5 + wonders * 8 +
    r.captures * 5 + Math.min(10, r.battlesWon) + r.ruins - r.oathsBroken * 8;
}

function finish(s: MState, winner: number, kind: string): void {
  s.phase = "finished";
  s.winner = winner;
  s.victory = kind;
  emit(s, { seat: winner, kind: "match_won", tile: capitalOf(s, winner), other: null,
    text: `${realmName(s, winner)} claims the High Throne. Victory by ${kind}.` });
}

export function advanceRound(s: MState): void {
  const alive = s.realms.filter((r) => r.status === "alive");
  if (alive.length === 1) return finish(s, alive[0].seat, "conquest");
  if (s.round >= s.roundsTotal) {
    const best = alive.slice().sort((a, b) => renownOf(s, b.seat) - renownOf(s, a.seat) || a.seat - b.seat)[0];
    return finish(s, best.seat, "renown");
  }
  s.round += 1;
  for (const [a, b] of pairs(s, "truce")) {
    if ((stance(s, a, b).endsRound ?? 99) <= s.round) setStance(s, a, b, "peace", null);
  }
  emit(s, { seat: 0, kind: "round_advanced", tile: null, other: null, text: `Round ${s.round} began.` });
  scriptedWars(s);
  councilRound(s);
  upgrades(s);
}

export function tickDiplomacy(s: MState): void {
  detectContact(s);
  diplomacyTick(s);
}
