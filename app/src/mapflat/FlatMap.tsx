// The 2D map: same information as the 3D one, drawn in SVG. Used when WebGL is unavailable, with `flat=1`, and as
// the minimap (`mini`), which drops labels and bubbles.

import { memo, useEffect, useMemo, useState } from "react";
import { parseTileId } from "../data/hex";
import type { Army, City, Tile, WorldView } from "../data/types";
import type { Bubble, Cue } from "../effects/cues";
import { unitTotal } from "../ui/icons";
import { borderPaths, center, hexPoints, R, TERRAIN_FILL, viewBox } from "./geometry";

interface Props {
  world: WorldView;
  seat: number | null;
  highlight: number | null;
  mini?: boolean;
  cues?: Cue[];
  bubbles?: Bubble[];
}

function useNow(active: boolean, ms: number): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(performance.now()), ms);
    return () => window.clearInterval(id);
  }, [active, ms]);
  return now;
}

const CITY_PATH = "M-6 4 L-6 -2 L-4 -2 L-4 -5 L-2 -5 L-2 -2 L2 -2 L2 -5 L4 -5 L4 -2 L6 -2 L6 4 Z";
const CROWN_PATH = "M-5 -9 L-5 -13 L-2.5 -11 L0 -14 L2.5 -11 L5 -13 L5 -9 Z";
const FLAG_PATH = "M0 4 L0 -9 L7 -6.5 L0 -4";

function Terrain({ tiles, seen }: { tiles: Tile[]; seen: (t: Tile) => boolean }) {
  return (
    <g className="flat-terrain">
      {tiles.map((t) => {
        const hidden = !seen(t);
        return (
          <polygon
            key={t.id}
            points={hexPoints(t.col, t.row, R * 0.97)}
            fill={hidden ? "url(#flat-parch)" : TERRAIN_FILL[t.terrain]}
            className={hidden ? "flat-hex is-hidden" : "flat-hex"}
          />
        );
      })}
    </g>
  );
}

function Owners({ world, seen, colorOf }: { world: WorldView; seen: (t: Tile) => boolean; colorOf: (s: number) => string }) {
  const runs = useMemo(
    () => borderPaths(world.tiles, world.map.cols, world.map.rows, seen),
    [world.tiles, world.map.cols, world.map.rows, seen],
  );
  return (
    <g className="flat-owners">
      {world.tiles.map((t) =>
        t.owner !== null && seen(t) ? (
          <polygon key={t.id} points={hexPoints(t.col, t.row, R * 0.95)} fill={colorOf(t.owner)} fillOpacity={0.28} />
        ) : null,
      )}
      {runs.map((r) => (
        <path key={`${r.owner}-${r.contested}`} d={r.d} stroke={colorOf(r.owner)} strokeWidth={r.contested ? 2.6 : 1.5} strokeLinecap="round" fill="none" />
      ))}
    </g>
  );
}

function CityGlyph({ city, color, mini, highlight }: { city: City; color: string; mini: boolean; highlight: boolean }) {
  const cr = parseTileId(city.tile);
  if (!cr) return null;
  const { x, y } = center(cr.col, cr.row);
  const s = 0.6 + city.level * 0.12;
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`} className={highlight ? "flat-city is-highlight" : "flat-city"}>
      <path d={CITY_PATH} fill={color} stroke="#22180e" strokeWidth={1} />
      {city.capital && <path d={CROWN_PATH} fill="#f0c75a" stroke="#22180e" strokeWidth={0.8} />}
      {!mini && (
        <text y={11.5 / s} className="flat-label" style={{ fontSize: `${4.6 / s}px` }}>
          {city.name}
        </text>
      )}
    </g>
  );
}

function ArmyGlyph({ army, color, mini }: { army: Army; color: string; mini: boolean }) {
  const cr = parseTileId(army.tile);
  if (!cr) return null;
  const { x, y } = center(cr.col, cr.row);
  return (
    <g transform={`translate(${x + 3.5} ${y - 1}) scale(0.75)`} className="flat-army">
      <path d={FLAG_PATH} fill={color} stroke="#22180e" strokeWidth={0.9} strokeLinejoin="round" />
      {!mini && (
        <text x={1} y={11} className="flat-army__n">
          {unitTotal(army.units)}
        </text>
      )}
    </g>
  );
}

function Pings({ cues, now, colorOf }: { cues: Cue[]; now: number; colorOf: (s: number) => string }) {
  return (
    <g className="flat-pings">
      {cues.map((c) => {
        const cr = parseTileId(c.tile);
        if (!cr || now < c.at || now > c.at + 1800) return null;
        const { x, y } = center(cr.col, cr.row);
        const color = c.kind === "battle" || c.kind === "oath" ? "#ffb347" : colorOf(c.seat);
        return <circle key={c.id} cx={x} cy={y} r={R} className={`flat-ping flat-ping--${c.kind}`} stroke={color} />;
      })}
    </g>
  );
}

function Bubbles({ bubbles, now, world, colorOf }: { bubbles: Bubble[]; now: number; world: WorldView; colorOf: (s: number) => string }) {
  return (
    <g className="flat-bubbles">
      {bubbles.map((b) => {
        const cr = parseTileId(b.tile);
        if (!cr || now < b.from || now >= b.until) return null;
        const { x, y } = center(cr.col, cr.row);
        const realm = world.realms.find((r) => r.seat === b.seat);
        return (
          <foreignObject key={b.id} x={x - 42} y={y - 30} width={84} height={26} className="flat-bubble-fo">
            <div className="flat-bubble" style={{ ["--realm" as string]: colorOf(b.seat) }}>
              <b>{realm?.realm ?? ""}</b> {b.text}
            </div>
          </foreignObject>
        );
      })}
    </g>
  );
}

function FlatMapInner({ world, seat, highlight, mini = false, cues = [], bubbles = [] }: Props) {
  const now = useNow(!mini, 250);
  const { w, h } = viewBox(world.map.cols, world.map.rows);
  const colors = useMemo(() => new Map(world.realms.map((r) => [r.seat, r.color])), [world.realms]);
  const colorOf = useMemo(() => (s: number) => colors.get(s) ?? "#888", [colors]);
  const seen = useMemo(
    () => (t: Tile) => (seat === null ? t.exploredBy.length > 0 : t.exploredBy.includes(seat)),
    [seat],
  );
  const tileById = useMemo(() => new Map(world.tiles.map((t) => [t.id, t])), [world.tiles]);
  const armyVisible = (a: Army) => seat === null || a.owner === seat || !!tileById.get(a.tile)?.exploredBy.includes(seat);
  const pad = mini ? 2 : 8;
  return (
    <svg
      className={mini ? "flatmap flatmap--mini" : "flatmap"}
      viewBox={`${-pad} ${-pad} ${w + pad * 2} ${h + pad * 2}`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label="Map of the realms"
    >
      <defs>
        <pattern id="flat-parch" patternUnits="userSpaceOnUse" width="160" height="160">
          <image href="/assets/carto/parchmentBasic.png" width="160" height="160" />
        </pattern>
      </defs>
      <Terrain tiles={world.tiles} seen={seen} />
      <Owners world={world} seen={seen} colorOf={colorOf} />
      {world.cities.map((c) =>
        (tileById.has(c.tile) && seen(tileById.get(c.tile) as Tile)) || c.owner === seat ? (
          <CityGlyph key={c.id} city={c} color={colorOf(c.owner)} mini={mini} highlight={highlight === c.owner} />
        ) : null,
      )}
      {world.armies.filter(armyVisible).map((a) => (
        <ArmyGlyph key={a.id} army={a} color={colorOf(a.owner)} mini={mini} />
      ))}
      {!mini && <Pings cues={cues} now={now} colorOf={colorOf} />}
      {!mini && <Bubbles bubbles={bubbles} now={now} world={world} colorOf={colorOf} />}
    </svg>
  );
}

export const FlatMap = memo(FlatMapInner);
