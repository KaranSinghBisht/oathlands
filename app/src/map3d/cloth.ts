// The swallow-tail banner cloth used by army banners and capital standards, waving in a vertex shader. Every cloth
// material shares one program; colours are plain material colours.

import * as THREE from "three";

export function clothGeometry(scale = 1): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.lineTo(0.36, 0);
  s.lineTo(0.29, -0.13);
  s.lineTo(0.36, -0.26);
  s.lineTo(0, -0.26);
  s.closePath();
  const g = new THREE.ShapeGeometry(s, 6);
  g.translate(0.02, 0.8, 0);
  if (scale !== 1) g.scale(scale, scale, scale);
  return g;
}

export function wavingMaterial(color: string, time: { value: number }): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.75, side: THREE.DoubleSide });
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
  mat.customProgramCacheKey = () => "waving-cloth-v1";
  return mat;
}
