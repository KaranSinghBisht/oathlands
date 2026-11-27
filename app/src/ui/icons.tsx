// Board Game Icons (Kenney, CC0) used as CSS masks so they take the current text colour.

import type { CSSProperties } from "react";
import type { Units } from "../data/types";

export const ICONS = {
  sword: "/assets/icons/sword.svg",
  bow: "/assets/icons/bow.svg",
  knight: "/assets/icons/chess_knight.svg",
  crownA: "/assets/icons/crown_a.svg",
  crownB: "/assets/icons/crown_b.svg",
  award: "/assets/icons/award.svg",
  hourglass: "/assets/icons/hourglass.svg",
  lock: "/assets/icons/lock_closed.svg",
  brokenHeart: "/assets/icons/suit_hearts_broken.svg",
  wheat: "/assets/icons/resource_wheat.svg",
  lumber: "/assets/icons/resource_lumber.svg",
  iron: "/assets/icons/resource_iron.svg",
  gold: "/assets/icons/dollar.svg",
  lore: "/assets/icons/book_open.svg",
  hexagon: "/assets/icons/hexagon.svg",
  flag: "/assets/icons/flag_triangle.svg",
  skull: "/assets/icons/skull.svg",
  fire: "/assets/icons/fire.svg",
  shield: "/assets/icons/shield.svg",
  diamond: "/assets/icons/suit_diamonds.svg",
  flask: "/assets/icons/flask_full.svg",
  pouch: "/assets/icons/pouch.svg",
  rhombus: "/assets/icons/rhombus.svg",
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name, className, title }: { name: IconName; className?: string; title?: string }) {
  const style = { "--ico": `url("${ICONS[name]}")` } as CSSProperties;
  return <span className={`ico ${className ?? ""}`} style={style} role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true} />;
}

export function unitTotal(u: Units): number {
  return u.spears + u.archers + u.riders;
}

/** The icon for an army's most numerous unit type. */
export function dominantUnitIcon(u: Units): IconName {
  if (u.riders >= u.spears && u.riders >= u.archers && u.riders > 0) return "knight";
  if (u.archers > u.spears) return "bow";
  return "sword";
}
