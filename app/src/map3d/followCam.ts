// Follow-camera easing. The pan scale matches CameraRig's drag, so the safe-area shift and a pointer drag
// are the same frame: +x moves the picture left, +z moves it up.

import * as THREE from "three";

export const CAMERA_TILT = THREE.MathUtils.degToRad(52);
const EASE_MS = 800;
const HOLD_MS = 3000;
const STEER_MS = 4500;

/** Moves the look point so a focus at canvas centre lands in the left 70% × top 80%. */
export function shiftToSafe(
  look: THREE.Vector3,
  distance: number,
  fov: number,
  width: number,
  height: number,
): void {
  const perPx = (2 * distance * Math.tan(THREE.MathUtils.degToRad(fov / 2))) / height;
  look.x += 0.15 * width * perPx;
  look.z += (0.1 * height * perPx) / Math.sin(CAMERA_TILT);
}

export function placeCamera(camera: THREE.PerspectiveCamera, focus: THREE.Vector3, distance: number): void {
  const tilt = CAMERA_TILT;
  camera.position.set(focus.x, focus.y + Math.sin(tilt) * distance, focus.z + Math.cos(tilt) * distance);
  camera.lookAt(focus);
}

function smooth(k: number): number {
  return k * k * (3 - 2 * k);
}

/** Eases between a realm frame and an event shot, and freezes while the viewer steers. */
export class FollowCam {
  enabled = false;
  stream = false;
  steeredAt = -Infinity;
  private mode: "free" | "shot" | "frame" = "free";
  private elapsed = 0;
  private last = 0;
  private rejoin = 0;
  private holdSent = false;
  private frozen = false;
  private haveFrame = false;
  private easeFrom = new THREE.Vector3();
  private easeDist = 20;
  private shot = new THREE.Vector3();
  private shotDist = 20;
  private frame = new THREE.Vector3();
  private frameDist = 20;
  private onHold: () => void = () => {};

  setHold(fn: () => void): void {
    this.onHold = fn;
  }

  /** True when the caller should fit the overview again. */
  setStream(on: boolean): boolean {
    if (this.stream === on) return false;
    this.stream = on;
    return !this.enabled;
  }

  setEnabled(on: boolean, target: THREE.Vector3, dist: number): void {
    if (this.enabled === on) return;
    this.enabled = on;
    this.snap(target, dist);
    this.rejoin = 0;
    this.mode = on ? "frame" : "free";
  }

  setFrame(x: number, z: number, dist: number): void {
    this.frame.set(x, 0, z);
    this.frameDist = dist;
    this.haveFrame = true;
  }

  startShot(x: number, z: number, dist: number, from: THREE.Vector3, fromDist: number): void {
    this.shot.set(x, 0, z);
    this.shotDist = dist;
    this.snap(from, fromDist);
    this.holdSent = false;
    this.rejoin = 0;
    this.mode = "shot";
  }

  rest(from: THREE.Vector3, fromDist: number): void {
    this.snap(from, fromDist);
    this.rejoin = 0;
    this.mode = "frame";
  }

  steering(now: number, dragging: boolean): boolean {
    return dragging || now - this.steeredAt < STEER_MS;
  }

  /** Writes this frame's focus into `out` and returns the distance. May call the hold handler. */
  step(now: number, dragging: boolean, reduced: boolean, target: THREE.Vector3, distance: number, out: THREE.Vector3): number {
    const dt = this.last === 0 ? 0 : Math.min(250, now - this.last);
    this.last = now;
    if (this.steering(now, dragging)) return this.freeze(target, distance, out);
    this.unfreeze(target, distance, reduced);
    if (this.mode === "shot") return this.stepShot(dt, reduced, target, out);
    return this.stepFrame(dt, reduced, target, distance, out);
  }

  private snap(from: THREE.Vector3, dist: number): void {
    this.easeFrom.copy(from);
    this.easeDist = dist;
    this.elapsed = 0;
  }

  private freeze(target: THREE.Vector3, distance: number, out: THREE.Vector3): number {
    this.frozen = true;
    out.copy(target);
    return distance;
  }

  private unfreeze(target: THREE.Vector3, distance: number, reduced: boolean): void {
    if (!this.frozen) return;
    this.frozen = false;
    this.easeFrom.copy(target);
    this.easeDist = distance;
    this.rejoin = reduced ? 0 : EASE_MS;
  }

  private stepShot(dt: number, reduced: boolean, target: THREE.Vector3, out: THREE.Vector3): number {
    if (this.rejoin > 0) {
      this.rejoin = Math.max(0, this.rejoin - dt);
      const k = 1 - this.rejoin / EASE_MS;
      return this.blend(this.shot, this.shotDist, smooth(k), target, out);
    }
    const dur = reduced ? 0 : EASE_MS;
    this.elapsed += dt;
    const k = dur === 0 ? 1 : Math.min(1, this.elapsed / dur);
    const dist = this.blend(this.shot, this.shotDist, smooth(k), target, out);
    if (!this.holdSent && this.elapsed >= dur + HOLD_MS) {
      this.holdSent = true;
      this.onHold();
    }
    return dist;
  }

  private stepFrame(dt: number, reduced: boolean, target: THREE.Vector3, distance: number, out: THREE.Vector3): number {
    if (!this.haveFrame) {
      out.copy(target);
      return distance;
    }
    const dur = reduced ? 0 : EASE_MS;
    if (this.rejoin > 0 || this.elapsed < dur) return this.easeFrame(dt, dur, target, out);
    const k = reduced ? 1 : 0.08;
    out.copy(target).lerp(this.frame, k);
    const dist = distance + (this.frameDist - distance) * k;
    target.copy(out);
    return dist;
  }

  private easeFrame(dt: number, dur: number, target: THREE.Vector3, out: THREE.Vector3): number {
    if (this.rejoin > 0) this.rejoin = Math.max(0, this.rejoin - dt);
    else this.elapsed += dt;
    const k = dur === 0 ? 1 : this.rejoin > 0 ? 1 - this.rejoin / EASE_MS : Math.min(1, this.elapsed / dur);
    return this.blend(this.frame, this.frameDist, smooth(k), target, out);
  }

  private blend(goal: THREE.Vector3, goalDist: number, k: number, target: THREE.Vector3, out: THREE.Vector3): number {
    out.copy(this.easeFrom).lerp(goal, k);
    const dist = this.easeDist + (goalDist - this.easeDist) * k;
    target.copy(out);
    return dist;
  }
}
