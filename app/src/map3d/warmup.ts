// Compiles every shader the map can need (tile materials for each realm, banners, standards, badges, borders and
// every effect) and uploads their textures before the first frame, so the first battle, pillage or age-up does not
// stall while a program links. The proxies sit under the parchment sheet for one render and are then removed.

import * as THREE from "three";
import type { SceneParts } from "./scene";

export function prewarm(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, p: SceneParts, colors: string[]): void {
  const warm = new THREE.Group();
  const proxy = new THREE.BoxGeometry(0.02, 0.02, 0.02);
  const proxies: THREE.InstancedMesh[] = [];
  for (const mat of p.tiles.warmMaterials(colors)) {
    const mesh = new THREE.InstancedMesh(proxy, mat, 1);
    mesh.setMatrixAt(0, new THREE.Matrix4());
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    proxies.push(mesh);
    warm.add(mesh);
  }
  const fxObjects = p.fx.warmObjects();
  const shared = [...p.armies.warmObjects(colors), ...p.capitals.warmObjects(colors), ...p.features.warmObjects()];
  [...fxObjects, ...shared].forEach((o) => warm.add(o));
  warm.traverse((o) => (o.frustumCulled = false));
  warm.position.set(0, -0.5, 0);
  warm.scale.setScalar(0.05);
  p.borders.warmUp();
  scene.add(warm);
  try {
    renderer.compile(scene, camera);
    renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);
  } finally {
    scene.remove(warm);
    proxies.forEach((m) => m.dispose());
    proxy.dispose();
    for (const o of fxObjects) ((o as THREE.Mesh).material as THREE.Material).dispose();
  }
}
