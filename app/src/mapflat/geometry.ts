// Flat-hex SVG geometry for the 2D map and minimap: pointy-top hexes, odd rows shifted right.

import { edgeToward, hexCorner, neighbours } from "../data/hex";
import type { Tile } from "../data/types";

export const R = 10;
export const W = Math.sqrt(3) * R;

export function center(col: number, row: number): { x: number; y: number } {
  return { x: col * W + (row % 2 === 1 ? W / 2 : 0) + W / 2, y: row * 1.5 * R + R };
}

export function viewBox(cols: number, rows: number): { w: number; h: number } {
  return { w: cols * W + W / 2, h: (rows - 1) * 1.5 * R + 2 * R };
}

function corner(i: number, radius: number): { x: number; y: number } {
  // hexCorner is in map units with 1/sqrt(3) radius; reuse its angles at SVG scale.
  const c = hexCorner(i, 1);
  return { x: c.x * radius, y: c.y * radius };
}

export function hexPoints(col: number, row: number, radius = R): string {
  const { x, y } = center(col, row);
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const c = corner(i, radius);
    pts.push(`${(x + c.x).toFixed(2)},${(y + c.y).toFixed(2)}`);
  }
  return pts.join(" ");
}

export interface EdgeRun {
  owner: number;
  contested: boolean;
  d: string;
}

/** Path data for each realm's border edges; `contested` edges face another realm. */
export function borderPaths(tiles: Tile[], cols: number, rows: number, visible: (t: Tile) => boolean): EdgeRun[] {
  const byKey = new Map(tiles.map((t) => [`${t.col},${t.row}`, t]));
  const runs = new Map<string, EdgeRun>();
  for (const t of tiles) {
    if (t.owner === null || !visible(t)) continue;
    const { x, y } = center(t.col, t.row);
    const ns = neighbours(t.col, t.row, cols, rows);
    const faced = new Set<number>();
    for (const n of ns) {
      const e = edgeToward(t, n);
      faced.add(e);
      const other = byKey.get(`${n.col},${n.row}`);
      const otherOwner = other && visible(other) ? other.owner : null;
      if (otherOwner === t.owner) continue;
      addEdge(runs, t.owner, otherOwner !== null, x, y, e);
    }
    for (let e = 0; e < 6; e++) if (!faced.has(e)) addEdge(runs, t.owner, false, x, y, e);
  }
  return [...runs.values()];
}

function addEdge(runs: Map<string, EdgeRun>, owner: number, contested: boolean, x: number, y: number, e: number): void {
  const key = `${owner}:${contested ? 1 : 0}`;
  const run = runs.get(key) ?? { owner, contested, d: "" };
  const inset = R * 0.9;
  const a = corner(e, inset);
  const b = corner(e + 1, inset);
  run.d += `M${(x + a.x).toFixed(2)} ${(y + a.y).toFixed(2)}L${(x + b.x).toFixed(2)} ${(y + b.y).toFixed(2)}`;
  runs.set(key, run);
}

export const TERRAIN_FILL: Record<string, string> = {
  plains: "#9fbd72",
  forest: "#5d8a4c",
  hills: "#b49c63",
  wastes: "#d7bf8a",
  mountain: "#878c97",
  water: "#68a3c4",
};
