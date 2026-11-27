// How rare resource nodes and ruins are marked on both maps: an icon and a badge colour per feature id.

import type { Feature } from "../data/types";
import type { IconName } from "./icons";

export interface FeatureBadge {
  icon: IconName;
  color: string;
  /** Drawn instead of the icon, on parchment (the Cartography ruins glyph). */
  image?: string;
}

export const FEATURE_BADGES: Partial<Record<Feature, FeatureBadge>> = {
  horses: { icon: "knight", color: "#9a6a3c" },
  yew: { icon: "bow", color: "#3f8a4a" },
  starmetal: { icon: "diamond", color: "#5c7fa8" },
  salt: { icon: "flask", color: "#8fa3a8" },
  amber: { icon: "pouch", color: "#d98a1e" },
  runes: { icon: "rhombus", color: "#7b5bc4" },
  ruin: { icon: "skull", color: "#efe0bf", image: "/assets/carto/ruins.png" },
};

export const RARE_ORDER: Feature[] = ["horses", "yew", "starmetal", "salt", "amber", "runes", "ruin"];
