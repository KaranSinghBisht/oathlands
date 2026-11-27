import type { CSSProperties } from "react";
import { REALMS, realmByName, type EmblemKey } from "../strings";
import { EMBLEM_GLYPHS } from "./glyphs";

export function emblemFor(realmName: string, seat: number): EmblemKey {
  return (realmByName(realmName) ?? REALMS[seat % REALMS.length]).emblem;
}

interface Props {
  kind: EmblemKey;
  color: string;
  size?: number;
  dim?: boolean;
  title?: string;
}

/** A round medallion in the realm colour with the emblem in parchment ink. */
export function Emblem({ kind, color, size = 28, dim = false, title }: Props) {
  const Glyph = EMBLEM_GLYPHS[kind];
  const style = { "--emblem-bg": color, width: size, height: size } as CSSProperties;
  return (
    <svg
      className={dim ? "emblem is-dim" : "emblem"}
      viewBox="-3 -3 30 30"
      style={style}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <circle cx="12" cy="12" r="14" fill={color} stroke="#2a1d10" strokeWidth="1.2" />
      <circle cx="12" cy="12" r="12.2" fill="none" stroke="rgba(255,240,205,.45)" strokeWidth=".8" />
      <g color="#fbf1d8">
        <Glyph />
      </g>
    </svg>
  );
}

/** The bare emblem as an SVG group, for embedding in other SVGs (the treaty web). */
export function EmblemGroup({ kind, color, x, y, r, dim }: { kind: EmblemKey; color: string; x: number; y: number; r: number; dim?: boolean }) {
  const Glyph = EMBLEM_GLYPHS[kind];
  const s = r / 14;
  return (
    <g transform={`translate(${x - 12 * s} ${y - 12 * s}) scale(${s})`} opacity={dim ? 0.35 : 1} style={{ "--emblem-bg": color } as CSSProperties}>
      <circle cx="12" cy="12" r="14" fill={color} stroke="#2a1d10" strokeWidth="1.2" />
      <g color="#fbf1d8">
        <Glyph />
      </g>
    </g>
  );
}
