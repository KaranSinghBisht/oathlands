// A small key for the map's badges: the rare resource nodes and ruins that are on explored tiles right now.

import { memo, useMemo } from "react";
import type { Feature, WorldView } from "../data/types";
import { RARE_NODES, RUIN_LABEL } from "../strings";
import { Icon } from "../ui/icons";
import { FEATURE_BADGES, RARE_ORDER } from "../ui/rare";

function MapLegendInner({ world, seat }: { world: WorldView; seat: number | null }) {
  const present = useMemo(() => {
    const found = new Set<Feature>();
    for (const t of world.tiles) {
      const seen = seat === null ? t.exploredBy.length > 0 : t.exploredBy.includes(seat);
      if (seen && t.feature !== "none") found.add(t.feature);
    }
    return RARE_ORDER.filter((f) => found.has(f));
  }, [world.tiles, seat]);
  if (present.length === 0) return null;
  return (
    <ul className="legend" aria-label="Map key">
      {present.map((f) => {
        const badge = FEATURE_BADGES[f];
        const info = f === "ruin" ? RUIN_LABEL : RARE_NODES[f];
        if (!badge || !info) return null;
        return (
          <li key={f} className="legend__item" title={info.effect}>
            <span className="legend__badge" style={{ background: badge.color }}>
              {badge.image ? <img src={badge.image} alt="" className="legend__img" /> : <Icon name={badge.icon} />}
            </span>
            <span className="legend__name">{info.name}</span>
            <span className="legend__effect">{info.effect}</span>
          </li>
        );
      })}
    </ul>
  );
}

export const MapLegend = memo(MapLegendInner);
