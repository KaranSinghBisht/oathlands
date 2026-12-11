// Camera: low-FOV perspective tilted about 50 degrees. Fits the map on load, drag pans, wheel zooms, and after
// 10 seconds untouched it drifts slowly. Big events nudge the view toward their tile when nobody is steering.
// Follow mode eases to an event, then back to the realm's land. Stream layout shifts the look point so the
// focus sits in the safe area (see followCam.ts).

import * as THREE from "three";
import { CAMERA_TILT, FollowCam, placeCamera, shiftToSafe } from "./followCam";
import type { Layout } from "./layout";

const IDLE_MS = 10_000;

export class CameraRig {
  readonly camera = new THREE.PerspectiveCamera(28, 1, 0.5, 200);
  private target = new THREE.Vector3();
  private home = new THREE.Vector3();
  private distance = 20;
  private fitDistance = 20;
  private lastInput = performance.now();
  private dragging: { x: number; y: number; id: number } | null = null;
  private shakeStart = -Infinity;
  private nudge = new THREE.Vector3();
  private nudgeGoal = new THREE.Vector3();
  private nudgeUntil = 0;
  private width = 1;
  private height = 1;
  private readonly zero = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly aim = new THREE.Vector3();
  private readonly proj = new THREE.Vector3();
  private readonly corners: THREE.Vector3[];
  private readonly follow = new FollowCam();

  constructor(
    private layout: Layout,
    private dom: HTMLElement,
    private reducedMotion: boolean,
  ) {
    const { width: w, depth: d } = layout;
    this.corners = [
      new THREE.Vector3(-w / 2 - 0.4, 0, -d / 2 - 0.6),
      new THREE.Vector3(w / 2 + 0.4, 0, -d / 2 - 0.6),
      new THREE.Vector3(-w / 2 - 0.4, 0, d / 2 + 0.3),
      new THREE.Vector3(w / 2 + 0.4, 0, d / 2 + 0.3),
      new THREE.Vector3(0, 1.4, -d / 2),
    ];
    dom.addEventListener("pointerdown", this.onDown);
    window.addEventListener("pointermove", this.onMove);
    window.addEventListener("pointerup", this.onUp);
    window.addEventListener("pointercancel", this.onUp);
    dom.addEventListener("wheel", this.onWheel, { passive: false });
  }

  get fitSpan(): number {
    return this.fitDistance;
  }

  get steering(): boolean {
    return this.follow.steering(performance.now(), this.dragging !== null);
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    if (!this.follow.enabled) {
      this.fit();
      return;
    }
    const x = this.target.x;
    const z = this.target.z;
    const dist = this.distance;
    this.fit(false);
    this.target.set(x, 0, z);
    this.distance = dist;
    this.place(this.target, dist);
  }

  setStream(on: boolean): void {
    if (this.follow.setStream(on) && this.width > 1) this.fit();
  }

  setFollowEnabled(on: boolean): void {
    const was = this.follow.enabled;
    this.follow.setEnabled(on, this.target, this.distance);
    if (was && !on) this.nudgeUntil = 0;
  }

  setHoldHandler(fn: () => void): void {
    this.follow.setHold(fn);
  }

  setFrame(x: number, z: number, dist: number): void {
    this.follow.setFrame(x, z, dist);
  }

  startShot(x: number, z: number, dist: number): void {
    this.follow.startShot(x, z, dist, this.target, this.distance);
  }

  rest(): void {
    this.follow.rest(this.target, this.distance);
  }

  /** Finds the distance at which the whole map fills the view. `apply` false only records that distance. */
  fit(apply = true): void {
    this.home.set(0, 0, 0.35);
    let lo = 4;
    let hi = 120;
    for (let i = 0; i < 26; i++) {
      const mid = (lo + hi) / 2;
      this.place(this.home, mid);
      this.camera.updateMatrixWorld(true);
      const fits = this.corners.every((c) =>
        this.inView(this.proj.copy(c).project(this.camera)),
      );
      if (fits) hi = mid;
      else lo = mid;
    }
    this.fitDistance = hi;
    if (!apply) return;
    this.distance = hi;
    this.target.copy(this.home);
    this.place(this.target, this.distance);
  }

  private inView(p: THREE.Vector3): boolean {
    if (!this.follow.stream)
      return Math.abs(p.x) <= 0.99 && Math.abs(p.y) <= 0.97;
    return p.x >= -0.98 && p.x <= 0.38 && p.y >= -0.56 && p.y <= 0.96;
  }

  private place(focus: THREE.Vector3, distance: number): void {
    this.aim.copy(focus);
    if (this.follow.stream)
      shiftToSafe(this.aim, distance, this.camera.fov, this.width, this.height);
    placeCamera(this.camera, this.aim, distance);
  }

  private onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    this.dragging = { x: e.clientX, y: e.clientY, id: e.pointerId };
    this.lastInput = performance.now();
  };

  private onMove = (e: PointerEvent) => {
    if (!this.dragging || e.pointerId !== this.dragging.id) return;
    const perPx =
      (2 *
        this.distance *
        Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) /
      this.height;
    this.target.x -= (e.clientX - this.dragging.x) * perPx;
    this.target.z -=
      ((e.clientY - this.dragging.y) * perPx) / Math.sin(CAMERA_TILT);
    this.dragging.x = e.clientX;
    this.dragging.y = e.clientY;
    this.clampTarget();
    this.lastInput = performance.now();
    this.follow.steeredAt = this.lastInput;
  };

  private onUp = (e: PointerEvent) => {
    if (this.dragging && e.pointerId === this.dragging.id) this.dragging = null;
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const factor = Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * 0.004);
    this.distance = THREE.MathUtils.clamp(
      this.distance * factor,
      this.fitDistance * 0.32,
      this.fitDistance * 1.25,
    );
    this.lastInput = performance.now();
    this.follow.steeredAt = this.lastInput;
  };

  private clampTarget(): void {
    const { width: w, depth: d } = this.layout;
    this.target.x = THREE.MathUtils.clamp(this.target.x, -w / 2, w / 2);
    this.target.z = THREE.MathUtils.clamp(this.target.z, -d / 2, d / 2 + 0.5);
  }

  shake(now: number): void {
    if (!this.reducedMotion) this.shakeStart = now;
  }

  /** Eases the view a little toward a point of interest, only while the viewer is not steering. */
  lookToward(point: THREE.Vector3, now: number): void {
    if (
      this.follow.enabled ||
      this.reducedMotion ||
      now - this.lastInput < IDLE_MS
    )
      return;
    this.nudgeGoal.set(point.x * 0.35, 0, point.z * 0.35);
    this.nudgeUntil = now + 4500;
  }

  tick(now: number): void {
    if (this.follow.enabled) this.tickFollow(now);
    else this.tickFree(now);
  }

  private tickFollow(now: number): void {
    this.distance = this.follow.step(
      now,
      this.dragging !== null,
      this.reducedMotion,
      this.target,
      this.distance,
      this.look,
    );
    this.applyShake(now, this.look);
    this.place(this.look, this.distance);
  }

  private tickFree(now: number): void {
    const idle = now - this.lastInput > IDLE_MS && !this.dragging;
    this.nudge.lerp(now < this.nudgeUntil ? this.nudgeGoal : this.zero, 0.02);
    const look = this.look.copy(this.target);
    let dist = this.distance;
    if (idle && !this.reducedMotion) {
      const t = (now - this.lastInput - IDLE_MS) / 1000;
      const ramp = Math.min(1, t / 6);
      look.x += Math.sin(t * 0.07) * this.layout.width * 0.07 * ramp;
      look.z += Math.sin(t * 0.05 + 1.3) * this.layout.depth * 0.05 * ramp;
      dist *= 1 - 0.07 * ramp * (0.5 + 0.5 * Math.sin(t * 0.09));
      this.target.lerp(this.home, 0.004);
      this.distance += (this.fitDistance - this.distance) * 0.004;
    }
    look.add(this.nudge);
    this.applyShake(now, look);
    this.place(look, dist);
  }

  private applyShake(now: number, look: THREE.Vector3): void {
    const sk = (now - this.shakeStart) / 450;
    if (sk < 0 || sk >= 1) return;
    look.x += Math.sin(sk * 70) * 0.06 * (1 - sk);
    look.z += Math.cos(sk * 53) * 0.04 * (1 - sk);
  }

  dispose(): void {
    this.dom.removeEventListener("pointerdown", this.onDown);
    window.removeEventListener("pointermove", this.onMove);
    window.removeEventListener("pointerup", this.onUp);
    window.removeEventListener("pointercancel", this.onUp);
    this.dom.removeEventListener("wheel", this.onWheel);
  }
}
