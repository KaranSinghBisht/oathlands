import { memo } from "react";
import { shortSig } from "../data/sanitize";
import type { GameEvent, Realm } from "../data/types";
import { treatmentOf } from "../effects/kinds";
import { EXPLORER_TX } from "../strings";

export type ChronicleFilter = "key" | "all";

function Line({ e, color }: { e: GameEvent; color: string }) {
  const t = treatmentOf(e.kind);
  if (t.chronicle === "divider") {
    return (
      <li className="chron-round">
        <span>Round {e.round}</span>
      </li>
    );
  }
  const tone = t.chronicle === "loud" ? "is-loud" : t.chronicle === "quiet" ? "is-quiet" : "";
  return (
    <li className={`chron ${tone} ${t.blood ? "is-blood" : ""}`} style={{ ["--realm" as string]: color }}>
      <span className="chron__round">R{e.round}</span>
      <span className="chron__body">
        <span className="chron__text">{e.text}</span>
        {e.why && <span className="chron__why">“{e.why}”</span>}
      </span>
      {e.signature ? (
        <a className="chron__tx" href={EXPLORER_TX(e.signature)} target="_blank" rel="noreferrer noopener" title={`Transaction ${shortSig(e.signature)}`}>
          tx
        </a>
      ) : (
        <span className="chron__tx is-none" />
      )}
    </li>
  );
}

function ChronicleInner({ events, realms, filter }: { events: GameEvent[]; realms: Realm[]; filter: ChronicleFilter }) {
  const colorOf = (seat: number | null) => realms.find((r) => r.seat === seat)?.color ?? "#8a7a60";
  const shown = events.filter((e) => {
    const loudness = treatmentOf(e.kind).chronicle;
    if (loudness === "hidden") return false;
    return filter === "all" || loudness !== "quiet" || !!e.why;
  });
  if (shown.length === 0) return <p className="chronicle__empty">The chronicle is still blank.</p>;
  return (
    <ol className="chronicle">
      {shown.map((e) => (
        <Line key={e.seq} e={e} color={colorOf(e.seat)} />
      ))}
    </ol>
  );
}

export const Chronicle = memo(ChronicleInner);

export function ChronicleSwitch({ value, onChange }: { value: ChronicleFilter; onChange: (v: ChronicleFilter) => void }) {
  return (
    <div className="chron-switch" role="group" aria-label="Chronicle filter">
      <button aria-pressed={value === "key"} className={value === "key" ? "is-on" : ""} onClick={() => onChange("key")}>
        Key
      </button>
      <button aria-pressed={value === "all"} className={value === "all" ? "is-on" : ""} onClick={() => onChange("all")}>
        All
      </button>
    </div>
  );
}
