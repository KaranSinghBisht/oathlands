// Camera: low-FOV perspective tilted about 50 degrees. Fits the map on load, drag pans, wheel zooms, and after
// 10 seconds untouched it drifts slowly. Big events nudge the view toward their tile when nobody is steering.

import * as THREE from "three";
import type { Layout } from "./layout";

const TILT = THREE.MathUtils.degToRad(52);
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

  constructor(private layout: Layout, private dom: HTMLElement, private reducedMotion: boolean) {
    dom.addEventListener("pointerdown", this.onDown);
    window.addEventListener("pointermove", this.onMove);
    window.addEventListener("pointerup", this.onUp);
    dom.addEventListener("wheel", this.onWheel, { passive: false });
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.fit();
  }

  /** Finds the distance at which the whole map (plus a margin for banners) fills the view. */
  fit(): void {
    const { width: w, depth: d } = this.layout;
    const corners = [
      new THREE.Vector3(-w / 2 - 0.4, 0, -d / 2 - 0.6), new THREE.Vector3(w / 2 + 0.4, 0, -d / 2 - 0.6),
      new THREE.Vector3(-w / 2 - 0.4, 0, d / 2 + 0.3), new THREE.Vector3(w / 2 + 0.4, 0, d / 2 + 0.3),
      new THREE.Vector3(0, 1.4, -d / 2),
    ];
    this.home.set(0, 0, 0.35);
    let lo = 4;
    let hi = 120;
    for (let i = 0; i < 26; i++) {
      const mid = (lo + hi) / 2;
      this.place(this.home, mid);
      this.camera.updateMatrixWorld(true);
      const fits = corners.every((c) => {
        const p = c.clone().project(this.camera);
        return Math.abs(p.x) <= 0.99 && Math.abs(p.y) <= 0.97;
      });
      if (fits) hi = mid;
      else lo = mid;
    }
    this.fitDistance = hi;
    this.distance = hi;
    this.target.copy(this.home);
    this.place(this.target, this.distance);
  }

  private place(target: THREE.Vector3, distance: number): void {
    this.camera.position.set(target.x, target.y + Math.sin(TILT) * distance, target.z + Math.cos(TILT) * distance);
    this.camera.lookAt(target);
  }

  private onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    this.dragging = { x: e.clientX, y: e.clientY, id: e.pointerId };
    this.lastInput = performance.now();
  };

  private onMove = (e: PointerEvent) => {
    if (!this.dragging || e.pointerId !== this.dragging.id) return;
    const perPx = (2 * this.distance * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) / this.height;
    this.target.x -= (e.clientX - this.dragging.x) * perPx;
    this.target.z -= ((e.clientY - this.dragging.y) * perPx) / Math.sin(TILT);
    this.dragging.x = e.clientX;
    this.dragging.y = e.clientY;
    this.clampTarget();
    this.lastInput = performance.now();
  };

  private onUp = (e: PointerEvent) => {
    if (this.dragging && e.pointerId === this.dragging.id) this.dragging = null;
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const factor = Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * 0.004);
    this.distance = THREE.MathUtils.clamp(this.distance * factor, this.fitDistance * 0.32, this.fitDistance * 1.25);
    this.lastInput = performance.now();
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
    if (this.reducedMotion || now - this.lastInput < IDLE_MS) return;
    this.nudgeGoal.set(point.x * 0.35, 0, point.z * 0.35);
    this.nudgeUntil = now + 4500;
  }

  tick(now: number): void {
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
    const sk = (now - this.shakeStart) / 450;
    if (sk >= 0 && sk < 1) {
      look.x += Math.sin(sk * 70) * 0.06 * (1 - sk);
      look.z += Math.cos(sk * 53) * 0.04 * (1 - sk);
    }
    this.place(look, dist);
  }

  dispose(): void {
    this.dom.removeEventListener("pointerdown", this.onDown);
    window.removeEventListener("pointermove", this.onMove);
    window.removeEventListener("pointerup", this.onUp);
    this.dom.removeEventListener("wheel", this.onWheel);
  }
}
