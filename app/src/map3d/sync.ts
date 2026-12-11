// Applies a world view to the scene's layers. Tiles, parchment, borders and badges are rebuilt only when what they
// draw changed (ownership, cities, improvements, features, sight or wars); armies, standards and labels every time.

import { parseTileId } from "../data/hex";
import type { Army, City, Tile, WorldView } from "../data/types";
import { syncCityLabels, syncMarketLabels } from "./mapLabels";
import { dockTiles, surfaceHeight } from "./models";
import type { MapViewOptions, SceneParts } from "./scene";

function warPairs(world: WorldView): Set<string> {
  const out = new Set<string>();
  for (const s of world.stances)
    if (s.stance === "war")
      out.add(`${Math.min(s.a, s.b)}:${Math.max(s.a, s.b)}`);
  return out;
}

function signature(
  world: WorldView,
  seen: (t: Tile) => boolean,
  wars: Set<string>,
): string {
  const tiles = world.tiles.map(
    (t) =>
      `${t.owner ?? "-"}${t.improvement[0]}${t.improvement[1] ?? ""}${t.feature[0]}${seen(t) ? 1 : 0}`,
  );
  const cities = world.cities.map(
    (c) =>
      `${c.id}:${c.tile}:${c.owner}:${c.level}:${c.walls ? 1 : 0}:${c.capital ? 1 : 0}`,
  );
  return `${world.map.cols}x${world.map.rows}|${tiles.join("")}|${cities.join(",")}|${[...wars].join(",")}`;
}

function bindLookups(p: SceneParts, world: WorldView): Map<string, Tile> {
  const colors = new Map(world.realms.map((r) => [r.seat, r.color]));
  p.colorOf = (seat) =>
    seat === null ? "#d8c9a6" : (colors.get(seat) ?? "#8a8a8a");
  const tilesById = new Map(world.tiles.map((t) => [t.id, t]));
  p.tilePos = (id, lift = 0) => {
    const cr = parseTileId(id);
    return cr
      ? p.layout.at(
          cr.col,
          cr.row,
          surfaceHeight(tilesById.get(id ?? "")) + lift,
        )
      : null;
  };
  return tilesById;
}

function rebuildGround(
  p: SceneParts,
  world: WorldView,
  tilesById: Map<string, Tile>,
  seen: (t: Tile) => boolean,
  opts: SyncOptions,
  wars: Set<string>,
): void {
  const realmNameOf = (s: number) =>
    world.realms.find((r) => r.seat === s)?.realm ?? "";
  const citiesByTile = new Map<string, City>(
    world.cities.map((c) => [c.tile, c]),
  );
  const docks = dockTiles(
    world.cities,
    tilesById,
    world.map.cols,
    world.map.rows,
    realmNameOf,
  );
  const ctx = {
    tilesById,
    cols: world.map.cols,
    rows: world.map.rows,
    realmNameOf,
    docks,
  };
  p.tiles.update(
    world.tiles,
    citiesByTile,
    seen,
    p.colorOf,
    ctx,
    opts.now,
    opts.animate,
  );
  p.parchment.update(world.tiles, (t) => !seen(t));
  const atWar = (a: number, b: number) =>
    wars.has(`${Math.min(a, b)}:${Math.max(a, b)}`);
  p.borders.update(world.tiles, seen, p.colorOf, atWar);
  p.features.update(world.tiles, seen);
}

export interface SyncOptions {
  now: number;
  /** Rise and pop animations for changed tiles. */
  animate: boolean;
  /** Rebuild the ground even if nothing it draws changed (after a view switch). */
  force: boolean;
}

/** Returns true when the ground was rebuilt, so the caller can refresh the shadow map. */
export function applyWorld(
  p: SceneParts,
  world: WorldView,
  view: MapViewOptions,
  opts: SyncOptions,
): boolean {
  p.world = world;
  const tilesById = bindLookups(p, world);
  const seen = (t: Tile) =>
    view.seat === null
      ? t.exploredBy.length > 0
      : t.exploredBy.includes(view.seat);
  const wars = warPairs(world);
  const key = signature(world, seen, wars);
  const changed = opts.force || key !== p.groundKey;
  if (changed) {
    p.groundKey = key;
    rebuildGround(p, world, tilesById, seen, opts, wars);
  }
  const armyVisible = (a: Army) =>
    view.seat === null ||
    a.owner === view.seat ||
    !!tilesById.get(a.tile)?.exploredBy.includes(view.seat);
  p.armies.update(world.armies, tilesById, armyVisible, p.colorOf, opts.now);
  const cityVisible = (c: City) => {
    const t = tilesById.get(c.tile);
    return (!!t && seen(t)) || c.owner === view.seat;
  };
  p.capitals.update(world.cities, tilesById, cityVisible, p.colorOf);
  syncCityLabels(p, world, cityVisible, view.highlight, opts.now);
  syncMarketLabels(p, world, seen, opts.now);
  return changed;
}
