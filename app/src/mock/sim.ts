// Mock orders: what a realm does with each of its Orders. Close enough to RULES.md to look right on screen.

import type { Units } from "../data/types";
import { passable } from "./mapgen";
import {
  addArmy, addCity, adjacent, armySize, canEnter, claimAround, dist, emit, explore, idOf, realmName, stance,
  type MArmy, type MState,
} from "./state";
import { whyFor } from "./why";

const AGE_MULT = [1, 1, 1.25, 1.5, 1.75];
const STRENGTH = { spears: 3, archers: 3, riders: 4 } as const;
const BEATS: Record<keyof Units, keyof Units> = { spears: "riders", archers: "spears", riders: "archers" };

export function power(units: Units, enemy: Units, age: number): number {
  const enemyTotal = Math.max(1, enemy.spears + enemy.archers + enemy.riders);
  let total = 0;
  for (const k of ["spears", "archers", "riders"] as const) {
    const counter = 1 + (0.5 * enemy[BEATS[k]]) / enemyTotal;
    total += units[k] * STRENGTH[k] * counter;
  }
  return Math.round(total * AGE_MULT[age]);
}

export function path(s: MState, army: MArmy, target: number): number[] {
  const prev = new Map<number, number>([[army.tile, -1]]);
  const queue = [army.tile];
  while (queue.length) {
    const cur = queue.shift() as number;
    if (cur === target) break;
    for (const n of adjacent(s, cur)) {
      if (prev.has(n)) continue;
      const foreignCity = s.tiles[n].city !== null && s.tiles[n].owner !== army.owner;
      if (n !== target && (foreignCity || !canEnter(s, army.owner, n))) continue;
      prev.set(n, cur);
      queue.push(n);
    }
  }
  if (!prev.has(target)) return [];
  const out: number[] = [];
  for (let c = target; c !== army.tile; c = prev.get(c) as number) out.unshift(c);
  return out;
}

function takeLosses(units: Units, count: number): void {
  const total = units.spears + units.archers + units.riders;
  if (total === 0) return;
  let left = count;
  for (const k of ["spears", "archers", "riders"] as const) {
    const cut = Math.min(units[k], Math.floor((units[k] * count) / total));
    units[k] -= cut;
    left -= cut;
  }
  const order = (["spears", "archers", "riders"] as const).slice().sort((a, b) => units[b] - units[a]);
  for (const k of order) {
    const cut = Math.min(units[k], left);
    units[k] -= cut;
    left -= cut;
  }
}

function removeEmpty(s: MState): void {
  s.armies = s.armies.filter((a) => armySize(a) > 0);
}

function retreat(s: MState, loser: MArmy, from: number): void {
  const spot = adjacent(s, loser.tile).find(
    (n) => n !== from && passable(s.tiles[n].terrain) && !s.armies.some((a) => a.tile === n) &&
      (s.tiles[n].owner === null || s.tiles[n].owner === loser.owner),
  );
  if (spot === undefined) loser.units = { spears: 0, archers: 0, riders: 0 };
  else loser.tile = spot;
}

function terrainBonus(s: MState, tile: number): number {
  const t = s.tiles[tile];
  if (t.improvement === "fort" || t.terrain === "hills") return 1.5;
  return t.terrain === "forest" ? 1.25 : 1;
}

/** Attacker moves onto an enemy army. Returns true if the attacker won. */
function fight(s: MState, att: MArmy, def: MArmy): boolean {
  const ageA = s.realms[att.owner].age;
  const ageD = s.realms[def.owner].age;
  const pa = power(att.units, def.units, ageA);
  const pd = Math.round(power(def.units, att.units, ageD) * terrainBonus(s, def.tile));
  const won = pa > pd;
  const [winner, loser, pw, pl] = won ? [att, def, pa, pd] : [def, att, pd, pa];
  const loserLoss = Math.ceil(armySize(loser) * 0.6);
  const winnerLoss = Math.ceil((armySize(winner) * 0.4 * pl) / Math.max(1, pw));
  const winnerLost = Math.min(winnerLoss, armySize(winner) - 1);
  takeLosses(loser.units, loserLoss);
  takeLosses(winner.units, winnerLost);
  const A = realmName(s, att.owner);
  const D = realmName(s, def.owner);
  const where = idOf(s, def.tile);
  if (won) {
    s.realms[att.owner].battlesWon += 1;
    emit(s, { seat: att.owner, kind: "battle_won", tile: def.tile, other: def.owner,
      text: `${A} defeated ${D} at ${where}, losing ${winnerLost} and killing ${loserLoss}.`, why: whyFor(s, att.owner, "battle_won") });
    const from = att.tile;
    retreat(s, def, from);
  } else {
    s.realms[def.owner].battlesWon += 1;
    emit(s, { seat: att.owner, kind: "battle_lost", tile: def.tile, other: def.owner,
      text: `${A} was repulsed by ${D} at ${where}, losing ${loserLoss} and killing ${winnerLost}.` });
  }
  removeEmpty(s);
  return won;
}

function capture(s: MState, army: MArmy, tile: number): void {
  const city = s.cities.find((c) => c.tile === tile);
  if (!city) return;
  const loser = city.owner;
  const weakened = s.flags.has(`starved-${loser}`) ? 0.5 : 1;
  const militia = Math.round(6 * city.level * (city.capital ? 2 : 1) * (city.walls ? 1.5 : 1) * weakened);
  const pa = power(army.units, { spears: militia / 3, archers: 0, riders: 0 }, s.realms[army.owner].age);
  if (pa <= militia) {
    const lost = Math.ceil(armySize(army) * 0.6);
    takeLosses(army.units, lost);
    emit(s, { seat: army.owner, kind: "battle_lost", tile, other: loser,
      text: `${realmName(s, army.owner)} was repulsed by ${realmName(s, loser)} at ${idOf(s, tile)}, losing ${lost} and killing 0.` });
    removeEmpty(s);
    return;
  }
  city.owner = army.owner;
  city.level = Math.max(1, city.level - 1);
  city.walls = false;
  for (const t of s.tiles) if (t.claimedBy === city.id) t.owner = army.owner;
  army.tile = tile;
  s.realms[army.owner].captures += city.capital ? 2 : 1;
  emit(s, { seat: army.owner, kind: "city_captured", tile, other: loser,
    text: `${realmName(s, army.owner)} captured ${city.name} (${idOf(s, tile)}) from ${realmName(s, loser)} (+${city.capital ? 15 : 8} Renown).`,
    why: whyFor(s, army.owner, "city_captured") });
  checkEliminated(s, loser);
}

export function checkEliminated(s: MState, seat: number): void {
  const realm = s.realms[seat];
  if (realm.status === "eliminated" || s.cities.some((c) => c.owner === seat)) return;
  realm.status = "eliminated";
  s.armies = s.armies.filter((a) => a.owner !== seat);
  for (let o = 0; o < s.realms.length; o++) {
    if (o !== seat && stance(s, seat, o).stance !== "unmet") s.stances[seat][o].stance = "peace";
  }
  emit(s, { seat, kind: "realm_eliminated", tile: null, other: null, text: `${realm.info.name} has fallen.` });
}

function pillage(s: MState, army: MArmy, tile: number): void {
  const t = s.tiles[tile];
  const victim = t.owner as number;
  const loot = army.units.spears + army.units.archers === 0 ? 6 : 3;
  t.improvement = "none";
  s.realms[army.owner].stock.gold += loot;
  emit(s, { seat: army.owner, kind: "pillaged", tile, other: victim,
    text: `${realmName(s, army.owner)} burned ${realmName(s, victim)}'s holding at ${idOf(s, tile)} for ${loot} gold.`,
    why: whyFor(s, army.owner, "pillaged") });
}

function takeRuin(s: MState, army: MArmy, tile: number): void {
  s.tiles[tile].feature = "none";
  s.realms[army.owner].ruins += 1;
  s.realms[army.owner].stock.lore += 6;
  emit(s, { seat: army.owner, kind: "ruin_taken", tile, other: null,
    text: `${realmName(s, army.owner)} took 6 lore from a ruin at ${idOf(s, tile)}.` });
}

/** One step along the army's path. Returns true if an Order was spent. */
export function stepArmy(s: MState, army: MArmy, target: number): boolean {
  const route = path(s, army, target);
  if (route.length === 0) return false;
  const next = route[0];
  const occupant = s.armies.find((a) => a.tile === next && a !== army);
  const t = s.tiles[next];
  const atWar = (o: number | null) => o !== null && o !== army.owner && stance(s, army.owner, o).stance === "war";
  if (occupant && occupant.owner !== army.owner) {
    if (!atWar(occupant.owner)) return false;
    if (fight(s, army, occupant) && s.armies.includes(army)) moveTo(s, army, next);
    return true;
  }
  if (t.city !== null && atWar(t.owner)) {
    capture(s, army, next);
    return true;
  }
  if (t.improvement !== "none" && atWar(t.owner)) pillage(s, army, next);
  moveTo(s, army, next);
  if (t.feature === "ruin") takeRuin(s, army, next);
  return true;
}

function moveTo(s: MState, army: MArmy, tile: number): void {
  army.tile = tile;
  explore(s, army.owner, tile, s.tiles[tile].terrain === "hills" ? 2 : 1);
  const merged = s.armies.find((a) => a !== army && a.tile === tile && a.owner === army.owner);
  if (merged) {
    merged.units.spears += army.units.spears;
    merged.units.archers += army.units.archers;
    merged.units.riders += army.units.riders;
    s.armies = s.armies.filter((a) => a !== army);
  }
  emit(s, { seat: army.owner, kind: "moved", tile, other: null,
    text: `${realmName(s, army.owner)} marched to ${idOf(s, tile)}.`, why: whyFor(s, army.owner, "moved") });
}

export function foundCity(s: MState, army: MArmy): boolean {
  const t = s.tiles[army.tile];
  if (!passable(t.terrain) || t.city !== null || (t.owner !== null && t.owner !== army.owner)) return false;
  if (s.cities.some((c) => dist(s, c.tile, army.tile) < 3)) return false;
  const city = addCity(s, army.owner, army.tile, false);
  emit(s, { seat: army.owner, kind: "city_founded", tile: army.tile, other: null,
    text: `${realmName(s, army.owner)} founded ${city.name} at ${idOf(s, army.tile)}.`, why: whyFor(s, army.owner, "city_founded") });
  return true;
}

const IMPROVE_FOR: Record<string, string> = { plains: "farm", forest: "lumber_camp", hills: "mine", wastes: "fort" };

export function buildSomething(s: MState, seat: number): boolean {
  const options = s.tiles
    .map((t, i) => ({ t, i }))
    .filter(({ t }) => t.owner === seat && t.city === null && t.improvement === "none" && IMPROVE_FOR[t.terrain]);
  if (options.length === 0) return false;
  const { t, i } = options[Math.floor(s.rng() * options.length)];
  t.improvement = IMPROVE_FOR[t.terrain] as MState["tiles"][number]["improvement"];
  emit(s, { seat, kind: "built", tile: i, other: null,
    text: `${realmName(s, seat)} built a ${t.improvement.replace("_", " ")} at ${idOf(s, i)}.`, why: whyFor(s, seat, "built") });
  return true;
}

const UNIT_NAMES = { spears: "Spears", archers: "Archers", riders: "Riders" } as const;

export function recruit(s: MState, seat: number, count: number): boolean {
  const cities = s.cities.filter((c) => c.owner === seat);
  if (cities.length === 0) return false;
  const city = cities.find((c) => c.capital) ?? cities[0];
  const kind = (["spears", "archers", "riders"] as const)[Math.floor(s.rng() * 3)];
  const here = s.armies.find((a) => a.tile === city.tile && a.owner === seat);
  if (here) here.units[kind] += count;
  else if (s.armies.filter((a) => a.owner === seat).length < 4) {
    addArmy(s, seat, city.tile, { spears: 0, archers: 0, riders: 0, [kind]: count });
  } else return false;
  claimAround(s, city);
  emit(s, { seat, kind: "recruited", tile: city.tile, other: null,
    text: `${realmName(s, seat)} raised ${count} ${UNIT_NAMES[kind]} at ${city.name} (${idOf(s, city.tile)}).` });
  return true;
}
