// Realm borders, drawn along every edge where a realm's land meets anything else:
// - a bold line in the realm colour, with a soft glow fading inward over the realm's own land;
// - a low curtain of light standing on the edge, so the outline reads from the tilted camera even through forest;
// - where two realms touch: a dark seam between both colours and a taller curtain, which pulses red at war.
// The ground tint itself comes from the tile materials (tint.ts). Rebuilt only when ownership or sight changes.

import * as THREE from "three";
import { HEX_R, edgeToward, hexCorner, neighbours } from "../data/hex";
import type { Tile } from "../data/types";
import type { Layout } from "./layout";
import { baseHeight } from "./models";

const OUTER = HEX_R * 0.995;
const LINE = 0.07;
const SEAM = 0.024;
const SIDE = 0.055;
const GLOW = 0.2;
const CURTAIN = 0.13;
const CURTAIN_CONTESTED = 0.24;
const INSET = 1.1547; // 1 / cos 30°: moving an edge inward by d moves its corners by d × this.
const SEAM_COLOR = new THREE.Color("#140d06");
const WAR_SEAM = new THREE.Color("#d8352c");

type Vec = { x: number; y: number; z: number };

class Strip {
  pos: number[] = [];
  col: number[] = [];
  constructor(private alpha: boolean) {}

  quad(p: [Vec, Vec, Vec, Vec], c: THREE.Color, a: [number, number, number, number]): void {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      this.pos.push(p[i].x, p[i].y, p[i].z);
      if (this.alpha) this.col.push(c.r, c.g, c.b, a[i]);
      else this.col.push(c.r, c.g, c.b);
    }
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, this.alpha ? 4 : 3));
    return g;
  }
}

function overlay(opts: { alpha: boolean; offset: number; additive?: boolean }): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: opts.alpha, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: opts.offset, polygonOffsetUnits: opts.offset,
    blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}

/** A brighter copy of very dark realm colours, so a border never disappears into shade. */
function lineColor(hex: string, out: THREE.Color): THREE.Color {
  out.set(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  out.getHSL(hsl);
  if (hsl.l < 0.5) out.setHSL(hsl.h, Math.min(1, hsl.s * 1.1), 0.5);
  return out;
}

interface Edge {
  cx: number;
  cz: number;
  y: number;
  i: number;
}

export class BorderLayer {
  readonly group = new THREE.Group();
  private lines = new THREE.Mesh(new THREE.BufferGeometry(), overlay({ alpha: false, offset: -4 }));
  private glow = new THREE.Mesh(new THREE.BufferGeometry(), overlay({ alpha: true, offset: -3 }));
  private curtain = new THREE.Mesh(new THREE.BufferGeometry(), overlay({ alpha: true, offset: 0 }));
  private warCurtain = new THREE.Mesh(new THREE.BufferGeometry(), overlay({ alpha: true, offset: 0, additive: true }));

  constructor(private layout: Layout) {
    this.lines.renderOrder = 3;
    this.glow.renderOrder = 2;
    this.curtain.renderOrder = 4;
    this.warCurtain.renderOrder = 5;
    this.group.add(this.lines, this.glow, this.curtain, this.warCurtain);
  }

  update(tiles: Tile[], visible: (t: Tile) => boolean, colorOf: (seat: number) => string, atWar: (a: number, b: number) => boolean): void {
    const byKey = new Map(tiles.map((t) => [`${t.col},${t.row}`, t]));
    const strips = { lines: new Strip(false), glow: new Strip(true), curtain: new Strip(true), war: new Strip(true) };
    const color = new THREE.Color();
    for (const tile of tiles) {
      if (tile.owner === null || !visible(tile)) continue;
      lineColor(colorOf(tile.owner), color);
      const base = { cx: this.layout.x(tile.col, tile.row), cz: this.layout.z(tile.col, tile.row), y: baseHeight(tile) + 0.014 };
      for (const [i, other] of this.facing(tile, byKey)) {
        const otherOwner = other && visible(other) ? other.owner : null;
        if (otherOwner === tile.owner) continue;
        const edge = { ...base, i };
        if (otherOwner === null) this.outerEdge(strips, edge, color);
        else this.contestedEdge(strips, edge, color, atWar(tile.owner, otherOwner));
      }
    }
    this.swap(this.lines, strips.lines);
    this.swap(this.glow, strips.glow);
    this.swap(this.curtain, strips.curtain);
    this.swap(this.warCurtain, strips.war);
  }

  /** Each of the six edges with the tile beyond it (undefined off the map). */
  private facing(tile: Tile, byKey: Map<string, Tile>): [number, Tile | undefined][] {
    const out: [number, Tile | undefined][] = [];
    const seen = new Set<number>();
    for (const n of neighbours(tile.col, tile.row, this.layout.cols, this.layout.rows)) {
      const i = edgeToward(tile, n);
      seen.add(i);
      out.push([i, byKey.get(`${n.col},${n.row}`)]);
    }
    for (let i = 0; i < 6; i++) if (!seen.has(i)) out.push([i, undefined]);
    return out;
  }

  private outerEdge(s: { lines: Strip; glow: Strip; curtain: Strip }, e: Edge, c: THREE.Color): void {
    s.lines.quad(this.band(e, 0, LINE), c, [1, 1, 1, 1]);
    s.glow.quad(this.band(e, LINE, LINE + GLOW), c, [0.5, 0.5, 0, 0]);
    s.curtain.quad(this.wall(e, 0.004, CURTAIN), c, [0.55, 0.55, 0, 0]);
  }

  private contestedEdge(s: { lines: Strip; glow: Strip; curtain: Strip; war: Strip }, e: Edge, c: THREE.Color, war: boolean): void {
    s.lines.quad(this.band(e, 0, SEAM), war ? WAR_SEAM : SEAM_COLOR, [1, 1, 1, 1]);
    s.lines.quad(this.band(e, SEAM, SEAM + SIDE), c, [1, 1, 1, 1]);
    s.glow.quad(this.band(e, SEAM + SIDE, SEAM + SIDE + GLOW * 0.8), c, [0.45, 0.45, 0, 0]);
    const target = war ? s.war : s.curtain;
    target.quad(this.wall(e, SEAM * 0.6, CURTAIN_CONTESTED), war ? WAR_SEAM : c, [0.6, 0.6, 0, 0]);
  }

  /** A flat band along edge i, from `from` to `to` inward of the hex rim. Corners: outer a, outer b, inner b, inner a. */
  private band(e: Edge, from: number, to: number): [Vec, Vec, Vec, Vec] {
    const a0 = hexCorner(e.i, OUTER - from * INSET);
    const b0 = hexCorner(e.i + 1, OUTER - from * INSET);
    const a1 = hexCorner(e.i, OUTER - to * INSET);
    const b1 = hexCorner(e.i + 1, OUTER - to * INSET);
    const at = (p: { x: number; y: number }) => ({ x: e.cx + p.x, y: e.y, z: e.cz + p.y });
    return [at(a0), at(b0), at(b1), at(a1)];
  }

  /** An upright quad standing on edge i, `inset` inside the rim. Corners: bottom a, bottom b, top b, top a. */
  private wall(e: Edge, inset: number, height: number): [Vec, Vec, Vec, Vec] {
    const a = hexCorner(e.i, OUTER - inset * INSET);
    const b = hexCorner(e.i + 1, OUTER - inset * INSET);
    const p = (q: { x: number; y: number }, y: number) => ({ x: e.cx + q.x, y, z: e.cz + q.y });
    return [p(a, e.y), p(b, e.y), p(b, e.y + height), p(a, e.y + height)];
  }

  private swap(mesh: THREE.Mesh, strip: Strip): void {
    mesh.geometry.dispose();
    mesh.geometry = strip.geometry();
    mesh.visible = strip.pos.length > 0;
  }

  /** War borders breathe. */
  tick(now: number): void {
    if (!this.warCurtain.visible) return;
    (this.warCurtain.material as THREE.MeshBasicMaterial).opacity = 0.6 + 0.4 * Math.sin(now / 260);
  }

  /** Gives every empty mesh one tiny quad, so its shader compiles in the warm-up render. */
  warmUp(): void {
    const tiny: [Vec, Vec, Vec, Vec] = [
      { x: 0, y: -1, z: 0 }, { x: 0.01, y: -1, z: 0 }, { x: 0.01, y: -1, z: 0.01 }, { x: 0, y: -1, z: 0.01 },
    ];
    const white = new THREE.Color("#ffffff");
    for (const [mesh, alpha] of [[this.lines, false], [this.glow, true], [this.curtain, true], [this.warCurtain, true]] as const) {
      if (mesh.visible && mesh.geometry.getAttribute("position")) continue;
      const strip = new Strip(alpha);
      strip.quad(tiny, white, [0, 0, 0, 0]);
      this.swap(mesh, strip);
    }
  }

  dispose(): void {
    for (const m of [this.lines, this.glow, this.curtain, this.warCurtain]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  }
}
