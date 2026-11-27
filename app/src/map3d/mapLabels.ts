// City name labels and reason bubbles on the 3D map.

import type { City, WorldView } from "../data/types";
import type { Bubble } from "../effects/cues";
import { CITY_LEVELS } from "../strings";
import { el, iconEl } from "./labels";
import type { SceneParts } from "./scene";

function buildCityLabel(): HTMLElement {
  const root = el("div", "lbl-city");
  const plate = el("div", "lbl-city__plate");
  plate.append(iconEl("crownB", "ico lbl-city__crown"), el("span", "lbl-city__name"), el("span", "lbl-city__lvl"));
  root.append(plate);
  return root;
}

export function syncCityLabels(
  p: SceneParts, world: WorldView, visible: (c: City) => boolean, highlight: number | null, now: number,
): void {
  const keep = new Set<string>();
  for (const city of world.cities) {
    if (!visible(city)) continue;
    const anchor = p.tilePos(city.tile, 0.12);
    if (!anchor) continue;
    anchor.z += 0.4;
    const key = `city:${city.id}`;
    keep.add(key);
    const node = p.labels.upsert(key, anchor, buildCityLabel);
    node.style.setProperty("--realm", p.colorOf(city.owner));
    node.classList.toggle("is-capital", city.capital);
    node.classList.toggle("is-highlight", highlight !== null && city.owner === highlight);
    const name = node.querySelector(".lbl-city__name");
    const lvl = node.querySelector(".lbl-city__lvl");
    if (name && name.textContent !== city.name) name.textContent = city.name;
    const level = CITY_LEVELS[city.level] ?? "";
    if (lvl && lvl.textContent !== level) lvl.textContent = level;
    node.dataset.level = String(city.level);
  }
  p.labels.prune("city:", keep, now);
}

export function syncBubbles(p: SceneParts, bubbles: Bubble[], now: number, viewSeat: number | null, max: number): void {
  const keep = new Set<string>();
  const live = bubbles
    .filter((b) => now >= b.from && now < b.until && (viewSeat === null || b.seat === viewSeat))
    .sort((a, b) => b.from - a.from)
    .slice(0, max);
  for (const b of live) {
    const key = `bubble:${b.id}`;
    keep.add(key);
    if (p.labels.has(key)) continue;
    const anchor = p.tilePos(b.tile, 1.5);
    if (!anchor) continue;
    const realm = p.world?.realms.find((r) => r.seat === b.seat);
    const node = p.labels.upsert(key, anchor, () => {
      const root = el("div", "lbl-bubble");
      const card = el("div", "lbl-bubble__card");
      card.append(el("span", "lbl-bubble__who", realm?.realm ?? ""), el("span", "lbl-bubble__text", `“${b.text}”`));
      root.append(card);
      return root;
    });
    node.style.setProperty("--realm", p.colorOf(b.seat));
  }
  p.labels.prune("bubble:", keep, now);
}
