import type { ChainReplay, ReplayControls } from "../data/useWorld";
import { shortSig } from "../data/sanitize";
import type { WorldView } from "../data/types";
import { CHAIN_SPEEDS } from "../replay/chainProtocol";
import { EXPLORER_TX, VERDICT_TEXT } from "../strings";
import { PlayPauseIcon } from "./SpeedControls";

interface Props {
  replay: ReplayControls;
  chain: ChainReplay;
  world: WorldView;
}

function when(seconds: number): { clock: string; ago: string } {
  const date = new Date(seconds * 1000);
  const clock = date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const minutes = Math.max(0, Math.round((Date.now() / 1000 - seconds) / 60));
  const ago = minutes < 1 ? "just now" : minutes < 90 ? `${minutes} min ago` : minutes < 48 * 60 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} days ago`;
  return { clock, ago };
}

function VerdictMark({ chain }: { chain: ChainReplay }) {
  if (!chain.verdict) return <span className="verdict verdict--neutral">Checking against the chain…</span>;
  const text = VERDICT_TEXT[chain.verdict];
  const detail = chain.failure ? `${text.detail} ${chain.failure}` : text.detail;
  return (
    <span className={`verdict verdict--${text.tone}`} title={detail}>
      {text.tone === "good" && (
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
          <path d="M2 6.5 L5 9.2 L10.2 3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {text.label}
    </span>
  );
}

function Scrubber({ chain, roundsTotal }: { chain: ChainReplay; roundsTotal: number }) {
  const last = Math.max(0, chain.marks.length - 1);
  const mark = Math.min(chain.position?.mark ?? 0, last);
  const label = chain.marks[mark]?.label ?? "Lobby";
  return (
    <>
      <button className="speed__btn" title="Previous round" aria-label="Previous round" disabled={mark <= 0} onClick={() => chain.seek(mark - 1)}>
        ‹
      </button>
      <input
        className="replaybar__scrub"
        type="range"
        min={0}
        max={last}
        step={1}
        value={mark}
        aria-label="Jump to a round"
        aria-valuetext={label}
        onChange={(e) => chain.seek(Number(e.currentTarget.value))}
      />
      <button className="speed__btn" title="Next round" aria-label="Next round" disabled={mark >= last} onClick={() => chain.seek(mark + 1)}>
        ›
      </button>
      <span className="replaybar__round" aria-live="polite">
        {label}
        {label.startsWith("Round") && roundsTotal > 0 ? <span className="replaybar__of"> of {roundsTotal}</span> : null}
      </span>
    </>
  );
}

/** Play, pause, speed and round jumps for a replay of an on-chain match, with the current transaction and the check. */
export function ChainControls({ replay, chain, world }: Props) {
  const position = chain.position;
  const time = position ? when(position.time) : null;
  return (
    <div className="replaybar" role="group" aria-label="Replay controls">
      <div className="replaybar__row">
        <button
          className={replay.paused ? "speed__btn is-on" : "speed__btn"}
          aria-pressed={replay.paused}
          title={replay.paused ? "Resume" : "Pause"}
          aria-label={replay.paused ? "Resume" : "Pause"}
          onClick={() => replay.setPaused(!replay.paused)}
        >
          <PlayPauseIcon paused={replay.paused || replay.finished} />
        </button>
        {CHAIN_SPEEDS.map((s) => (
          <button
            key={s}
            className={!replay.paused && replay.speed === s ? "speed__btn is-on" : "speed__btn"}
            aria-pressed={!replay.paused && replay.speed === s}
            onClick={() => {
              replay.setSpeed(s);
              if (replay.paused) replay.setPaused(false);
            }}
          >
            {s}×
          </button>
        ))}
        <span className="replaybar__sep" aria-hidden />
        <Scrubber chain={chain} roundsTotal={world.roundsTotal} />
      </div>
      <div className="replaybar__row replaybar__row--meta">
        {position && (
          <a className="replaybar__tx" href={EXPLORER_TX(position.signature)} target="_blank" rel="noreferrer noopener" title="This step's transaction on Solana Explorer (devnet)">
            tx {shortSig(position.signature)}
          </a>
        )}
        {time && (
          <span className="replaybar__time" title={time.clock}>
            {time.clock} · {time.ago}
          </span>
        )}
        {position && (
          <span className="replaybar__step">
            {replay.finished ? "End of the match" : `Step ${position.cursor} of ${position.total}`}
          </span>
        )}
        <VerdictMark chain={chain} />
      </div>
    </div>
  );
}
