// Pointy-top hexes, odd rows shifted right by half a hex. Tile IDs are column letter + 1-based row ("H7").
// World units match the Hexagon Kit: 1.0 flat-to-flat, 1/sqrt(3) centre-to-corner.

export const HEX_W = 1;
export const HEX_R = 1 / Math.sqrt(3);
export const ROW_H = HEX_W * (Math.sqrt(3) / 2);

export interface ColRow {
  col: number;
  row: number;
}

export function tileId(col: number, row: number): string {
  return `${String.fromCharCode(65 + col)}${row + 1}`;
}

export function parseTileId(id: string | null | undefined): ColRow | null {
  if (!id) return null;
  const m = /^([A-Z])(\d{1,2})$/.exec(id.trim().toUpperCase());
  if (!m) return null;
  return { col: m[1].charCodeAt(0) - 65, row: Number(m[2]) - 1 };
}

export function tileIndex(col: number, row: number, cols: number): number {
  return row * cols + col;
}

/** Centre of a tile in map units (x right, y down / z forward), origin at tile A1. */
export function hexCenter(col: number, row: number): { x: number; y: number } {
  return { x: col * HEX_W + (row % 2 === 1 ? HEX_W / 2 : 0), y: row * ROW_H };
}

export function mapExtent(cols: number, rows: number): { w: number; h: number } {
  return { w: cols * HEX_W + (rows > 1 ? HEX_W / 2 : 0), h: (rows - 1) * ROW_H + 2 * HEX_R };
}

const EVEN_DIRS: [number, number][] = [[1, 0], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]];
const ODD_DIRS: [number, number][] = [[1, 0], [1, -1], [0, -1], [-1, 0], [0, 1], [1, 1]];

export function neighbours(col: number, row: number, cols: number, rows: number): ColRow[] {
  const dirs = row % 2 === 1 ? ODD_DIRS : EVEN_DIRS;
  const out: ColRow[] = [];
  for (const [dc, dr] of dirs) {
    const c = col + dc;
    const r = row + dr;
    if (c >= 0 && r >= 0 && c < cols && r < rows) out.push({ col: c, row: r });
  }
  return out;
}

function toCube(col: number, row: number): [number, number, number] {
  const x = col - (row - (row & 1)) / 2;
  const z = row;
  return [x, -x - z, z];
}

export function hexDistance(a: ColRow, b: ColRow): number {
  const [ax, ay, az] = toCube(a.col, a.row);
  const [bx, by, bz] = toCube(b.col, b.row);
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by), Math.abs(az - bz));
}

/** Corner i of a pointy-top hex, i = 0 is the top point, clockwise. Offsets in map units. */
export function hexCorner(i: number, radius = HEX_R): { x: number; y: number } {
  const a = (Math.PI / 3) * i;
  return { x: Math.sin(a) * radius, y: -Math.cos(a) * radius };
}

/**
 * The edge (corner i to corner i+1) that faces a neighbour, found by direction so it works for both row parities.
 */
export function edgeToward(from: ColRow, to: ColRow): number {
  const a = hexCenter(from.col, from.row);
  const b = hexCenter(to.col, to.row);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let best = 0;
  let bestDot = -Infinity;
  for (let i = 0; i < 6; i++) {
    const c0 = hexCorner(i);
    const c1 = hexCorner(i + 1);
    const dot = (c0.x + c1.x) * dx + (c0.y + c1.y) * dy;
    if (dot > bestDot) {
      bestDot = dot;
      best = i;
    }
  }
  return best;
}

/** Small deterministic hash for picking model variants per tile. */
export function tileHash(col: number, row: number, salt = 0): number {
  let h = (col * 374761393 + row * 668265263 + salt * 2246822519) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}
