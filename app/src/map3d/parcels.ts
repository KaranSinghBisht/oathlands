// Resource icons that travel between two tiles. Meshes are not used: each parcel is one label, moved by
// copying into a vector the label already owns, so the frame loop does not allocate.

import * as THREE from "three";
import type { ParcelLeg, ResourceKey } from "../effects/readout";
import type { IconName } from "../ui/icons";
import { el, iconEl, type LabelLayer } from "./labels";

const ICON: Record<ResourceKey, IconName> = {
  grain: "wheat", timber: "lumber", iron: "iron", gold: "gold", lore: "lore",
};

interface Flight {
  key: string;
  start: number;
  from: THREE.Vector3;
  to: THREE.Vector3;
  arcY: number;
  curveX: number;
}

const FLIGHT_MS = 2400;

export class Parcels {
  private flights: Flight[] = [];
  private readonly scratch = new THREE.Vector3();
  private seq = 0;

  fly(legs: ParcelLeg[], labels: LabelLayer, tilePos: (id: string, lift?: number) => THREE.Vector3 | null, now: number): void {
    for (const leg of legs) {
      const from = tilePos(leg.from, 0.95);
      const to = tilePos(leg.to, 0.95);
      if (!from || !to) continue;
      const key = `parcel:${this.seq++}`;
      const origin = from.clone();
      labels.upsert(key, origin.clone(), () => plate(leg), { clamp: true });
      const sameTile = origin.distanceToSquared(to) < 0.01;
      // Separate opposing legs vertically (or sideways on the same tile) so they never overlap in flight.
      this.flights.push({
        key,
        start: now,
        from: origin,
        to: to.clone(),
        arcY: leg.amount > 0 ? 0.55 : 0.15,
        curveX: sameTile ? (leg.amount > 0 ? -0.35 : 0.35) : 0,
      });
    }
  }

  tick(labels: LabelLayer, now: number): void {
    let i = 0;
    while (i < this.flights.length) {
      const flight = this.flights[i];
      const k = (now - flight.start) / FLIGHT_MS;
      if (k >= 1) {
        labels.remove(flight.key, now, 280);
        this.flights[i] = this.flights[this.flights.length - 1];
        this.flights.pop();
        continue;
      }
      stepFlight(flight, k, this.scratch);
      labels.move(flight.key, this.scratch);
      i += 1;
    }
  }

  dispose(labels: LabelLayer, now: number): void {
    for (const flight of this.flights) labels.remove(flight.key, now, 0);
    this.flights = [];
  }
}

function plate(leg: ParcelLeg): HTMLElement {
  const root = el("div", leg.amount < 0 ? "lbl-parcel is-cost" : "lbl-parcel");
  const sign = leg.amount > 0 ? "+" : "−";
  root.append(iconEl(ICON[leg.resource]), el("span", "lbl-parcel__n", `${sign}${Math.abs(leg.amount)}`));
  return root;
}

function stepFlight(flight: Flight, k: number, out: THREE.Vector3): void {
  const e = k * k * (3 - 2 * k);
  out.lerpVectors(flight.from, flight.to, e);
  const bell = Math.sin(Math.PI * k);
  out.y += bell * flight.arcY;
  out.x += bell * flight.curveX;
}
