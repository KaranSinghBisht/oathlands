// Loads every Hexagon Kit model once, merges each into one BufferGeometry, and builds the shared materials: the
// base colour map, one recoloured copy per realm (roof cell repainted), parchment, and the ink glyphs.

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export const MODEL_NAMES = [
  "grass", "grass-forest", "grass-hill", "stone-hill", "sand", "sand-rocks", "sand-desert", "stone-mountain",
  "stone-rocks", "water", "water-rocks", "water-island", "building-house", "building-cabin", "building-village",
  "building-castle", "building-walls", "building-farm", "building-sheep", "building-mill", "dirt-lumber",
  "building-mine", "building-tower", "building-market", "building-wizard-tower", "building-archery", "building-port",
  "building-dock", "building-watermill", "unit-mansion", "unit-tower", "building-smelter", "bridge",
] as const;
export type ModelName = (typeof MODEL_NAMES)[number];

export const GLYPHS = ["treePines", "rocksMountain", "lake", "ruins", "compass"] as const;
export type GlyphName = (typeof GLYPHS)[number];

export interface MapAssets {
  geometry: Map<ModelName, THREE.BufferGeometry>;
  baseMaterial: THREE.MeshStandardMaterial;
  realmMaterial: (color: string) => THREE.MeshStandardMaterial;
  parchment: THREE.Texture;
  glyphs: Map<GlyphName, THREE.Texture>;
  dispose: () => void;
}

const BASE = "/assets";
// Roof cell of the kit's colour map (column 1 of the bottom row; 32 px wide, 128 px tall in a 512 px map).
const ROOF = { x: 32, y: 384, w: 32, h: 128 };
// Dressed-stone cell (column 11 of the bottom row): castles, walls and towers. Blended, not replaced.
const STONE = { x: 352, y: 384, w: 32, h: 128 };

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load ${url}`));
    img.src = url;
  });
}

function colormapTexture(source: CanvasImageSource | HTMLCanvasElement): THREE.Texture {
  const tex = new THREE.Texture(source as HTMLImageElement);
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function shade(hex: string, amount: number): string {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  c.setHSL(hsl.h, Math.min(1, hsl.s * 1.05), Math.max(0, Math.min(1, hsl.l + amount)));
  return `#${c.getHexString()}`;
}

function recolouredMap(img: HTMLImageElement, color: string): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is not available");
  ctx.drawImage(img, 0, 0);
  const scale = img.width / 512;
  const g = ctx.createLinearGradient(0, ROOF.y * scale, 0, (ROOF.y + ROOF.h) * scale);
  g.addColorStop(0, shade(color, 0.1));
  g.addColorStop(1, shade(color, -0.14));
  ctx.fillStyle = g;
  ctx.fillRect(ROOF.x * scale, ROOF.y * scale, ROOF.w * scale, ROOF.h * scale);
  ctx.globalAlpha = 0.38;
  ctx.globalCompositeOperation = "color";
  ctx.fillStyle = color;
  ctx.fillRect(STONE.x * scale, STONE.y * scale, STONE.w * scale, STONE.h * scale);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  return colormapTexture(canvas);
}

function mergedGeometry(root: THREE.Object3D): THREE.BufferGeometry {
  root.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const g = mesh.geometry.clone();
    g.applyMatrix4(mesh.matrixWorld);
    for (const name of Object.keys(g.attributes)) {
      if (!["position", "normal", "uv"].includes(name)) g.deleteAttribute(name);
    }
    parts.push(g.index ? g.toNonIndexed() : g);
  });
  if (parts.length === 1) return parts[0];
  const merged = mergeGeometries(parts, false);
  if (!merged) throw new Error("Could not merge model parts");
  return merged;
}

async function loadModels(): Promise<Map<ModelName, THREE.BufferGeometry>> {
  const loader = new GLTFLoader();
  const entries = await Promise.all(
    MODEL_NAMES.map(async (name) => {
      const gltf = await loader.loadAsync(`${BASE}/models/${name}.glb`);
      return [name, mergedGeometry(gltf.scene)] as const;
    }),
  );
  return new Map(entries);
}

function loadTexture(url: string, repeat: boolean): Promise<THREE.Texture> {
  return new THREE.TextureLoader().loadAsync(url).then((tex) => {
    tex.colorSpace = THREE.SRGBColorSpace;
    if (repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    return tex;
  });
}

function material(map: THREE.Texture): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ map, roughness: 0.92, metalness: 0 });
}

export async function loadMapAssets(): Promise<MapAssets> {
  const [geometry, colormap, parchment, glyphList] = await Promise.all([
    loadModels(),
    loadImage(`${BASE}/models/Textures/colormap.png`),
    loadTexture(`${BASE}/carto/parchmentBasic.png`, true),
    Promise.all(GLYPHS.map((g) => loadTexture(`${BASE}/carto/${g}.png`, false).then((t) => [g, t] as const))),
  ]);
  const baseMaterial = material(colormapTexture(colormap));
  const realmCache = new Map<string, THREE.MeshStandardMaterial>();
  const realmMaterial = (color: string) => {
    let m = realmCache.get(color);
    if (!m) {
      m = material(recolouredMap(colormap, color));
      realmCache.set(color, m);
    }
    return m;
  };
  const glyphs = new Map(glyphList);
  const dispose = () => {
    geometry.forEach((g) => g.dispose());
    baseMaterial.map?.dispose();
    baseMaterial.dispose();
    realmCache.forEach((m) => {
      m.map?.dispose();
      m.dispose();
    });
    parchment.dispose();
    glyphs.forEach((t) => t.dispose());
  };
  return { geometry, baseMaterial, realmMaterial, parchment, glyphs, dispose };
}
