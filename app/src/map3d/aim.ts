// Where the follow camera should sit: the centroid of a realm's land, or one tile, at a distance that frames it.
// The safe-area shift itself lives in the rig, so this only picks the focus point.

import * as THREE from "three";
import { parseTileId } from "../data/hex";
import type { Layout } from "./layout";

export interface Aim {
  x: number;
  z: number;
  dist: number;
}

const scratch = new THREE.Vector3();
const HALF_FOV = Math.tan(THREE.MathUtils.degToRad(14));

/** `zoom` is the closest the view may come, as a fraction of the distance that fits the whole map. */
export function focusOf(layout: Layout, ids: string[], fit: number, zoom: number): Aim | null {
  let n = 0;
  let sx = 0;
  let sz = 0;
  for (const id of ids) {
    if (!drop(layout, id)) continue;
    n += 1;
    sx += scratch.x;
    sz += scratch.z;
  }
  if (n === 0) return null;
  const cx = sx / n;
  const cz = sz / n;
  let radius = 1.4;
  for (const id of ids) {
    if (!drop(layout, id)) continue;
    radius = Math.max(radius, Math.hypot(scratch.x - cx, scratch.z - cz));
  }
  const dist = ((radius + 1.5) / HALF_FOV) * 0.85;
  return { x: cx, z: cz, dist: THREE.MathUtils.clamp(dist, fit * zoom, fit * 0.94) };
}

function drop(layout: Layout, id: string): boolean {
  const cr = parseTileId(id);
  if (!cr) return false;
  layout.at(cr.col, cr.row, 0, scratch);
  return true;
}
