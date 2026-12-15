// Shows announcements one at a time across the top of the map. Betrayals and wars jump the queue, a long queue plays
// faster, and anything left waiting too long is dropped so the banner never lags the map. One clock drives it all.
// While the follow camera runs, a banner belongs to the shot for its own event (`pinned`), and nothing else is shown
// over a caption (`hold`), so the banner and the caption always describe the same moment.

import { useEffect, useState } from "react";
import type { WorldView } from "../data/types";
import { Emblem } from "../emblems/Emblem";
import type { Announcement, Tone } from "./announce";

const TICK_MS = 200;
// Hold times are counted in ticks, not wall time, so a main-thread stall can't cut a banner short.
const SHOW_TICKS = 19;
const FAST_TICKS = 12;
const STALE_MS = 14_000;
const PRIORITY: Record<Tone, number> = { blood: 0, sky: 1, ink: 1, gold: 2 };

interface Slot {
  current: Announcement | null;
  ticks: number;
  shown: ReadonlySet<string>;
}

interface Gate {
  hold: boolean;
  skip: ((a: Announcement) => boolean) | undefined;
}

function advance(prev: Slot, items: Announcement[], now: number, gate: Gate): Slot {
  if (gate.hold) return prev.current ? { ...prev, current: null } : prev;
  const queue = items
    .filter((a) => !prev.shown.has(a.id) && a.at <= now && now - a.at < STALE_MS && !gate.skip?.(a))
    .sort((a, b) => PRIORITY[a.tone] - PRIORITY[b.tone] || a.at - b.at);
  const hold = queue.length > 0 ? FAST_TICKS : SHOW_TICKS;
  if (prev.current && prev.ticks < hold) return { ...prev, ticks: prev.ticks + 1 };
  if (queue.length === 0) return prev.current ? { ...prev, current: null } : prev;
  const next = queue[0];
  return { current: next, ticks: 0, shown: new Set(prev.shown).add(next.id) };
}

interface Props {
  items: Announcement[];
  world: WorldView;
  /** The banner of the follow shot on screen; shown for as long as that shot is. */
  pinned?: Announcement | null;
  /** A caption about something else is on screen: start nothing, and take down what is showing. */
  hold?: boolean;
  /** Announcements that only ever show with their own follow shot. */
  skip?: (a: Announcement) => boolean;
}

export function AnnouncementBanner({ items, world, pinned = null, hold = false, skip }: Props) {
  const [slot, setSlot] = useState<Slot>({ current: null, ticks: 0, shown: new Set() });

  useEffect(() => {
    if (items.length === 0 && slot.current === null) return;
    const gate = { hold: hold || pinned !== null, skip };
    const id = window.setInterval(() => setSlot((prev) => advance(prev, items, performance.now(), gate)), TICK_MS);
    return () => window.clearInterval(id);
  }, [items, slot.current, hold, pinned, skip]);

  const current = pinned ?? slot.current;
  if (!current) return null;
  const realm = (seat: number | null) => world.realms.find((r) => r.seat === seat);
  const a = realm(current.seat);
  const b = realm(current.other);
  return (
    <div className={`announce announce--${current.tone}`} key={current.id} role="status" aria-live="polite">
      {a && <Emblem kind={a.emblem} color={a.color} size={44} />}
      <div className="announce__text">
        <div className="announce__title">{current.title}</div>
        <div className="announce__sub">{current.sub}</div>
      </div>
      {b && <Emblem kind={b.emblem} color={b.color} size={44} />}
    </div>
  );
}
