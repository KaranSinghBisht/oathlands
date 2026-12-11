// Mock realm brains: each tick a realm assigns tasks to its armies and spends two Orders.

import { passable } from "./mapgen";
import { buildSomething, foundCity, path, recruit, stepArmy } from "./sim";
import { showcaseHolds } from "./showcase";
import { armySize, dist, stance, type MArmy, type MState } from "./state";

const ORDERS_PER_TICK = 2;

function cityCap(s: MState, seat: number): number {
  const base = s.round < 6 ? 2 : s.round < 11 ? 3 : 4;
  return base + (s.realms[seat].info.id === 6 ? 1 : 0);
}

export function foes(s: MState, seat: number): number[] {
  return s.realms
    .filter(
      (r) =>
        r.seat !== seat &&
        r.status === "alive" &&
        stance(s, seat, r.seat).stance === "war",
    )
    .map((r) => r.seat);
}

function settleSite(s: MState, army: MArmy): number | null {
  const taken = new Set(
    s.armies
      .filter((a) => a.task.kind === "settle")
      .map((a) => (a.task as { target: number }).target),
  );
  let best: number | null = null;
  let bestScore = -Infinity;
  s.tiles.forEach((t, i) => {
    if (!passable(t.terrain) || t.city !== null || taken.has(i)) return;
    if (t.owner !== null && t.owner !== army.owner) return;
    if (!(t.explored & (1 << army.owner))) return;
    if (s.cities.some((c) => dist(s, c.tile, i) < 3)) return;
    const d = dist(s, army.tile, i);
    const score = (t.terrain === "plains" ? 3 : 0) - d * 1.2 + s.rng() * 1.5;
    if (d <= 6 && score > bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return best;
}

function exploreTarget(s: MState, army: MArmy): number | null {
  const options: { i: number; d: number }[] = [];
  s.tiles.forEach((t, i) => {
    if (t.explored & (1 << army.owner) || !passable(t.terrain)) return;
    options.push({ i, d: dist(s, army.tile, i) + s.rng() * 2.5 });
  });
  options.sort((a, b) => a.d - b.d);
  for (const o of options.slice(0, 6))
    if (path(s, army, o.i).length > 0) return o.i;
  return null;
}

function cityWorth(s: MState, army: MArmy, cityId: number): number {
  const city = s.cities[cityId];
  const starved = s.flags.has(`starved-${city.owner}`);
  const needed = s.realms[army.owner].temperament === "reaver" ? 8 : 11;
  if (!starved && armySize(army) < needed) return -99;
  return (city.capital ? 4 : 2.5) + (starved ? 6 : 0);
}

type WarTarget = { target: number; foe: number; hunt?: boolean };

function warTarget(
  s: MState,
  army: MArmy,
  enemies: number[],
): WarTarget | null {
  let best: WarTarget | null = null;
  let bestD = Infinity;
  s.tiles.forEach((t, i) => {
    if (t.owner === null || !enemies.includes(t.owner)) return;
    const worth =
      t.city !== null
        ? cityWorth(s, army, t.city)
        : t.improvement !== "none"
          ? 1.5
          : -99;
    if (worth < 0) return;
    const d = dist(s, army.tile, i) - worth;
    if (d < bestD) {
      bestD = d;
      best = { target: i, foe: t.owner };
    }
  });
  for (const foe of s.armies) {
    if (!enemies.includes(foe.owner) || armySize(foe) > armySize(army))
      continue;
    const d = dist(s, army.tile, foe.tile) - 2.5;
    if (d < bestD && s.tiles[foe.tile].city === null) {
      bestD = d;
      best = { target: foe.tile, foe: foe.owner, hunt: true };
    }
  }
  return best;
}

function assignTask(s: MState, army: MArmy, settlerTaken: boolean): void {
  const enemies = foes(s, army.owner);
  const realm = s.realms[army.owner];
  const huntingWeak = enemies.some((e) => s.flags.has(`starved-${e}`));
  const aggressive =
    realm.temperament === "reaver" || armySize(army) >= 6 || huntingWeak;
  if (enemies.length && aggressive) {
    const w = warTarget(s, army, enemies);
    if (w) {
      army.task = { kind: "attack", ...w };
      return;
    }
  }
  const cities = s.cities.filter((c) => c.owner === army.owner).length;
  if (!settlerTaken && s.round >= 2 && cities < cityCap(s, army.owner)) {
    const site = settleSite(s, army);
    if (site !== null) {
      army.task = { kind: "settle", target: site };
      return;
    }
  }
  const e = exploreTarget(s, army);
  army.task = e === null ? { kind: "idle" } : { kind: "explore", target: e };
}

function taskDone(s: MState, army: MArmy): boolean {
  const t = army.task;
  if (t.kind === "idle") return true;
  if (t.kind === "explore")
    return (s.tiles[t.target].explored & (1 << army.owner)) !== 0;
  if (t.kind === "attack" && t.hunt) {
    return !s.armies.some((a) => a.tile === t.target && a.owner === t.foe);
  }
  if (t.kind === "attack") {
    const tile = s.tiles[t.target];
    return (
      tile.owner !== t.foe ||
      stance(s, army.owner, t.foe).stance !== "war" ||
      (tile.city === null && tile.improvement === "none")
    );
  }
  return (
    s.tiles[t.target].city !== null ||
    (s.tiles[t.target].owner ?? army.owner) !== army.owner
  );
}

function actWithArmy(s: MState, army: MArmy): boolean {
  if (army.task.kind === "settle" && army.tile === army.task.target) {
    const ok = foundCity(s, army);
    army.task = { kind: "idle" };
    return ok;
  }
  if (army.task.kind === "idle") return false;
  const moved = stepArmy(s, army, army.task.target);
  if (!moved) army.task = { kind: "idle" };
  return moved;
}

export function realmTurn(s: MState, seat: number): void {
  if (s.realms[seat].status !== "alive" || showcaseHolds(s, seat)) return;
  let orders = ORDERS_PER_TICK;
  const mine = () => s.armies.filter((a) => a.owner === seat);
  let settlerTaken = mine().some(
    (a) => a.task.kind === "settle" && !taskDone(s, a),
  );
  for (const army of mine()) {
    if (taskDone(s, army)) assignTask(s, army, settlerTaken);
    if (army.task.kind === "settle") settlerTaken = true;
  }
  const order = mine().sort(
    (a, b) =>
      (b.task.kind === "attack" ? 1 : 0) - (a.task.kind === "attack" ? 1 : 0),
  );
  for (const army of order) {
    if (orders === 0) break;
    if (!s.armies.includes(army)) continue;
    if (actWithArmy(s, army)) orders -= 1;
  }
  const atWar = foes(s, seat).length > 0;
  const starved = s.flags.has(`starved-${seat}`);
  if (orders > 0 && s.round >= 2 && !starved && (atWar || s.rng() < 0.3)) {
    if (recruit(s, seat, atWar ? 3 : 2)) orders -= 1;
  }
  if (orders > 0 && s.round >= 2 && s.rng() < 0.45) buildSomething(s, seat);
}
