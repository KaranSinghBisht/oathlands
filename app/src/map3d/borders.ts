// Realm borders: a faint wash in the realm colour on owned tiles, a coloured rim along the edge of a realm's land,
// and a thicker line where two realms meet. Rebuilt as two vertex-coloured meshes on every world update.

import * as THREE from "three";
import { HEX_R, edgeToward, hexCorner, neighbours } from "../data/hex";
import type { Tile } from "../data/types";
import type { Layout } from "./layout";
import { baseHeight } from "./models";

const RIM = 0.07;
const CONTESTED = 0.13;

export class BorderLayer {
  readonly group = new THREE.Group();
  private wash: THREE.Mesh;
  private rims: THREE.Mesh;

  constructor(private layout: Layout) {
    const washMat = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    const rimMat = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    });
    this.wash = new THREE.Mesh(new THREE.BufferGeometry(), washMat);
    this.rims = new THREE.Mesh(new THREE.BufferGeometry(), rimMat);
    this.wash.renderOrder = 2;
    this.rims.renderOrder = 3;
    this.group.add(this.wash, this.rims);
  }

  update(tiles: Tile[], visible: (t: Tile) => boolean, colorOf: (seat: number) => string): void {
    const byKey = new Map(tiles.map((t) => [`${t.col},${t.row}`, t]));
    const wash: number[] = [];
    const washC: number[] = [];
    const rim: number[] = [];
    const rimC: number[] = [];
    const c = new THREE.Color();
    for (const tile of tiles) {
      if (tile.owner === null || !visible(tile)) continue;
      c.set(colorOf(tile.owner));
      const y = baseHeight(tile) + 0.012;
      const cx = this.layout.x(tile.col, tile.row);
      const cz = this.layout.z(tile.col, tile.row);
      this.pushWash(wash, washC, cx, cz, y, c);
      for (const n of neighbours(tile.col, tile.row, this.layout.cols, this.layout.rows)) {
        const other = byKey.get(`${n.col},${n.row}`);
        const otherOwner = other && visible(other) ? other.owner : null;
        if (otherOwner === tile.owner) continue;
        const width = otherOwner !== null ? CONTESTED : RIM;
        this.pushEdge(rim, rimC, cx, cz, y + 0.004, edgeToward(tile, n), width, c);
      }
      this.pushOuterEdges(tile, byKey, rim, rimC, cx, cz, y + 0.004, c);
    }
    this.setGeometry(this.wash, wash, washC);
    this.setGeometry(this.rims, rim, rimC);
  }

  /** Edges on the map boundary have no neighbour; draw them too so a realm at the edge is closed. */
  private pushOuterEdges(
    tile: Tile, byKey: Map<string, Tile>, out: number[], col: number[], cx: number, cz: number, y: number, c: THREE.Color,
  ): void {
    const present = new Set(
      neighbours(tile.col, tile.row, this.layout.cols, this.layout.rows)
        .filter((n) => byKey.has(`${n.col},${n.row}`))
        .map((n) => edgeToward(tile, n)),
    );
    for (let i = 0; i < 6; i++) if (!present.has(i)) this.pushEdge(out, col, cx, cz, y, i, RIM, c);
  }

  private pushWash(out: number[], col: number[], cx: number, cz: number, y: number, c: THREE.Color): void {
    for (let i = 0; i < 6; i++) {
      const a = hexCorner(i, HEX_R * 0.98);
      const b = hexCorner(i + 1, HEX_R * 0.98);
      out.push(cx, y, cz, cx + b.x, y, cz + b.y, cx + a.x, y, cz + a.y);
      for (let k = 0; k < 3; k++) col.push(c.r, c.g, c.b);
    }
  }

  private pushEdge(
    out: number[], col: number[], cx: number, cz: number, y: number, edge: number, width: number, c: THREE.Color,
  ): void {
    const outer = HEX_R * 0.985;
    const inner = outer - width * 1.15;
    const a0 = hexCorner(edge, outer);
    const b0 = hexCorner(edge + 1, outer);
    const a1 = hexCorner(edge, inner);
    const b1 = hexCorner(edge + 1, inner);
    const quad = [a0, b1, b0, a0, a1, b1];
    for (const p of quad) {
      out.push(cx + p.x, y, cz + p.y);
      col.push(c.r, c.g, c.b);
    }
  }

  private setGeometry(mesh: THREE.Mesh, pos: number[], col: number[]): void {
    mesh.geometry.dispose();
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    mesh.geometry = g;
  }

  dispose(): void {
    this.wash.geometry.dispose();
    this.rims.geometry.dispose();
    (this.wash.material as THREE.Material).dispose();
    (this.rims.material as THREE.Material).dispose();
  }
}
