// What each event cue looks like on the 3D map.

import type * as THREE from "three";
import type { Cue } from "../effects/cues";
import { el } from "./labels";
import type { SceneParts } from "./scene";

const GOLD = "#ffd36b";
const FIRE = "#ff8a3a";

function callout(p: SceneParts, cue: Cue, pos: THREE.Vector3, text: string, color: string): void {
  const key = `callout:${cue.id}`;
  const anchor = pos.clone().setY(pos.y + 1.25);
  const node = p.labels.upsert(key, anchor, () => el("div", "lbl-callout", text));
  node.style.setProperty("--realm", color);
  window.setTimeout(() => p.labels.remove(key, performance.now(), 300), 2400);
}

function battle(p: SceneParts, cue: Cue, pos: THREE.Vector3, now: number): void {
  p.fx.flash(pos, "#ffc070", now, 9);
  p.fx.ring(pos, GOLD, now, { radius: 1.1, ms: 800 });
  p.fx.sparks(pos, FIRE, now, 18);
  p.armies.shakeNear(pos, now);
  p.rig.shake(now);
  p.rig.lookToward(pos, now);
  if (cue.numbers) callout(p, cue, pos, `${cue.numbers[0]} vs ${cue.numbers[1]}`, p.colorOf(cue.seat));
}

function capture(p: SceneParts, cue: Cue, pos: THREE.Vector3, now: number): void {
  const color = p.colorOf(cue.seat);
  p.fx.column(pos, color, now, 1800);
  p.fx.ring(pos, color, now, { radius: 2.4, ms: 1600 });
  p.fx.ring(pos, color, now, { radius: 1.6, ms: 1400, delay: 260 });
  p.fx.flash(pos, color, now, 10);
  p.rig.shake(now);
  p.rig.lookToward(pos, now);
  if (cue.capital) callout(p, cue, pos, "Capital taken", color);
}

function agePulse(p: SceneParts, cue: Cue, now: number): void {
  const cities = p.world?.cities.filter((c) => c.owner === cue.seat) ?? [];
  cities.forEach((c, i) => {
    const pos = p.tilePos(c.tile, 0.02);
    if (!pos) return;
    p.fx.ring(pos, GOLD, now, { radius: 1.3, ms: 1300, delay: i * 120 });
    p.fx.ring(pos, GOLD, now, { radius: 1.0, ms: 1300, delay: 500 + i * 120 });
    p.fx.column(pos, GOLD, now, 1400);
  });
}

function capitalPos(p: SceneParts, seat: number): THREE.Vector3 | null {
  const cap = p.world?.cities.find((c) => c.owner === seat && c.capital) ?? p.world?.cities.find((c) => c.owner === seat);
  return cap ? p.tilePos(cap.tile, 0.02) : null;
}

export function playCue(p: SceneParts, cue: Cue, now: number): void {
  const pos = p.tilePos(cue.tile, 0.02) ?? (cue.kind === "age" ? null : capitalPos(p, cue.seat));
  const color = p.colorOf(cue.seat);
  switch (cue.kind) {
    case "battle":
      if (pos) battle(p, cue, pos, now);
      return;
    case "capture":
      if (pos) capture(p, cue, pos, now);
      return;
    case "pillage":
      if (pos) {
        p.fx.smoke(pos, now);
        p.fx.ring(pos, FIRE, now, { radius: 0.8, ms: 700 });
      }
      return;
    case "founded":
      if (pos) {
        p.fx.ring(pos, "#f6e7bf", now, { radius: 1.4, ms: 1200 });
        p.fx.column(pos, color, now, 1300);
        p.fx.sparks(pos, color, now, 12);
      }
      return;
    case "age":
      agePulse(p, cue, now);
      return;
    case "contact":
      if (pos) {
        p.fx.ring(pos, color, now, { radius: 1.5, ms: 1400 });
        if (cue.other !== null) p.fx.ring(pos, p.colorOf(cue.other), now, { radius: 1.5, ms: 1400, delay: 300 });
      }
      return;
    default:
      if (pos) playSmall(p, cue, pos, color, now);
  }
}

function playSmall(p: SceneParts, cue: Cue, pos: THREE.Vector3, color: string, now: number): void {
  switch (cue.kind) {
    case "oath":
      p.fx.flash(pos, "#ff3b3b", now, 8);
      p.fx.ring(pos, "#ff4d4d", now, { radius: 2.2, ms: 1500 });
      p.rig.shake(now);
      return;
    case "war":
      p.fx.ring(pos, "#ff5a4a", now, { radius: 1.8, ms: 1300 });
      return;
    case "treaty":
      p.fx.ring(pos, cue.other !== null ? p.colorOf(cue.other) : GOLD, now, { radius: 1.6, ms: 1500 });
      p.fx.ring(pos, color, now, { radius: 1.2, ms: 1500, delay: 250 });
      return;
    case "ruin":
      p.fx.sparks(pos, GOLD, now, 14);
      return;
    case "upgrade":
    case "built":
      p.fx.ring(pos, color, now, { radius: 0.7, ms: 800, opacity: 0.7 });
      return;
    default:
      return;
  }
}
