// What each event cue looks like on the 3D map. Every cue kind in effects/kinds.ts has a case here; events without
// a tile play at the acting realm's capital.

import type * as THREE from "three";
import type { Cue } from "../effects/cues";
import { el } from "./labels";
import type { SceneParts } from "./scene";

const GOLD = "#ffd36b";
const FIRE = "#ff8a3a";
const BLOOD = "#ff4d4d";
const STONE = "#d9d2c3";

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
  const color = p.colorOf(cue.seat);
  if (cue.kind === "repulse") callout(p, cue, pos, "Repulsed!", p.colorOf(cue.other));
  else if (cue.losses) callout(p, cue, pos, `${cue.losses.killed} slain · ${cue.losses.lost} lost`, color);
}

function capture(p: SceneParts, cue: Cue, pos: THREE.Vector3, now: number): void {
  const color = p.colorOf(cue.seat);
  p.fx.column(pos, color, now, 1800);
  p.fx.ring(pos, color, now, { radius: 2.4, ms: 1600 });
  p.fx.ring(pos, color, now, { radius: 1.6, ms: 1400, delay: 260 });
  p.fx.flash(pos, color, now, 10);
  p.rig.shake(now);
  p.rig.lookToward(pos, now);
  callout(p, cue, pos, cue.capital ? "Capital taken" : "City taken", color);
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

function capitalPos(p: SceneParts, seat: number | null): THREE.Vector3 | null {
  if (seat === null) return null;
  const cap = p.world?.cities.find((c) => c.owner === seat && c.capital) ?? p.world?.cities.find((c) => c.owner === seat);
  return cap ? p.tilePos(cap.tile, 0.02) : null;
}

function tribute(p: SceneParts, cue: Cue, now: number): void {
  const from = capitalPos(p, cue.seat);
  const to = capitalPos(p, cue.other);
  if (from) p.fx.sparks(from, GOLD, now, 10);
  if (to) p.fx.ring(to, GOLD, now, { radius: 1.2, ms: 1200, delay: 350 });
}

function wonder(p: SceneParts, pos: THREE.Vector3, now: number): void {
  p.fx.column(pos, GOLD, now, 2200);
  p.fx.ring(pos, GOLD, now, { radius: 2.2, ms: 1800 });
  p.fx.ring(pos, GOLD, now, { radius: 1.4, ms: 1500, delay: 300 });
  p.fx.sparks(pos, GOLD, now, 22);
  p.fx.flash(pos, GOLD, now, 7);
  p.rig.lookToward(pos, now);
}

export function playCue(p: SceneParts, cue: Cue, now: number): void {
  if (cue.kind === "age") return agePulse(p, cue, now);
  if (cue.kind === "tribute") return tribute(p, cue, now);
  const pos = p.tilePos(cue.tile, 0.02) ?? capitalPos(p, cue.seat);
  if (!pos) return;
  const color = p.colorOf(cue.seat);
  switch (cue.kind) {
    case "battle":
    case "repulse":
      return battle(p, cue, pos, now);
    case "capture":
      return capture(p, cue, pos, now);
    case "wonder":
      return wonder(p, pos, now);
    case "pillage":
      p.fx.smoke(pos, now);
      p.fx.ring(pos, FIRE, now, { radius: 0.8, ms: 700 });
      return;
    case "founded":
      p.fx.ring(pos, "#f6e7bf", now, { radius: 1.4, ms: 1200 });
      p.fx.column(pos, color, now, 1300);
      p.fx.sparks(pos, color, now, 12);
      return;
    default:
      playSmall(p, cue, pos, color, now);
  }
}

function playSmall(p: SceneParts, cue: Cue, pos: THREE.Vector3, color: string, now: number): void {
  switch (cue.kind) {
    case "contact":
      p.fx.ring(pos, color, now, { radius: 1.5, ms: 1400 });
      if (cue.other !== null) p.fx.ring(pos, p.colorOf(cue.other), now, { radius: 1.5, ms: 1400, delay: 300 });
      return;
    case "oath":
      p.fx.flash(pos, "#ff3b3b", now, 8);
      p.fx.ring(pos, BLOOD, now, { radius: 2.2, ms: 1500 });
      p.rig.shake(now);
      return;
    case "war":
      p.fx.ring(pos, "#ff5a4a", now, { radius: 1.8, ms: 1300 });
      return;
    case "treaty":
      p.fx.ring(pos, cue.other !== null ? p.colorOf(cue.other) : GOLD, now, { radius: 1.6, ms: 1500 });
      p.fx.ring(pos, color, now, { radius: 1.2, ms: 1500, delay: 250 });
      return;
    case "renounce":
      p.fx.ring(pos, "#b9b1a2", now, { radius: 1.6, ms: 1400, opacity: 0.6 });
      return;
    case "ruin":
      p.fx.sparks(pos, GOLD, now, 14);
      return;
    case "upgrade":
      p.fx.column(pos, color, now, 1200);
      p.fx.ring(pos, color, now, { radius: 1.1, ms: 1000 });
      return;
    case "walls":
      p.fx.ring(pos, STONE, now, { radius: 0.9, ms: 900 });
      p.fx.ring(pos, color, now, { radius: 0.7, ms: 900, delay: 200 });
      return;
    case "built":
    case "recruit":
      p.fx.ring(pos, color, now, { radius: 0.7, ms: 800, opacity: 0.7 });
      return;
    default:
      return;
  }
}
