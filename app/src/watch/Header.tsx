import { useEffect, useRef, useState } from "react";
import { shortSig } from "../data/sanitize";
import type { WorldView } from "../data/types";
import type { SourceKind } from "../data/useWorld";
import { EXPLORER_TX, GAME_TITLE, MODES, SOURCE_CHIP, TX_CAPTION } from "../strings";

function useCountdown(seconds: number, receivedAt: number, round: number, active: boolean): { left: number; total: number } {
  const [now, setNow] = useState(() => performance.now());
  const totals = useRef(new Map<number, number>());
  useEffect(() => {
    if (!active) return;
    setNow(performance.now());
    const id = window.setInterval(() => setNow(performance.now()), 250);
    return () => window.clearInterval(id);
  }, [active]);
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
  source: SourceKind;
}

function RoundText({ world }: { world: WorldView }) {
  const finished = world.phase === "finished";
  const waiting = world.phase === "lobby" || world.phase === "generating";
  const big = finished ? "Final" : waiting ? (world.phase === "lobby" ? "Lobby" : "Drawing the map") : `Round ${world.round}`;
  const small = finished ? `after ${world.round} rounds` : waiting ? `${world.roundsTotal} rounds` : `of ${world.roundsTotal}`;
  return (
    <div className="hud__round-text">
      <span className="hud__round-big">{big}</span>
      <span className="hud__round-small">{small}</span>
    </div>
  );
}

export function Header({ world, receivedAt, reconnecting, source }: Props) {
  const showRing = world.phase === "playing" && source === "relay";
  const { left, total } = useCountdown(world.roundEndsInSeconds, receivedAt, world.round, showRing);
  const sig = world.recentSignatures[0] ?? null;
  const chip = SOURCE_CHIP[source];
  return (
    <header className="hud">
      <a className="hud__brand" href="/">
        {GAME_TITLE}
      </a>
      <span className="hud__mode">{MODES[world.mode] ?? world.mode}</span>
      {chip && (
        <span className={`chip chip--mock chip--${source}`} title={chip.title}>
          <span className="chip__long">{chip.label}</span>
          <span className="chip__short">{chip.short}</span>
        </span>
      )}
      <div className="hud__round">
        {showRing && <CountdownRing left={left} total={total} />}
        <RoundText world={world} />
      </div>
      <div className="hud__tx">
        {reconnecting && <span className="chip chip--warn">Reconnecting…</span>}
        {sig ? (
          <a href={EXPLORER_TX(sig)} target="_blank" rel="noreferrer noopener" className="hud__sig">
            <span className="hud__sig-label">{source === "chain" ? "This step's transaction" : "Latest transaction"}</span>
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
