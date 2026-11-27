// Armies as banners: a pole and a waving cloth in the realm colour, a badge label with the dominant unit icon and
// the army's size. Positions tween between polls; battles shake; armies that vanish sink away.

import * as THREE from "three";
import { parseTileId } from "../data/hex";
import type { Army, Tile } from "../data/types";
import { ICONS, dominantUnitIcon, unitTotal } from "../ui/icons";
import { easeOutBack } from "./tiles";
import { el, iconEl, type LabelLayer } from "./labels";
import type { Layout } from "./layout";
import { surfaceHeight } from "./models";

interface Banner {
  id: number;
  owner: number;
  obj: THREE.Group;
  from: THREE.Vector3;
  to: THREE.Vector3;
  pos: THREE.Vector3;
  anchor: THREE.Vector3;
  moveStart: number;
  shakeStart: number;
  born: number;
  leaving: number | null;
  size: number;
}

const MOVE_MS = 950;
const OFFSET = new THREE.Vector3(0.2, 0, -0.06);

function clothGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.lineTo(0.36, 0);
  s.lineTo(0.29, -0.13);
  s.lineTo(0.36, -0.26);
  s.lineTo(0, -0.26);
  s.closePath();
  const g = new THREE.ShapeGeometry(s, 6);
  g.translate(0.02, 0.8, 0);
  return g;
}

export class ArmyLayer {
  readonly group = new THREE.Group();
  private banners = new Map<number, Banner>();
  private time = { value: 0 };
  private clothGeo = clothGeometry();
  private poleGeo = new THREE.CylinderGeometry(0.016, 0.022, 0.82, 6).translate(0, 0.41, 0);
  private baseGeo = new THREE.CylinderGeometry(0.13, 0.15, 0.035, 12).translate(0, 0.018, 0);
  private finialGeo = new THREE.SphereGeometry(0.035, 8, 6).translate(0, 0.84, 0);
  private poleMat = new THREE.MeshStandardMaterial({ color: "#4a3626", roughness: 0.8 });
  private finialMat = new THREE.MeshStandardMaterial({ color: "#e8c46a", roughness: 0.35, metalness: 0.6 });
  private clothMats = new Map<string, THREE.MeshStandardMaterial>();

  constructor(private layout: Layout, private labels: LabelLayer, private reducedMotion: boolean) {}

  private clothMaterial(color: string): THREE.MeshStandardMaterial {
    let mat = this.clothMats.get(color);
    if (mat) return mat;
    mat = new THREE.MeshStandardMaterial({ color, roughness: 0.75, side: THREE.DoubleSide });
    const time = this.time;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = time;
      shader.vertexShader = `uniform float uTime;\n${shader.vertexShader}`.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
float flutter = clamp((position.x - 0.02) / 0.36, 0.0, 1.0);
transformed.z += sin(position.x * 16.0 - uTime * 4.2) * 0.045 * flutter;
transformed.y += cos(position.x * 11.0 - uTime * 3.1) * 0.012 * flutter;`,
      );
    };
    this.clothMats.set(color, mat);
    return mat;
  }

  private build(army: Army, color: string): THREE.Group {
    const g = new THREE.Group();
    const cloth = this.clothMaterial(color);
    const parts = [
      new THREE.Mesh(this.baseGeo, cloth),
      new THREE.Mesh(this.poleGeo, this.poleMat),
      new THREE.Mesh(this.finialGeo, this.finialMat),
      new THREE.Mesh(this.clothGeo, cloth),
    ];
    parts.forEach((m) => {
      m.castShadow = true;
      g.add(m);
    });
    g.userData.armyId = army.id;
    return g;
  }

  private tilePos(tileId: string, tiles: Map<string, Tile>, out: THREE.Vector3): THREE.Vector3 {
    const cr = parseTileId(tileId);
    if (!cr) return out.set(0, 0, 0);
    return this.layout.at(cr.col, cr.row, surfaceHeight(tiles.get(tileId)), out).add(OFFSET);
  }

  update(armies: Army[], tiles: Map<string, Tile>, visible: (a: Army) => boolean, colorOf: (s: number) => string, now: number): void {
    const keep = new Set<number>();
    for (const army of armies) {
      if (!visible(army)) continue;
      keep.add(army.id);
      const target = this.tilePos(army.tile, tiles, new THREE.Vector3());
      let b = this.banners.get(army.id);
      if (!b || b.leaving !== null) {
        if (b) this.drop(b);
        b = this.create(army, colorOf(army.owner), target, now);
      } else if (!b.to.equals(target)) {
        b.from.copy(b.pos);
        b.to.copy(target);
        b.moveStart = now;
      }
      b.size = unitTotal(army.units);
      this.updateBadge(b, army, colorOf(army.owner));
    }
    for (const b of this.banners.values()) {
      if (!keep.has(b.id) && b.leaving === null) {
        b.leaving = now;
        this.labels.remove(`army:${b.id}`, now, 400);
      }
    }
  }

  private create(army: Army, color: string, at: THREE.Vector3, now: number): Banner {
    const obj = this.build(army, color);
    obj.position.copy(at);
    this.group.add(obj);
    const b: Banner = {
      id: army.id, owner: army.owner, obj, from: at.clone(), to: at.clone(), pos: at.clone(),
      anchor: at.clone().setY(at.y + 1.02), moveStart: -Infinity, shakeStart: -Infinity, born: now, leaving: null,
      size: unitTotal(army.units),
    };
    obj.scale.setScalar(0.01);
    this.banners.set(army.id, b);
    return b;
  }

  private updateBadge(b: Banner, army: Army, color: string): void {
    const node = this.labels.upsert(`army:${b.id}`, b.anchor, () => {
      const root = el("div", "lbl-army");
      root.append(iconEl("sword", "ico lbl-army__icon"), el("span", "lbl-army__n"));
      return root;
    });
    node.style.setProperty("--realm", color);
    const icon = node.querySelector<HTMLElement>(".lbl-army__icon");
    const n = node.querySelector<HTMLElement>(".lbl-army__n");
    icon?.style.setProperty("--ico", `url("${ICONS[dominantUnitIcon(army.units)]}")`);
    if (n) n.textContent = String(unitTotal(army.units));
  }

  /** Shakes every banner standing on or next to the given position. */
  shakeNear(pos: THREE.Vector3, now: number): void {
    for (const b of this.banners.values()) if (b.pos.distanceTo(pos) < 1.4) b.shakeStart = now;
  }

  private drop(b: Banner): void {
    this.group.remove(b.obj);
    this.banners.delete(b.id);
  }

  tick(now: number): void {
    this.time.value = now / 1000;
    for (const b of [...this.banners.values()]) this.animate(b, now);
  }

  private animate(b: Banner, now: number): void {
    const k = Math.min(1, (now - b.moveStart) / (this.reducedMotion ? 1 : MOVE_MS));
    const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    b.pos.lerpVectors(b.from, b.to, e);
    const hop = b.from.equals(b.to) ? 0 : Math.sin(Math.PI * e) * 0.22;
    const sk = (now - b.shakeStart) / 700;
    const shake = sk >= 0 && sk < 1 && !this.reducedMotion ? Math.sin(sk * 55) * 0.05 * (1 - sk) : 0;
    b.obj.position.set(b.pos.x + shake, b.pos.y + hop, b.pos.z);
    b.anchor.set(b.pos.x + shake, b.pos.y + hop + 1.02, b.pos.z);
    const grow = 0.85 + Math.min(b.size, 20) / 50;
    if (b.leaving !== null) {
      const t = (now - b.leaving) / 450;
      if (t >= 1) return this.drop(b);
      b.obj.scale.setScalar(grow * (1 - t));
      return;
    }
    const born = Math.min(1, (now - b.born) / 500);
    b.obj.scale.setScalar(grow * Math.max(0.01, easeOutBack(born)));
  }

  positionOf(armyId: number): THREE.Vector3 | null {
    return this.banners.get(armyId)?.pos ?? null;
  }

  dispose(): void {
    [this.clothGeo, this.poleGeo, this.baseGeo, this.finialGeo].forEach((g) => g.dispose());
    [this.poleMat, this.finialMat, ...this.clothMats.values()].forEach((m) => m.dispose());
  }
}
