// Realm tint for owned land: the kit's colours are blended toward the realm colour, strongest on the ground and
// fading with height so trees, hills and roofs keep their shapes. Every tinted material shares one shader program;
// only the uniforms differ, so a new realm appearing never compiles a shader mid-match.

import * as THREE from "three";

const GROUND_Y = 0.22;
const FADE_TOP = 0.62;

export interface TintOptions {
  /** Blend toward the realm colour at ground level, 0–1. */
  amount: number;
  /** Extra light in the realm colour, so owned land reads even in shade. */
  glow: number;
}

/** Very dark realm colours are lifted, or their land would read as shadow. */
function tintColor(hex: string): THREE.Color {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  if (hsl.l < 0.5) c.setHSL(hsl.h, Math.min(1, hsl.s * 1.15), 0.52);
  return c;
}

export function applyRealmTint(mat: THREE.MeshStandardMaterial, color: string, opts: TintOptions): void {
  const uniforms = {
    uRealm: { value: tintColor(color) },
    uAmount: { value: opts.amount },
    uGlow: { value: opts.glow },
  };
  mat.userData.tint = uniforms;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `varying float vTintY;\n${shader.vertexShader}`.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
#ifdef USE_INSTANCING
  vTintY = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).y;
#else
  vTintY = (modelMatrix * vec4(transformed, 1.0)).y;
#endif`,
    );
    shader.fragmentShader = `uniform vec3 uRealm;\nuniform float uAmount;\nuniform float uGlow;\nvarying float vTintY;\n${shader.fragmentShader}`
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
float tintFall = 1.0 - smoothstep(${GROUND_Y.toFixed(3)}, ${FADE_TOP.toFixed(3)}, vTintY);
float tintLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
vec3 tinted = uRealm * (0.42 + tintLum * 1.25);
diffuseColor.rgb = mix(diffuseColor.rgb, tinted, uAmount * (0.4 + 0.6 * tintFall));`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
totalEmissiveRadiance += uRealm * uGlow * tintFall;`,
      );
  };
  mat.customProgramCacheKey = () => "realm-tint-v1";
}
