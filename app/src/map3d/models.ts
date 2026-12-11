// Which Hexagon Kit model draws which tile (docs/ART.md §3). Pure functions; no three.js here.

import { tileHash } from "../data/hex";
import type { City, Tile } from "../data/types";
import type { ModelName } from "./assets";

export type Paint = "base" | "neutral" | "realm" | "realmWater" | "gold";

const WONDER_MODELS = [
  "building-watermill",
  "unit-mansion",
  "unit-tower",
  "building-smelter",
] as const;
const CITY_SCALE = [1, 0.94, 1.02, 1.08];

export interface ModelPart {
  model: ModelName;
  paint: Paint;
  scale: number;
  /** Rotation in sixths of a turn; terrain gets variety, buildings keep their front. */
  turn: number;
  lift: number;
}

function byHash<T>(tile: Tile, list: readonly T[], salt = 0): T {
  return list[tileHash(tile.col, tile.row, salt) % list.length];
}

function terrainModel(tile: Tile): ModelName {
  switch (tile.terrain) {
    case "plains":
      return "grass";
    case "forest":
      return "grass-forest";
    case "hills":
      return tile.owner !== null ? "grass-hill" : "stone-hill";
    case "wastes":
      return byHash(tile, [
        "sand",
        "sand-rocks",
        "sand-desert",
        "sand",
      ] as const);
    case "mountain":
      return byHash(tile, [
        "stone-mountain",
        "stone-mountain",
        "stone-mountain",
        "stone-rocks",
      ] as const);
    case "water":
      return byHash(tile, [
        "water",
        "water",
        "water",
        "water",
        "water-rocks",
        "water-island",
      ] as const);
  }
}

function besideWater(
  tile: Tile,
  tilesById: Map<string, Tile>,
  cols: number,
  rows: number,
): boolean {
  const ids = neighbourIds(tile, cols, rows);
  return ids.some((id) => tilesById.get(id)?.terrain === "water");
}

function neighbourIds(tile: Tile, cols: number, rows: number): string[] {
  const odd = tile.row % 2 === 1;
  const dirs = odd
    ? [
        [1, 0],
        [1, -1],
        [0, -1],
        [-1, 0],
        [0, 1],
        [1, 1],
      ]
    : [
        [1, 0],
        [0, -1],
        [-1, -1],
        [-1, 0],
        [-1, 1],
        [0, 1],
      ];
  return dirs
    .map(([dc, dr]) => [tile.col + dc, tile.row + dr])
    .filter(([c, r]) => c >= 0 && r >= 0 && c < cols && r < rows)
    .map(([c, r]) => `${String.fromCharCode(65 + c)}${r + 1}`);
}

function cityModel(
  tile: Tile,
  city: City,
  seaside: boolean,
  realmName: string,
): ModelName {
  if (city.level >= 3) return "building-castle";
  if (city.level === 2) return "building-village";
  if (seaside && realmName === SEAFARERS) return "building-port";
  return byHash(tile, ["building-house", "building-cabin"] as const, 3);
}

/** The realm whose coastal cities get a port and a dock (docs/ART.md §3). */
const SEAFARERS = "Saltreach";

/**
 * One dock per Saltreach city that touches water, on its first water neighbour. Maps the dock tile's ID to the
 * city's owner.
 */
export function dockTiles(
  cities: City[],
  tilesById: Map<string, Tile>,
  cols: number,
  rows: number,
  realmNameOf: (seat: number) => string,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const city of cities) {
    if (realmNameOf(city.owner) !== SEAFARERS) continue;
    const tile = tilesById.get(city.tile);
    if (!tile) continue;
    const water = neighbourIds(tile, cols, rows).find(
      (id) => tilesById.get(id)?.terrain === "water",
    );
    if (water && !out.has(water)) out.set(water, city.owner);
  }
  return out;
}

function improvementModel(tile: Tile): ModelName | null {
  switch (tile.improvement) {
    case "farm":
      return byHash(
        tile,
        ["building-farm", "building-sheep", "building-mill"] as const,
        5,
      );
    case "lumber_camp":
      return "dirt-lumber";
    case "mine":
      return "building-mine";
    case "fort":
      return "building-tower";
    case "market":
      return "building-market";
    case "academy":
      return "building-wizard-tower";
    case "barracks":
      return "building-archery";
    default:
      return null;
  }
}

export interface PartContext {
  tilesById: Map<string, Tile>;
  cols: number;
  rows: number;
  realmNameOf: (seat: number) => string;
  docks: Map<string, number>;
}

function ownedPaint(tile: Tile): Paint {
  if (tile.owner === null) return tile.terrain === "water" ? "base" : "neutral";
  return tile.terrain === "water" ? "realmWater" : "realm";
}

/** The models to draw for one visible tile, in order (base first). */
export function partsForTile(
  tile: Tile,
  city: City | undefined,
  ctx: PartContext,
): ModelPart[] {
  const terrainTurn =
    tile.terrain === "water" || tile.terrain === "plains"
      ? 0
      : tileHash(tile.col, tile.row, 9) % 6;
  if (city) {
    const seaside = besideWater(tile, ctx.tilesById, ctx.cols, ctx.rows);
    const scale = CITY_SCALE[city.level] ?? 1;
    const parts: ModelPart[] = [
      {
        model: cityModel(tile, city, seaside, ctx.realmNameOf(city.owner)),
        paint: "realm",
        scale,
        turn: 0,
        lift: 0,
      },
    ];
    if (city.walls)
      parts.push({
        model: "building-walls",
        paint: "realm",
        scale: 1,
        turn: 0,
        lift: 0,
      });
    return parts;
  }
  if (ctx.docks.has(tile.id) && tile.terrain === "water") {
    return [
      { model: "building-dock", paint: "realm", scale: 1, turn: 0, lift: 0 },
    ];
  }
  if (tile.improvement === "wonder") {
    return [
      { model: "grass", paint: ownedPaint(tile), scale: 1, turn: 0, lift: 0 },
      {
        model: byHash(tile, WONDER_MODELS, 7),
        paint: "gold",
        scale: 1.3,
        turn: 0,
        lift: 0.02,
      },
    ];
  }
  if (tile.improvement === "market") {
    return [
      {
        model: "building-market",
        paint: "gold",
        scale: 1.35,
        turn: 0,
        lift: 0,
      },
    ];
  }
  const building = improvementModel(tile);
  if (building)
    return [
      {
        model: building,
        paint: tile.owner !== null ? "realm" : "base",
        scale: 1,
        turn: 0,
        lift: 0,
      },
    ];
  const base: ModelPart = {
    model: terrainModel(tile),
    paint: ownedPaint(tile),
    scale: 1,
    turn: terrainTurn,
    lift: 0,
  };
  if (tile.feature === "ruin") return [{ ...base, model: "stone-rocks" }];
  return [base];
}

/** Height of the flat hex top every kit tile shares (hills and mountains rise above it). */
export function baseHeight(tile: Tile): number {
  return tile.terrain === "water" ? 0.1 : 0.2;
}

/** Top surface height of a tile, where banners and labels stand. */
export function surfaceHeight(tile: Tile | undefined): number {
  if (!tile) return 0.2;
  if (tile.terrain === "water") return 0.12;
  if (tile.terrain === "mountain") return 0.55;
  if (tile.terrain === "hills") return 0.36;
  return 0.2;
}
