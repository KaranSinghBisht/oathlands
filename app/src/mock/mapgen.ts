// Mock map generation, loosely following RULES.md §1: value-noise terrain to the listed shares, capitals by
// farthest-point sampling, forced plains around capitals, carved land paths, scattered ruins and rare nodes.

import { hexDistance, neighbours, type ColRow } from "../data/hex";
import type { Feature, Terrain } from "../data/types";
import type { Rng } from "./rng";
import { shuffle } from "./rng";

export interface GenTile {
  col: number;
  row: number;
  terrain: Terrain;
  feature: Feature;
}

export interface GenMap {
  cols: number;
  rows: number;
  tiles: GenTile[];
  capitals: number[];
}

const RARE: Feature[] = ["horses", "yew", "starmetal", "salt", "amber", "runes"];

function noiseField(rng: Rng, cols: number, rows: number, cell: number): number[] {
  const gw = Math.ceil(cols / cell) + 2;
  const gh = Math.ceil(rows / cell) + 2;
  const grid = Array.from({ length: gw * gh }, () => rng());
  const out: number[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const fx = (c + (r % 2) * 0.5) / cell;
      const fy = r / cell;
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const tx = fx - x0;
      const ty = fy - y0;
      const sx = tx * tx * (3 - 2 * tx);
      const sy = ty * ty * (3 - 2 * ty);
      const g = (x: number, y: number) => grid[y * gw + x];
      const top = g(x0, y0) * (1 - sx) + g(x0 + 1, y0) * sx;
      const bot = g(x0, y0 + 1) * (1 - sx) + g(x0 + 1, y0 + 1) * sx;
      out.push(top * (1 - sy) + bot * sy + rng() * 0.12);
    }
  }
  return out;
}

function assignTerrain(rng: Rng, cols: number, rows: number): Terrain[] {
  const n = cols * rows;
  const elev = noiseField(rng, cols, rows, 3.2);
  const moist = noiseField(rng, cols, rows, 2.6);
  const terrain: Terrain[] = new Array(n).fill("plains");
  const byElev = [...Array(n).keys()].sort((a, b) => elev[a] - elev[b]);
  const water = Math.round(n * 0.12);
  const mountain = Math.round(n * 0.1);
  const hills = Math.round(n * 0.14);
  byElev.slice(0, water).forEach((i) => (terrain[i] = "water"));
  byElev.slice(n - mountain).forEach((i) => (terrain[i] = "mountain"));
  byElev.slice(n - mountain - hills, n - mountain).forEach((i) => (terrain[i] = "hills"));
  const middle = byElev.slice(water, n - mountain - hills).sort((a, b) => moist[b] - moist[a]);
  const forest = Math.round(n * 0.22);
  const wastes = Math.round(n * 0.08);
  middle.slice(0, forest).forEach((i) => (terrain[i] = "forest"));
  middle.slice(middle.length - wastes).forEach((i) => (terrain[i] = "wastes"));
  return terrain;
}

export function passable(t: Terrain): boolean {
  return t !== "mountain" && t !== "water";
}

function placeCapitals(rng: Rng, cols: number, rows: number, terrain: Terrain[], seats: number): number[] {
  const candidates: number[] = [];
  for (let r = 1; r < rows - 1; r++) {
    for (let c = 1; c < cols - 1; c++) if (passable(terrain[r * cols + c])) candidates.push(r * cols + c);
  }
  const at = (i: number): ColRow => ({ col: i % cols, row: Math.floor(i / cols) });
  const chosen = [candidates[Math.floor(rng() * candidates.length)]];
  while (chosen.length < seats) {
    let best = candidates[0];
    let bestScore = -1;
    for (const c of candidates) {
      const d = Math.min(...chosen.map((k) => hexDistance(at(c), at(k))));
      const score = d + rng() * 0.9;
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    chosen.push(best);
  }
  return chosen;
}

function prepareCapital(rng: Rng, cols: number, rows: number, terrain: Terrain[], cap: number): void {
  terrain[cap] = "plains";
  const ring = shuffle(rng, neighbours(cap % cols, Math.floor(cap / cols), cols, rows));
  const want: Terrain[] = ["plains", "plains", "forest", "forest", "hills"];
  ring.forEach((n, i) => {
    const idx = n.row * cols + n.col;
    if (i < want.length) terrain[idx] = want[i];
    else if (!passable(terrain[idx])) terrain[idx] = "wastes";
  });
}

function reachable(cols: number, rows: number, terrain: Terrain[], from: number): Set<number> {
  const seen = new Set([from]);
  const queue = [from];
  while (queue.length) {
    const i = queue.shift() as number;
    for (const n of neighbours(i % cols, Math.floor(i / cols), cols, rows)) {
      const j = n.row * cols + n.col;
      if (!seen.has(j) && passable(terrain[j])) {
        seen.add(j);
        queue.push(j);
      }
    }
  }
  return seen;
}

function carve(cols: number, rows: number, terrain: Terrain[], from: number, to: number): void {
  let cur = from;
  const target: ColRow = { col: to % cols, row: Math.floor(to / cols) };
  for (let guard = 0; cur !== to && guard < 64; guard++) {
    const next = neighbours(cur % cols, Math.floor(cur / cols), cols, rows).sort(
      (a, b) => hexDistance(a, target) - hexDistance(b, target),
    )[0];
    cur = next.row * cols + next.col;
    if (!passable(terrain[cur])) terrain[cur] = "wastes";
  }
}

function scatterFeatures(rng: Rng, map: GenMap, seats: number): void {
  const { cols, tiles, capitals } = map;
  const at = (i: number): ColRow => ({ col: i % cols, row: Math.floor(i / cols) });
  const open = shuffle(
    rng,
    tiles
      .map((_, i) => i)
      .filter((i) => passable(tiles[i].terrain) && capitals.every((c) => hexDistance(at(i), at(c)) >= 3)),
  );
  open.slice(0, seats * 2).forEach((i) => (tiles[i].feature = "ruin"));
  open.slice(seats * 2, seats * 3 + 2).forEach((i, k) => (tiles[i].feature = RARE[k % RARE.length]));
}

export function generateMap(rng: Rng, cols: number, rows: number, seats: number): GenMap {
  const terrain = assignTerrain(rng, cols, rows);
  const capitals = placeCapitals(rng, cols, rows, terrain, seats);
  capitals.forEach((c) => prepareCapital(rng, cols, rows, terrain, c));
  for (const c of capitals.slice(1)) {
    if (!reachable(cols, rows, terrain, capitals[0]).has(c)) carve(cols, rows, terrain, capitals[0], c);
  }
  const tiles: GenTile[] = terrain.map((t, i) => ({ col: i % cols, row: Math.floor(i / cols), terrain: t, feature: "none" }));
  const map = { cols, rows, tiles, capitals };
  scatterFeatures(rng, map, seats);
  return map;
}
