// HTML labels pinned to 3D anchors. Text is always set with textContent; nothing from the API becomes markup.

import * as THREE from "three";
import { ICONS, type IconName } from "../ui/icons";

interface Entry {
  el: HTMLElement;
  anchor: THREE.Vector3;
  removing: number | null;
}

export class LabelLayer {
  readonly root: HTMLDivElement;
  private entries = new Map<string, Entry>();
  private readonly v = new THREE.Vector3();

  constructor(parent: HTMLElement) {
    this.root = document.createElement("div");
    this.root.className = "map-labels";
    parent.appendChild(this.root);
  }

  has(key: string): boolean {
    const e = this.entries.get(key);
    return !!e && e.removing === null;
  }

  get(key: string): HTMLElement | undefined {
    return this.entries.get(key)?.el;
  }

  /** Adds a label, or returns the existing one so the caller can update it. */
  upsert(key: string, anchor: THREE.Vector3, build: () => HTMLElement): HTMLElement {
    const existing = this.entries.get(key);
    if (existing) {
      existing.anchor = anchor;
      if (existing.removing !== null) {
        existing.removing = null;
        existing.el.classList.remove("is-leaving");
      }
      return existing.el;
    }
    const el = build();
    this.root.appendChild(el);
    this.entries.set(key, { el, anchor, removing: null });
    return el;
  }

  remove(key: string, now: number, fadeMs = 300): void {
    const e = this.entries.get(key);
    if (!e || e.removing !== null) return;
    e.removing = now + fadeMs;
    e.el.classList.add("is-leaving");
  }

  /** Removes every label with the given prefix whose key is not in `keep`. */
  prune(prefix: string, keep: Set<string>, now: number): void {
    for (const key of this.entries.keys()) {
      if (key.startsWith(prefix) && !keep.has(key)) this.remove(key, now);
    }
  }

  project(camera: THREE.Camera, width: number, height: number, now: number): void {
    for (const [key, e] of this.entries) {
      if (e.removing !== null && now >= e.removing) {
        e.el.remove();
        this.entries.delete(key);
        continue;
      }
      this.v.copy(e.anchor).project(camera);
      const off = this.v.z > 1 || this.v.x < -1.2 || this.v.x > 1.2 || this.v.y < -1.2 || this.v.y > 1.3;
      if (off) {
        e.el.style.visibility = "hidden";
        continue;
      }
      const x = ((this.v.x + 1) / 2) * width;
      const y = ((1 - this.v.y) / 2) * height;
      e.el.style.visibility = "";
      e.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      e.el.style.zIndex = String(Math.round((1 - this.v.z) * 10000));
    }
  }

  clear(): void {
    this.entries.forEach((e) => e.el.remove());
    this.entries.clear();
  }

  dispose(): void {
    this.clear();
    this.root.remove();
  }
}

export function el(tag: string, className: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function iconEl(name: IconName, className = "ico"): HTMLElement {
  const node = el("span", className);
  node.style.setProperty("--ico", `url("${ICONS[name]}")`);
  return node;
}
