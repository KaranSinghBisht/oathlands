// Map-to-scene coordinates: x right, z toward the viewer, y up, origin at the centre of the map.

import * as THREE from "three";
import { hexCenter, mapExtent } from "../data/hex";

export class Layout {
  readonly cols: number;
  readonly rows: number;
  readonly width: number;
  readonly depth: number;
  private readonly ox: number;
  private readonly oz: number;

  constructor(cols: number, rows: number) {
    this.cols = cols;
    this.rows = rows;
    const ext = mapExtent(cols, rows);
    this.width = ext.w;
    this.depth = ext.h;
    this.ox = (cols - 1 + (rows > 1 ? 0.5 : 0)) / 2;
    this.oz = hexCenter(0, rows - 1).y / 2;
  }

  x(col: number, row: number): number {
    return hexCenter(col, row).x - this.ox;
  }

  z(col: number, row: number): number {
    return hexCenter(col, row).y - this.oz;
  }

  at(col: number, row: number, y = 0, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(this.x(col, row), y, this.z(col, row));
  }

  same(cols: number, rows: number): boolean {
    return cols === this.cols && rows === this.rows;
  }
}
