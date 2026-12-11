// Stream chrome that has to stay inside Byte's safe area: standings, the followed realm's stock, the
// action caption, and the follow toggle. The safe-area mask is only drawn for screenshots.

import { useEffect, useRef, useState } from "react";
import type { Realm, Stock, WorldView } from "../data/types";
import type { FollowShot } from "../effects/readout";
import { RESOURCE_KEYS, type ResourceKey } from "../effects/readout";
import { Emblem } from "../emblems/Emblem";
import { FOLLOW_OFF, FOLLOW_ON, RESOURCE_LABEL } from "../strings";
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
    if (Object.keys(next).length === 0) return;
    setDelta(next);
    const t = window.setTimeout(() => setDelta({}), 2500);
    return () => window.clearTimeout(t);
  }, [realm.stock]);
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

export function StreamStandings({ world, highlight }: { world: WorldView; highlight: number | null }) {
  const sorted = world.realms.slice().sort((a, b) => a.rank - b.rank || a.seat - b.seat);
  return (
    <ol className="stream-standings" aria-label="Standings">
      {sorted.map((r) => (
        <li key={r.seat} className={r.seat === highlight ? "is-you" : ""} style={{ ["--realm" as string]: r.color }}>
          <span className="stream-standings__rank">{r.rank}</span>
          <Emblem kind={r.emblem} color={r.color} size={22} dim={r.status === "eliminated"} title={r.realm} />
          <span className="stream-standings__renown" title="Renown">{r.renown}</span>
        </li>
      ))}
    </ol>
  );
}

export function StreamTop({
  world,
  highlight,
  realm,
  followOn,
  onToggle,
  showStock,
}: {
  world: WorldView;
  highlight: number | null;
  realm: Realm | null;
  followOn: boolean;
  onToggle: () => void;
  showStock: boolean;
}) {
  return (
    <div className="stream-top">
      <div className="stream-top__bar">
        <StreamStandings world={world} highlight={highlight} />
        <FollowChip realm={realm} on={followOn} onToggle={onToggle} />
      </div>
      {realm && showStock ? <ResourceStrip key={realm.seat} realm={realm} /> : null}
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
