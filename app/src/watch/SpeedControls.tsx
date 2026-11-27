import type { ReplayControls } from "../data/useWorld";
import { SPEEDS } from "../replay/protocol";

export function PlayPauseIcon({ paused }: { paused: boolean }) {
  return (
    <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden>
      {paused ? <path d="M3 1.5 L10.5 6 L3 10.5 Z" fill="currentColor" /> : (
        <>
          <rect x="2" y="1.5" width="3" height="9" rx="0.6" fill="currentColor" />
          <rect x="7" y="1.5" width="3" height="9" rx="0.6" fill="currentColor" />
        </>
      )}
    </svg>
  );
}

/** Pause and speed for local replays only; the live on-chain view has no controls. */
export function SpeedControls({ replay }: { replay: ReplayControls }) {
  const label = replay.finished ? "Replay finished" : replay.paused ? "Paused" : `Playing at ${replay.speed}×`;
  return (
    <div className="speed" role="group" aria-label="Replay speed">
      <button
        className={replay.paused ? "speed__btn is-on" : "speed__btn"}
        aria-pressed={replay.paused}
        title={replay.paused ? "Resume" : "Pause"}
        aria-label={replay.paused ? "Resume" : "Pause"}
        disabled={replay.finished}
        onClick={() => replay.setPaused(!replay.paused)}
      >
        <PlayPauseIcon paused={replay.paused} />
      </button>
      {SPEEDS.map((s) => (
        <button
          key={s}
          className={!replay.paused && replay.speed === s ? "speed__btn is-on" : "speed__btn"}
          aria-pressed={!replay.paused && replay.speed === s}
          disabled={replay.finished}
          onClick={() => {
            replay.setSpeed(s);
            if (replay.paused) replay.setPaused(false);
          }}
        >
          {s}×
        </button>
      ))}
      <span className="speed__state" aria-live="polite">
        {label}
      </span>
    </div>
  );
}
