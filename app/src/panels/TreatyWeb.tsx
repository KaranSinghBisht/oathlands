// Eight emblems in a ring. Gold line: alliance; blue: truce; red: war; faint grey: peace; nothing: unmet.
// A broken oath cracks its line for a few seconds.

import { useEffect, useState } from "react";
import type { Offer, Realm, Stance } from "../data/types";
import { EmblemGroup, emblemFor } from "../emblems/Emblem";
import { STANCE_LABEL } from "../strings";

interface Props {
  realms: Realm[];
  stances: Stance[];
  offers: Offer[];
  cracks: { a: number; b: number; at: number }[];
}

const SIZE = 240;
const C = SIZE / 2;
const RING = 92;

const STYLE: Record<string, { stroke: string; width: number; dash?: string; opacity: number }> = {
  alliance: { stroke: "#d8a634", width: 3.6, opacity: 1 },
  truce: { stroke: "#4f86c9", width: 2.8, dash: "7 4", opacity: 1 },
  war: { stroke: "#c3343f", width: 3, opacity: 1 },
  peace: { stroke: "#7d7262", width: 1.2, opacity: 0.45 },
};

function crackPath(x1: number, y1: number, x2: number, y2: number): string {
  const n = 7;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const px = -dy / len;
  const py = dx / len;
  let d = `M${x1} ${y1}`;
  for (let i = 1; i < n; i++) {
    const t = i / n;
    const j = (i % 2 === 0 ? 1 : -1) * 5;
    d += `L${(x1 + dx * t + px * j).toFixed(1)} ${(y1 + dy * t + py * j).toFixed(1)}`;
  }
  return `${d}L${x2} ${y2}`;
}

type Points = Map<number, { x: number; y: number }>;

function ringPositions(seats: Realm[]): Points {
  return new Map(
    seats.map((r, i) => {
      const ang = -Math.PI / 2 + (i / seats.length) * Math.PI * 2;
      return [r.seat, { x: C + Math.cos(ang) * RING, y: C + Math.sin(ang) * RING }];
    }),
  );
}

function StanceLines({ stances, pos }: { stances: Stance[]; pos: Points }) {
  return (
    <>
      {stances.map((s) => {
        const st = STYLE[s.stance];
        const p = pos.get(s.a);
        const q = pos.get(s.b);
        if (!st || !p || !q) return null;
        return (
          <line key={`${s.a}-${s.b}`} x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke={st.stroke} strokeWidth={st.width}
            strokeDasharray={st.dash} strokeOpacity={st.opacity} strokeLinecap="round"
            className={s.stance === "war" ? "treaty__line treaty__line--war" : "treaty__line"} />
        );
      })}
    </>
  );
}

function OfferLines({ offers, pos }: { offers: Offer[]; pos: Points }) {
  return (
    <>
      {offers.map((o) => {
        const p = pos.get(o.from);
        const q = pos.get(o.to);
        if (!p || !q) return null;
        return <line key={`o-${o.from}-${o.to}`} x1={p.x} y1={p.y} x2={q.x} y2={q.y} className="treaty__offer" />;
      })}
    </>
  );
}

function Cracks({ cracks, pos }: { cracks: Props["cracks"]; pos: Points }) {
  return (
    <>
      {cracks.map((c) => {
        const p = pos.get(c.a);
        const q = pos.get(c.b);
        if (!p || !q) return null;
        return <path key={`c-${c.a}-${c.b}-${c.at}`} d={crackPath(p.x, p.y, q.x, q.y)} className="treaty__crack" />;
      })}
    </>
  );
}

function useNowWhile(active: boolean): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(performance.now()), 500);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

export function TreatyWeb({ realms, stances, offers, cracks }: Props) {
  const now = useNowWhile(cracks.length > 0);
  const seats = realms.slice().sort((a, b) => a.seat - b.seat);
  const pos = ringPositions(seats);
  return (
    <div className="treaty">
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="treaty__svg" role="img" aria-label="Treaty web">
        <circle cx={C} cy={C} r={RING} className="treaty__ring" />
        <StanceLines stances={stances} pos={pos} />
        <OfferLines offers={offers} pos={pos} />
        <Cracks cracks={cracks.filter((c) => now - c.at < 6000)} pos={pos} />
        {seats.map((r) => {
          const p = pos.get(r.seat);
          if (!p) return null;
          return (
            <g key={r.seat}>
              <EmblemGroup kind={emblemFor(r.realm, r.seat)} color={r.color} x={p.x} y={p.y} r={15} dim={r.status === "eliminated"} />
              <title>{r.realm}</title>
            </g>
          );
        })}
      </svg>
      <ul className="treaty__legend">
        {(["alliance", "truce", "war", "peace"] as const).map((k) => (
          <li key={k}>
            <svg width="22" height="8" aria-hidden>
              <line x1="1" y1="4" x2="21" y2="4" stroke={STYLE[k].stroke} strokeWidth={STYLE[k].width} strokeDasharray={STYLE[k].dash} strokeOpacity={STYLE[k].opacity} />
            </svg>
            {STANCE_LABEL[k]}
          </li>
        ))}
      </ul>
    </div>
  );
}
