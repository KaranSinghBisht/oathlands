// Short-lived map effects: expanding rings, light columns, smoke puffs, spark bursts and flashes. Each effect owns
// its objects and removes them when its time is up.

import * as THREE from "three";

interface Effect {
  start: number;
  duration: number;
  objects: THREE.Object3D[];
  step: (k: number) => void;
  dispose: () => void;
}

const ringGeo = new THREE.RingGeometry(0.82, 1, 48).rotateX(-Math.PI / 2);
const puffGeo = new THREE.IcosahedronGeometry(0.12, 0);
const columnGeo = new THREE.CylinderGeometry(0.42, 0.5, 2.4, 6, 1, true).translate(0, 1.2, 0);
const sparkGeo = new THREE.OctahedronGeometry(0.035, 0);

function glowMaterial(color: string, doubleSide: boolean): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    side: doubleSide ? THREE.DoubleSide : THREE.FrontSide,
  });
}

function smokeMaterial(color: string): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, transparent: true, depthWrite: false, roughness: 1, flatShading: true });
}

export class FxLayer {
  readonly group = new THREE.Group();
  private effects: Effect[] = [];
  // A fixed pool: adding lights at run time would recompile every material.
  private lights: THREE.PointLight[] = [];
  private nextLight = 0;

  constructor(private reducedMotion: boolean) {
    for (let i = 0; i < 3; i++) {
      const light = new THREE.PointLight("#ffffff", 0, 4, 1.6);
      this.lights.push(light);
      this.group.add(light);
    }
  }

  /** One object per effect material, so their shaders compile at load and the first battle doesn't stall. */
  warmObjects(): THREE.Object3D[] {
    return [
      new THREE.Mesh(ringGeo, glowMaterial("#ffffff", true)),
      new THREE.Mesh(columnGeo, glowMaterial("#ffffff", true)),
      new THREE.Mesh(sparkGeo, glowMaterial("#ffffff", false)),
      new THREE.Mesh(puffGeo, smokeMaterial("#6d6660")),
    ];
  }

  private borrowLight(pos: THREE.Vector3, color: string, lift: number): THREE.PointLight {
    const light = this.lights[this.nextLight++ % this.lights.length];
    light.color.set(color);
    light.position.copy(pos).setY(pos.y + lift);
    return light;
  }

  private add(e: Omit<Effect, "start">, delay: number, now: number): void {
    e.objects.forEach((o) => {
      o.visible = false;
      this.group.add(o);
    });
    this.effects.push({ ...e, start: now + delay });
  }

  ring(pos: THREE.Vector3, color: string, now: number, o: { radius?: number; ms?: number; delay?: number; opacity?: number } = {}): void {
    const mat = glowMaterial(color, true);
    const mesh = new THREE.Mesh(ringGeo, mat);
    mesh.position.copy(pos);
    const radius = o.radius ?? 1.2;
    const peak = o.opacity ?? 0.9;
    this.add({
      duration: this.reducedMotion ? 400 : o.ms ?? 1100,
      objects: [mesh],
      step: (k) => {
        mesh.scale.setScalar(0.15 + radius * easeOut(k));
        mat.opacity = peak * (1 - k);
      },
      dispose: () => mat.dispose(),
    }, o.delay ?? 0, now);
  }

  column(pos: THREE.Vector3, color: string, now: number, ms = 1500): void {
    const mat = glowMaterial(color, true);
    const mesh = new THREE.Mesh(columnGeo, mat);
    mesh.position.copy(pos);
    this.add({
      duration: ms,
      objects: [mesh],
      step: (k) => {
        mat.opacity = 0.55 * Math.sin(Math.PI * Math.min(1, k * 1.3));
        mesh.scale.set(1 - k * 0.3, 0.3 + easeOut(k) * 0.9, 1 - k * 0.3);
      },
      dispose: () => mat.dispose(),
    }, 0, now);
  }

  smoke(pos: THREE.Vector3, now: number, count = 9): void {
    for (let i = 0; i < count; i++) {
      const mat = smokeMaterial(i % 3 === 0 ? "#3b3532" : "#6d6660");
      const mesh = new THREE.Mesh(puffGeo, mat);
      const dx = (Math.random() - 0.5) * 0.35;
      const dz = (Math.random() - 0.5) * 0.35;
      const drift = 0.25 + Math.random() * 0.3;
      mesh.rotation.set(Math.random() * 3, Math.random() * 3, 0);
      this.add({
        duration: this.reducedMotion ? 900 : 2600,
        objects: [mesh],
        step: (k) => {
          mesh.position.set(pos.x + dx + k * drift, pos.y + 0.1 + k * 1.3, pos.z + dz - k * 0.2);
          mesh.scale.setScalar(0.6 + k * 2.2);
          mat.opacity = 0.85 * (1 - k);
        },
        dispose: () => mat.dispose(),
      }, i * 140, now);
    }
    const ember = this.borrowLight(pos, "#ff7a2a", 0.3);
    this.add({
      duration: 1800,
      objects: [],
      step: (k) => (ember.intensity = 2.5 * (1 - k) * (0.7 + 0.3 * Math.sin(k * 40))),
      dispose: () => (ember.intensity = 0),
    }, 0, now);
  }

  sparks(pos: THREE.Vector3, color: string, now: number, count = 16): void {
    const mat = glowMaterial(color, false);
    const meshes: THREE.Mesh[] = [];
    const vel: THREE.Vector3[] = [];
    for (let i = 0; i < count; i++) {
      meshes.push(new THREE.Mesh(sparkGeo, mat));
      const a = (i / count) * Math.PI * 2;
      vel.push(new THREE.Vector3(Math.cos(a) * (0.6 + Math.random() * 0.6), 1.2 + Math.random() * 1.2, Math.sin(a) * (0.6 + Math.random() * 0.6)));
    }
    this.add({
      duration: 900,
      objects: meshes,
      step: (k) => {
        meshes.forEach((m, i) => {
          const v = vel[i];
          m.position.set(pos.x + v.x * k, pos.y + 0.3 + v.y * k - 2.2 * k * k, pos.z + v.z * k);
        });
        mat.opacity = 1 - k;
      },
      dispose: () => mat.dispose(),
    }, 0, now);
  }

  flash(pos: THREE.Vector3, color: string, now: number, power = 6): void {
    const light = this.borrowLight(pos, color, 0.6);
    this.add({
      duration: 650,
      objects: [],
      step: (k) => (light.intensity = power * Math.pow(1 - k, 2)),
      dispose: () => (light.intensity = 0),
    }, 0, now);
  }

  tick(now: number): boolean {
    if (this.effects.length === 0) return false;
    let i = 0;
    while (i < this.effects.length) {
      const e = this.effects[i];
      const k = (now - e.start) / e.duration;
      if (k < 0) {
        i += 1;
        continue;
      }
      if (k >= 1) {
        for (let j = 0; j < e.objects.length; j++) this.group.remove(e.objects[j]);
        e.dispose();
        this.effects[i] = this.effects[this.effects.length - 1];
        this.effects.pop();
        continue;
      }
      for (let j = 0; j < e.objects.length; j++) e.objects[j].visible = true;
      e.step(k);
      i += 1;
    }
    return true;
  }

  dispose(): void {
    this.effects.forEach((e) => {
      e.objects.forEach((o) => this.group.remove(o));
      e.dispose();
    });
    this.effects = [];
    this.lights.forEach((l) => l.dispose());
  }
}

function easeOut(k: number): number {
  return 1 - Math.pow(1 - k, 3);
}
