import { useEffect, useRef, useState } from "react";
import { shortSig } from "../data/sanitize";
import type { WorldView } from "../data/types";
import { EXPLORER_TX, GAME_TITLE, MODES, TX_CAPTION } from "../strings";

function useCountdown(seconds: number, receivedAt: number, round: number): { left: number; total: number } {
  const [now, setNow] = useState(() => performance.now());
  const totals = useRef(new Map<number, number>());
  useEffect(() => {
    const id = window.setInterval(() => setNow(performance.now()), 250);
    return () => window.clearInterval(id);
  }, []);
  const seen = totals.current.get(round) ?? 0;
  if (seconds > seen) totals.current.set(round, seconds);
  const left = Math.max(0, seconds - (now - receivedAt) / 1000);
  return { left, total: Math.max(1, totals.current.get(round) ?? seconds) };
}

function CountdownRing({ left, total }: { left: number; total: number }) {
  const r = 15;
  const c = 2 * Math.PI * r;
  const frac = Math.min(1, left / total);
  return (
    <svg className="ring" viewBox="0 0 40 40" aria-hidden>
      <circle cx="20" cy="20" r={r} className="ring__track" />
      <circle cx="20" cy="20" r={r} className={left < 10 ? "ring__fill is-low" : "ring__fill"} strokeDasharray={c} strokeDashoffset={c * (1 - frac)} transform="rotate(-90 20 20)" />
      <text x="20" y="24.5" className="ring__text">{Math.ceil(left)}</text>
    </svg>
  );
}

interface Props {
  world: WorldView;
  receivedAt: number;
  reconnecting: boolean;
  mock: boolean;
}

export function Header({ world, receivedAt, reconnecting, mock }: Props) {
  const { left, total } = useCountdown(world.roundEndsInSeconds, receivedAt, world.round);
  const sig = world.recentSignatures[0] ?? null;
  const playing = world.phase === "playing";
  return (
    <header className="hud">
      <a className="hud__brand" href="/">
        {GAME_TITLE}
      </a>
      <span className="hud__mode">{MODES[world.mode] ?? world.mode}</span>
      {mock && <span className="chip chip--mock" title="This match is simulated in your browser">Demo replay</span>}
      <div className="hud__round">
        {playing && <CountdownRing left={left} total={total} />}
        <div className="hud__round-text">
          <span className="hud__round-big">{world.phase === "finished" ? "Final" : `Round ${world.round}`}</span>
          <span className="hud__round-small">{world.phase === "finished" ? `after ${world.round} rounds` : `of ${world.roundsTotal}`}</span>
        </div>
      </div>
      <div className="hud__tx">
        {reconnecting && <span className="chip chip--warn">Reconnecting…</span>}
        {sig ? (
          <a href={EXPLORER_TX(sig)} target="_blank" rel="noreferrer noopener" className="hud__sig">
            <span className="hud__sig-label">Latest transaction</span>
            <span className="hud__sig-value">{shortSig(sig)}</span>
            <span className="hud__sig-caption">{TX_CAPTION}</span>
          </a>
        ) : (
          <span className="hud__sig is-empty">
            <span className="hud__sig-caption">{TX_CAPTION}</span>
          </span>
        )}
      </div>
    </header>
  );
}
