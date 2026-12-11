// Territory on the flat map: a strong realm-colour fill, a bold border with a dark under-stroke so it reads on any
// terrain, and a seam where two realms touch (red and dashed at war). Also the rare-node and ruin badges.

import { useMemo } from "react";
import type { Tile, WorldView } from "../data/types";
import { ICONS } from "../ui/icons";
import { FEATURE_BADGES } from "../ui/rare";
import { borderPaths, center, hexPoints, R } from "./geometry";

interface Props {
  world: WorldView;
  seen: (t: Tile) => boolean;
  colorOf: (s: number) => string;
  mini: boolean;
}

function useWars(world: WorldView): (a: number, b: number) => boolean {
  return useMemo(() => {
    const wars = new Set(
      world.stances
        .filter((s) => s.stance === "war")
        .map((s) => `${Math.min(s.a, s.b)}:${Math.max(s.a, s.b)}`),
    );
    return (a: number, b: number) =>
      wars.has(`${Math.min(a, b)}:${Math.max(a, b)}`);
  }, [world.stances]);
}

export function FlatOwners({ world, seen, colorOf, mini }: Props) {
  const atWar = useWars(world);
  const borders = useMemo(
    () => borderPaths(world.tiles, world.map.cols, world.map.rows, seen, atWar),
    [world.tiles, world.map.cols, world.map.rows, seen, atWar],
  );
  const width = mini ? 2.2 : 2.4;
  return (
    <g className="flat-owners">
      {world.tiles.map((t) =>
        t.owner !== null && seen(t) ? (
          <polygon
            key={t.id}
            points={hexPoints(t.col, t.row, R * 0.97)}
            fill={colorOf(t.owner)}
            fillOpacity={mini ? 0.62 : 0.42}
          />
        ) : null,
      )}
      {borders.runs.map((r) => (
        <path
          key={`u-${r.owner}-${r.contested}`}
          d={r.d}
          className="flat-border__under"
          strokeWidth={width + 1.6}
        />
      ))}
      {borders.runs.map((r) => (
        <path
          key={`b-${r.owner}-${r.contested}`}
          d={r.d}
          stroke={colorOf(r.owner)}
          strokeWidth={width}
          className="flat-border"
        />
      ))}
      {!mini && <path d={borders.seams.peace} className="flat-seam" />}
      <path
        d={borders.seams.war}
        className={
          mini ? "flat-seam flat-seam--war is-mini" : "flat-seam flat-seam--war"
        }
      />
    </g>
  );
}

export function FlatFeatures({
  tiles,
  seen,
}: {
  tiles: Tile[];
  seen: (t: Tile) => boolean;
}) {
  return (
    <g className="flat-features">
      {tiles.map((t) => {
        const badge = FEATURE_BADGES[t.feature];
        if (!badge || !seen(t)) return null;
        const { x, y } = center(t.col, t.row);
        const href = badge.image ?? ICONS[badge.icon];
        return (
          <g
            key={t.id}
            transform={`translate(${x - 4.6} ${y - 4.2})`}
            className="flat-feature"
          >
            <circle
              r={3.4}
              fill={badge.color}
              stroke="#f7ecd3"
              strokeWidth={0.9}
            />
            <image href={href} x={-2.4} y={-2.4} width={4.8} height={4.8} />
          </g>
        );
      })}
      {tiles.map((t) => {
        if (t.improvement !== "market" || !seen(t)) return null;
        const { x, y } = center(t.col, t.row);
        return (
          <g
            key={`mkt-${t.id}`}
            transform={`translate(${x + 5} ${y - 5})`}
            className="flat-market"
          >
            <circle r={3.6} fill="#e2b340" stroke="#2a1d10" strokeWidth={0.7} />
            <image
              href={ICONS.pouch}
              x={-2.3}
              y={-2.3}
              width={4.6}
              height={4.6}
            />
          </g>
        );
      })}
    </g>
  );
}
