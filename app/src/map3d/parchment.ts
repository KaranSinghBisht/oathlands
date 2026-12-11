// Unexplored land: the map is a parchment sheet; tiles nobody has explored are raised parchment hexes with ink
// outlines and the occasional ink sketch, so the world draws itself as realms explore it.

import * as THREE from "three";
import { HEX_R, hexCorner, tileHash } from "../data/hex";
import type { Tile } from "../data/types";
import type { GlyphName, MapAssets } from "./assets";
import type { Layout } from "./layout";

const INK = new THREE.Color("#4a3320");
const HEX_TOP = 0.07;

function worldUvMaterial(map: THREE.Texture, color: string, scale: number): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ map, color, roughness: 1, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      "#include <uv_vertex>",
      `#include <uv_vertex>
#ifdef USE_MAP
  #ifdef USE_INSTANCING
    vec4 parchWorld = modelMatrix * instanceMatrix * vec4(position, 1.0);
  #else
    vec4 parchWorld = modelMatrix * vec4(position, 1.0);
  #endif
  vMapUv = parchWorld.xz * ${scale.toFixed(4)} + 0.5;
#endif`,
    );
  };
  return mat;
}

function glyphFor(tile: Tile): GlyphName | null {
  const h = tileHash(tile.col, tile.row, 11) % 100;
  if (tile.terrain === "forest" && h < 45) return "treePines";
  if (tile.terrain === "mountain" && h < 70) return "rocksMountain";
  if (tile.terrain === "water" && h < 40) return "lake";
  if (tile.feature === "ruin" && h < 60) return "ruins";
  return null;
}

export class ParchmentLayer {
  readonly group = new THREE.Group();
  private hexes: THREE.InstancedMesh;
  private hexMaterial: THREE.MeshStandardMaterial;
  private sheet: THREE.Mesh;
  private outlines: THREE.LineSegments;
  private glyphMeshes = new Map<GlyphName, THREE.InstancedMesh>();
  private glyphMaterials: THREE.MeshBasicMaterial[] = [];
  private compass: THREE.Mesh | null = null;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly one = new THREE.Vector3(1, 1, 1);

  constructor(assets: MapAssets, private layout: Layout, capacity: number) {
    const sheetMat = worldUvMaterial(assets.parchment, "#8f7650", 0.045);
    this.sheet = new THREE.Mesh(new THREE.PlaneGeometry(layout.width + 2.4, layout.depth + 2.2), sheetMat);
    this.sheet.rotation.x = -Math.PI / 2;
    this.sheet.position.y = -0.01;
    this.sheet.receiveShadow = true;
    this.group.add(this.sheet);

    this.hexMaterial = worldUvMaterial(assets.parchment, "#ffffff", 0.09);
    this.hexMaterial.emissive = new THREE.Color("#2e2414");
    const hexGeo = new THREE.CylinderGeometry(HEX_R * 0.97, HEX_R * 0.99, HEX_TOP, 6);
    hexGeo.translate(0, HEX_TOP / 2, 0);
    this.hexes = new THREE.InstancedMesh(hexGeo, this.hexMaterial, capacity);
    this.hexes.receiveShadow = true;
    this.hexes.frustumCulled = false;
    this.group.add(this.hexes);

    const lineMat = new THREE.LineBasicMaterial({ color: INK, transparent: true, opacity: 0.7 });
    this.outlines = new THREE.LineSegments(new THREE.BufferGeometry(), lineMat);
    this.group.add(this.outlines);

    const plane = new THREE.PlaneGeometry(0.62, 0.62);
    plane.rotateX(-Math.PI / 2);
    assets.glyphs.forEach((tex, name) => {
      const mat = new THREE.MeshBasicMaterial({ map: tex, color: INK, transparent: true, opacity: 0.8, depthWrite: false });
      this.glyphMaterials.push(mat);
      const mesh = new THREE.InstancedMesh(plane, mat, capacity);
      mesh.count = 0;
      mesh.frustumCulled = false;
      this.glyphMeshes.set(name, mesh);
      this.group.add(mesh);
    });
    this.addCompass(assets);
  }

  private addCompass(assets: MapAssets): void {
    const tex = assets.glyphs.get("compass");
    if (!tex) return;
    const mat = new THREE.MeshBasicMaterial({ map: tex, color: INK, transparent: true, opacity: 0.55, depthWrite: false });
    this.glyphMaterials.push(mat);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(this.layout.width / 2 + 0.55, 0.005, this.layout.depth / 2 + 0.35);
    this.compass = mesh;
    this.group.add(mesh);
  }

  update(tiles: Tile[], hidden: (t: Tile) => boolean): void {
    let n = 0;
    const counts = new Map<GlyphName, number>();
    const lines: number[] = [];
    for (const tile of tiles) {
      if (!hidden(tile)) continue;
      this.layout.at(tile.col, tile.row, 0, this.v);
      this.m.compose(this.v, this.q.identity(), this.one);
      this.hexes.setMatrixAt(n++, this.m);
      this.pushOutline(lines, this.v.x, this.v.z);
      const glyph = glyphFor(tile);
      const mesh = glyph ? this.glyphMeshes.get(glyph) : undefined;
      if (glyph && mesh) {
        const i = counts.get(glyph) ?? 0;
        counts.set(glyph, i + 1);
        const turn = ((tileHash(tile.col, tile.row, 4) % 30) - 15) * (Math.PI / 180);
        this.q.setFromAxisAngle(this.up, turn);
        this.v.y = HEX_TOP + 0.004;
        this.m.compose(this.v, this.q, this.one);
        mesh.setMatrixAt(i, this.m);
      }
    }
    this.hexes.count = n;
    this.hexes.instanceMatrix.needsUpdate = true;
    this.glyphMeshes.forEach((mesh, name) => {
      mesh.count = counts.get(name) ?? 0;
      mesh.instanceMatrix.needsUpdate = true;
    });
    this.outlines.geometry.dispose();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(lines, 3));
    this.outlines.geometry = geo;
  }

  private pushOutline(out: number[], x: number, z: number): void {
    for (let i = 0; i < 6; i++) {
      const a = hexCorner(i, HEX_R * 0.97);
      const b = hexCorner(i + 1, HEX_R * 0.97);
      out.push(x + a.x, HEX_TOP + 0.002, z + a.y, x + b.x, HEX_TOP + 0.002, z + b.y);
    }
  }

  dispose(): void {
    this.hexes.geometry.dispose();
    this.hexes.dispose();
    this.hexMaterial.dispose();
    this.sheet.geometry.dispose();
    (this.sheet.material as THREE.Material).dispose();
    this.outlines.geometry.dispose();
    (this.outlines.material as THREE.Material).dispose();
    this.compass?.geometry.dispose();
    this.glyphMeshes.forEach((m) => {
      m.geometry.dispose();
      m.dispose();
    });
    this.glyphMaterials.forEach((m) => m.dispose());
  }
}
