// Visible tiles as instanced Hexagon Kit models: one InstancedMesh per (model, paint) pair, rebuilt when the world
// changes, with per-tile rise and pop animations written into the instance matrices each frame.

import * as THREE from "three";
import type { City, Tile } from "../data/types";
import type { MapAssets, ModelName } from "./assets";
import type { Layout } from "./layout";
import { partsForTile, type ModelPart, type PartContext } from "./models";

interface Slot {
  mesh: THREE.InstancedMesh;
  index: number;
  part: ModelPart;
}

interface Anim {
  start: number;
  duration: number;
  kind: "rise" | "pop";
}

const GOLD = new THREE.Color("#f2cf73");

export class TileLayer {
  readonly group = new THREE.Group();
  private meshes = new Map<string, THREE.InstancedMesh>();
  private slots = new Map<string, Slot[]>();
  private signatures = new Map<string, string>();
  private anims = new Map<string, Anim>();
  private tiles = new Map<string, Tile>();
  private goldMaterial: THREE.MeshStandardMaterial;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly touched = new Set<THREE.InstancedMesh>();
  private readonly animIds: string[] = [];

  constructor(private assets: MapAssets, private layout: Layout, private capacity: number) {
    this.goldMaterial = assets.baseMaterial.clone();
    this.goldMaterial.color = GOLD;
    this.goldMaterial.emissive = new THREE.Color("#5a3d00");
    this.goldMaterial.metalness = 0.35;
    this.goldMaterial.roughness = 0.5;
  }

  private meshFor(model: ModelName, paint: string, color: string | null): THREE.InstancedMesh {
    const key = `${model}|${paint}|${color ?? ""}`;
    let mesh = this.meshes.get(key);
    if (mesh) return mesh;
    const geometry = this.assets.geometry.get(model);
    if (!geometry) throw new Error(`Model ${model} is not loaded`);
    const material = this.materialFor(paint, color);
    mesh = new THREE.InstancedMesh(geometry, material, this.capacity);
    mesh.count = 0;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.meshes.set(key, mesh);
    this.group.add(mesh);
    return mesh;
  }

  private materialFor(paint: string, color: string | null): THREE.Material {
    if (paint === "gold") return this.goldMaterial;
    if (paint === "neutral") return this.assets.neutralMaterial;
    if (!color) return this.assets.baseMaterial;
    if (paint === "realm") return this.assets.realmMaterial(color);
    if (paint === "realmWater") return this.assets.realmWaterMaterial(color);
    return this.assets.baseMaterial;
  }

  /** Materials every tile may use, for compiling shaders before the first frame. */
  warmMaterials(colors: string[]): THREE.Material[] {
    return [this.goldMaterial, this.assets.baseMaterial, this.assets.neutralMaterial, ...colors.flatMap((c) => [this.materialFor("realm", c), this.materialFor("realmWater", c)])];
  }

  /**
   * Rebuilds all instances. `visible` decides which tiles are drawn; tiles that just became visible rise, tiles whose
   * models changed pop.
   */
  update(
    tiles: Tile[],
    citiesByTile: Map<string, City>,
    visible: (t: Tile) => boolean,
    colorOf: (seat: number) => string,
    ctx: PartContext,
    now: number,
    animate: boolean,
  ): void {
    this.meshes.forEach((mesh) => (mesh.count = 0));
    this.slots.clear();
    const seen = new Set<string>();
    for (const tile of tiles) {
      if (!visible(tile)) continue;
      seen.add(tile.id);
      const city = citiesByTile.get(tile.id);
      const parts = partsForTile(tile, city, ctx);
      const owner = city ? city.owner : ctx.docks.get(tile.id) ?? tile.owner;
      const signature = parts.map((p) => `${p.model}:${p.paint}`).join("+") + `@${owner ?? "-"}`;
      this.noteChange(tile.id, signature, now, animate);
      const slots = parts.map((part) => {
        const mesh = this.meshFor(part.model, part.paint, owner !== null ? colorOf(owner) : null);
        const index = mesh.count++;
        return { mesh, index, part };
      });
      this.slots.set(tile.id, slots);
      this.writeTile(tile, slots, now);
    }
    for (const id of [...this.signatures.keys()]) if (!seen.has(id)) this.signatures.delete(id);
    this.meshes.forEach((mesh) => (mesh.instanceMatrix.needsUpdate = true));
    this.tiles = new Map(tiles.map((t) => [t.id, t]));
  }

  private noteChange(id: string, signature: string, now: number, animate: boolean): void {
    const prev = this.signatures.get(id);
    this.signatures.set(id, signature);
    if (!animate || prev === signature) return;
    const delay = prev === undefined ? Math.random() * 450 : 0;
    this.anims.set(id, { start: now + delay, duration: prev === undefined ? 750 : 520, kind: prev === undefined ? "rise" : "pop" });
  }

  private writeTile(tile: Tile, slots: Slot[], now: number): void {
    const anim = this.anims.get(tile.id);
    const k = anim ? Math.min(1, Math.max(0, (now - anim.start) / anim.duration)) : 1;
    if (anim && k >= 1) this.anims.delete(tile.id);
    const e = easeOutBack(k);
    for (const { mesh, index, part } of slots) {
      let sy = part.scale;
      let sxz = part.scale;
      let y = part.lift;
      if (anim?.kind === "rise") {
        sy *= Math.max(0.04, e);
        y += (1 - Math.min(1, k * 1.4)) * -0.35;
      } else if (anim?.kind === "pop") {
        sxz *= 0.7 + 0.3 * e;
        sy *= 0.4 + 0.6 * e;
      }
      this.layout.at(tile.col, tile.row, y, this.v);
      this.q.setFromAxisAngle(this.up, (part.turn * Math.PI) / 3);
      this.s.set(sxz, sy, sxz);
      this.m.compose(this.v, this.q, this.s);
      mesh.setMatrixAt(index, this.m);
    }
  }

  /** Advances running animations. Returns true while any is running. */
  tick(now: number): boolean {
    if (this.anims.size === 0) return false;
    this.touched.clear();
    this.animIds.length = 0;
    for (const id of this.anims.keys()) this.animIds.push(id);
    for (let i = 0; i < this.animIds.length; i++) {
      const id = this.animIds[i];
      const slots = this.slots.get(id);
      const tile = this.tiles.get(id);
      if (!slots || !tile) {
        this.anims.delete(id);
        continue;
      }
      this.writeTile(tile, slots, now);
      for (let j = 0; j < slots.length; j++) this.touched.add(slots[j].mesh);
    }
    this.touched.forEach((mesh) => (mesh.instanceMatrix.needsUpdate = true));
    return true;
  }

  dispose(): void {
    this.meshes.forEach((mesh) => mesh.dispose());
    this.meshes.clear();
    this.slots.clear();
    this.signatures.clear();
    this.anims.clear();
    this.tiles.clear();
    this.goldMaterial.dispose();
  }
}

export function easeOutBack(t: number): number {
  const c1 = 1.4;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}
