// Badges floating over explored rare resource nodes (six kinds, coloured with an icon) and ruins (the Cartography
// ruins glyph on parchment). Sprites, one material per kind; they bob gently.

import * as THREE from "three";
import type { Feature, Tile } from "../data/types";
import type { MapAssets } from "./assets";
import type { Layout } from "./layout";
import { surfaceHeight } from "./models";

const SIZE = 0.44;
const LIFT = 0.55;

interface Badge {
  sprite: THREE.Sprite;
  baseY: number;
  phase: number;
}

export class FeatureLayer {
  readonly group = new THREE.Group();
  private materials = new Map<Feature, THREE.SpriteMaterial>();
  private badges = new Map<string, Badge>();

  constructor(assets: MapAssets, private layout: Layout) {
    assets.badges.forEach((tex, feature) => {
      this.materials.set(feature, new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false }));
    });
  }

  warmObjects(): THREE.Object3D[] {
    return [...this.materials.values()].map((m) => new THREE.Sprite(m));
  }

  update(tiles: Tile[], visible: (t: Tile) => boolean): void {
    const keep = new Set<string>();
    for (const tile of tiles) {
      const mat = this.materials.get(tile.feature);
      if (!mat || !visible(tile)) continue;
      const key = `${tile.id}:${tile.feature}`;
      keep.add(key);
      if (this.badges.has(key)) continue;
      const sprite = new THREE.Sprite(mat);
      sprite.scale.setScalar(SIZE);
      sprite.renderOrder = 6;
      const baseY = surfaceHeight(tile) + LIFT;
      this.layout.at(tile.col, tile.row, baseY, sprite.position);
      sprite.position.z -= 0.08;
      this.group.add(sprite);
      this.badges.set(key, { sprite, baseY, phase: (tile.col * 7 + tile.row * 13) % 10 });
    }
    for (const [key, b] of this.badges) {
      if (keep.has(key)) continue;
      this.group.remove(b.sprite);
      this.badges.delete(key);
    }
  }

  tick(now: number): void {
    for (const b of this.badges.values()) b.sprite.position.y = b.baseY + Math.sin(now / 700 + b.phase) * 0.035;
  }

  dispose(): void {
    this.badges.clear();
    this.materials.forEach((m) => m.dispose());
  }
}
