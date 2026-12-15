// Stream chrome that has to stay inside Byte's safe area: standings, the followed realm's stock, the
// action caption, and the follow toggle. The safe-area mask is only drawn for screenshots.

import { useEffect, useRef, useState } from "react";
import type { Realm, Stock, WorldView } from "../data/types";
import type { FollowShot } from "../effects/readout";
import { teamColor } from "./teams";
import type { Thinking } from "./useThinking";
import { RESOURCE_KEYS, type ResourceKey } from "../effects/readout";
import { Emblem } from "../emblems/Emblem";
import { FOLLOW_OFF, FOLLOW_ON, LIVE_TEXT, RESOURCE_LABEL } from "../strings";
import { Icon, type IconName } from "../ui/icons";

const ICONS: Record<ResourceKey, IconName> = {
  grain: "wheat",
  timber: "lumber",
  iron: "iron",
  gold: "gold",
  lore: "lore",
};

export function FollowChip({ realm, on, onToggle }: { realm: Realm | null; on: boolean; onToggle: () => void }) {
  const name = realm?.realm ?? "the leader";
  return (
    <button
      type="button"
      className={on ? "follow-chip is-on" : "follow-chip"}
      aria-pressed={on}
      onClick={onToggle}
    >
      {on && realm ? <Emblem kind={realm.emblem} color={realm.color} size={18} /> : null}
      <span>{on ? `${FOLLOW_ON} ${name}` : FOLLOW_OFF}</span>
      {on && realm ? <StewardTag realm={realm} /> : null}
    </button>
  );
}

export function ActionCaption({ shot, world }: { shot: FollowShot; world: WorldView }) {
  const realm = world.realms.find((r) => r.seat === shot.seat);
  if (!realm) return null;
  return (
    <div className="action-cap" style={{ ["--realm" as string]: realm.color }}>
      <Emblem kind={realm.emblem} color={realm.color} size={36} />
      <div className="action-cap__text">
        <div className="action-cap__what">{shot.text}</div>
        {shot.why ? <div className="action-cap__why">{shot.why}</div> : null}
      </div>
    </div>
  );
}

const DELTA_MS = 2500;

function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function thinkingText(t: Thinking): string {
  const name = t.realm.realm;
  if (t.quietMs === null) return LIVE_TEXT.thinking(name);
  const quietFor = clock(t.quietMs / 1000);
  return t.endsInS >= 1 ? LIVE_TEXT.quiet(name, quietFor, clock(t.endsInS)) : LIVE_TEXT.quietDue(name, quietFor);
}

/** `leaving`: the realm just acted; the line fades out in place while its caption comes in. */
export function ThinkingLine({ thinking, leaving }: { thinking: Thinking; leaving: boolean }) {
  const { realm } = thinking;
  return (
    <div
      className={leaving ? "thinking-line is-leaving" : "thinking-line"}
      role="status"
      style={{ ["--realm" as string]: realm.color }}
    >
      <Emblem kind={realm.emblem} color={realm.color} size={22} />
      <span>{thinkingText(thinking)}</span>
    </div>
  );
}

function StewardTag({ realm }: { realm: Realm }) {
  return realm.steward ? <span className="steward-tag">{LIVE_TEXT.stewardTag}</span> : null;
}

export function ResourceStrip({ realm }: { realm: Realm }) {
  const prev = useRef<Stock>(realm.stock);
  const [delta, setDelta] = useState<Partial<Record<ResourceKey, number>>>({});
  useEffect(() => {
    const next: Partial<Record<ResourceKey, number>> = {};
    for (const key of RESOURCE_KEYS) {
      const d = realm.stock[key] - prev.current[key];
      if (d !== 0) next[key] = d;
    }
    prev.current = realm.stock;
    if (Object.keys(next).length > 0) setDelta(next);
  }, [realm.stock]);
  // The marker's own timer: a later poll with the same stock re-renders the strip but must not keep it up.
  useEffect(() => {
    if (Object.keys(delta).length === 0) return;
    const t = window.setTimeout(() => setDelta({}), DELTA_MS);
    return () => window.clearTimeout(t);
  }, [delta]);
  return (
    <ul className="stock-strip" aria-label={`${realm.realm} resources`}>
      {RESOURCE_KEYS.map((key) => {
        const d = delta[key];
        const cls = d === undefined ? "stock-strip__n" : d > 0 ? "stock-strip__n is-up" : "stock-strip__n is-down";
        return (
          <li key={key} title={RESOURCE_LABEL[key]}>
            <Icon name={ICONS[key]} />
            <span className={cls}>{realm.stock[key]}</span>
            {d !== undefined ? <span className={d > 0 ? "stock-strip__d is-up" : "stock-strip__d is-down"}>{d > 0 ? `+${d}` : d}</span> : null}
          </li>
        );
      })}
    </ul>
  );
}

/** The round waits on this realm's agent. A steward-run seat is played by the house AI, so it is never marked. */
function waitsOn(r: Realm, playing: boolean): boolean {
  return playing && r.status === "alive" && !r.steward && r.turnEnded === false;
}

function chipClass(r: Realm, highlight: number | null, playing: boolean): string {
  const marks = [r.seat === highlight && "is-you", waitsOn(r, playing) && "is-open", r.team !== null && "has-team"];
  return marks.filter(Boolean).join(" ");
}

export function StreamStandings({ world, highlight }: { world: WorldView; highlight: number | null }) {
  const sorted = world.realms.slice().sort((a, b) => a.rank - b.rank || a.seat - b.seat);
  const playing = world.phase === "playing";
  return (
    <ol className="stream-standings" aria-label="Standings">
      {sorted.map((r) => (
        <li
          key={r.seat}
          className={chipClass(r, highlight, playing)}
          style={{ ["--realm" as string]: r.color, ["--team" as string]: teamColor(r.team) ?? "transparent" }}
          title={waitsOn(r, playing) ? `${r.realm}: ${LIVE_TEXT.turnOpen}` : r.realm}
        >
          <span className="stream-standings__rank">{r.rank}</span>
          <Emblem kind={r.emblem} color={r.color} size={22} dim={r.status === "eliminated"} title={r.realm} />
          <span className="stream-standings__renown" title="Renown">{r.renown}</span>
          <StewardTag realm={r} />
        </li>
      ))}
    </ol>
  );
}

interface StreamTopProps {
  world: WorldView;
  highlight: number | null;
  realm: Realm | null;
  followOn: boolean;
  onToggle: () => void;
  showStock: boolean;
  /** Why `?as=` is not being followed, when it names no single realm. */
  notice: string | null;
  /** Reopens the victory card once it has closed; lives in the bar so nothing can sit on top of it. */
  onShowVictory: (() => void) | null;
}

export function StreamTop({ world, highlight, realm, followOn, onToggle, showStock, notice, onShowVictory }: StreamTopProps) {
  return (
    <div className="stream-top">
      <div className="stream-top__bar">
        <StreamStandings world={world} highlight={highlight} />
        <div className="stream-top__buttons">
          {onShowVictory && (
            <button type="button" className="btn btn--small final-btn" onClick={onShowVictory}>
              {LIVE_TEXT.finalStandings}
            </button>
          )}
          <FollowChip realm={realm} on={followOn} onToggle={onToggle} />
        </div>
      </div>
      {realm && showStock ? <ResourceStrip key={realm.seat} realm={realm} /> : null}
      {notice && <div className="as-note">{notice}</div>}
    </div>
  );
}

/** Translucent covers over the avatar (right 27%) and the subtitle band (bottom 18% of the left 70%). */
export function SafeMask() {
  return (
    <div className="safe-debug" aria-hidden>
      <div className="safe-debug__avatar" />
      <div className="safe-debug__subs" />
    </div>
  );
}
