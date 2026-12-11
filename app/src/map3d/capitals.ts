// A tall standard on every capital: a long pole, a large banner in the realm colour and a slowly turning gold crown,
// so each realm's seat of power stands out from a distance. A captured capital flies its new owner's colour.

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { parseTileId } from "../data/hex";
import type { City, Tile } from "../data/types";
import { clothGeometry, wavingMaterial } from "./cloth";
import type { Layout } from "./layout";
import { surfaceHeight } from "./models";

const OFFSET = new THREE.Vector3(-0.2, 0, -0.16);
const POLE_H = 1.3;

function crownGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(0.105, 0.09, 0.075, 12, 1, true)];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    parts.push(new THREE.ConeGeometry(0.026, 0.075, 4).translate(Math.cos(a) * 0.095, 0.07, Math.sin(a) * 0.095));
  }
  parts.push(new THREE.SphereGeometry(0.03, 8, 6).translate(0, 0.02, 0));
  const merged = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  if (!merged) throw new Error("Could not build the crown");
  return merged.translate(0, POLE_H + 0.06, 0);
}

interface Standard {
  obj: THREE.Group;
  crown: THREE.Mesh;
  color: string;
}

export class CapitalLayer {
  readonly group = new THREE.Group();
  private standards = new Map<number, Standard>();
  private time = { value: 0 };
  private poleGeo = new THREE.CylinderGeometry(0.02, 0.026, POLE_H, 6).translate(0, POLE_H / 2, 0);
  private clothGeo = clothGeometry(1.55).translate(0, POLE_H - 1.27, 0);
  private crownGeo = crownGeometry();
  private poleMat = new THREE.MeshStandardMaterial({ color: "#3b2a1c", roughness: 0.8 });
  private goldMat = new THREE.MeshStandardMaterial({ color: "#f2c84b", emissive: "#6b4a00", roughness: 0.3, metalness: 0.75 });
  private clothMats = new Map<string, THREE.MeshStandardMaterial>();

  constructor(private layout: Layout) {}

  private cloth(color: string): THREE.MeshStandardMaterial {
    let m = this.clothMats.get(color);
    if (!m) {
      m = wavingMaterial(color, this.time);
      this.clothMats.set(color, m);
    }
    return m;
  }

  private build(color: string): Standard {
    const obj = new THREE.Group();
    const crown = new THREE.Mesh(this.crownGeo, this.goldMat);
    obj.add(new THREE.Mesh(this.poleGeo, this.poleMat), new THREE.Mesh(this.clothGeo, this.cloth(color)), crown);
    return { obj, crown, color };
  }

  warmObjects(colors: string[]): THREE.Object3D[] {
    return colors.map((c) => this.build(c).obj);
  }

  update(cities: City[], tiles: Map<string, Tile>, visible: (c: City) => boolean, colorOf: (seat: number) => string): void {
    const keep = new Set<number>();
    for (const city of cities) {
      const cr = parseTileId(city.tile);
      if (!city.capital || !cr || !visible(city)) continue;
      keep.add(city.id);
      const color = colorOf(city.owner);
      let s = this.standards.get(city.id);
      if (s && s.color !== color) {
        this.group.remove(s.obj);
        s = undefined;
      }
      if (!s) {
        s = this.build(color);
        this.standards.set(city.id, s);
        this.group.add(s.obj);
      }
      this.layout.at(cr.col, cr.row, surfaceHeight(tiles.get(city.tile)), s.obj.position).add(OFFSET);
    }
    for (const [id, s] of this.standards) {
      if (keep.has(id)) continue;
      this.group.remove(s.obj);
      this.standards.delete(id);
    }
  }

  tick(now: number): void {
    this.time.value = now / 1000;
    for (const s of this.standards.values()) s.crown.rotation.y = now / 1600;
  }

  dispose(): void {
    this.standards.clear();
    [this.poleGeo, this.clothGeo, this.crownGeo].forEach((g) => g.dispose());
    [this.poleMat, this.goldMat, ...this.clothMats.values()].forEach((m) => m.dispose());
  }
}
