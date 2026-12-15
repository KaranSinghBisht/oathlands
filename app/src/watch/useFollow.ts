// Which events the follow camera should visit. The first world view is history, same as the cue feed, and events
// that arrive while following is off are marked seen so turning it on later does not replay the match. A shot whose
// reason (`why`) reaches the relay a poll later is sent again with it, and the director updates it in place.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cleanText } from "../data/sanitize";
import type { GameEvent, Stock, WorldView } from "../data/types";
import { landIds, rememberStock, shotsFrom, type FollowShot } from "../effects/readout";

/** Shots without a reason yet, kept so a reason on a later poll can still reach them. */
const AWAITING_WHY_MAX = 48;

function leadSeat(world: WorldView): number | null {
  const alive = world.realms.filter((r) => r.status === "alive").sort((a, b) => a.rank - b.rank);
  return alive[0]?.seat ?? world.realms[0]?.seat ?? null;
}

/** Earlier shots whose event now carries a reason, each sent again with it. */
function lateReasons(events: GameEvent[], awaiting: Map<number, FollowShot>): FollowShot[] {
  const out: FollowShot[] = [];
  for (const e of events) {
    const shot = e.why ? awaiting.get(e.seq) : undefined;
    if (!shot) continue;
    awaiting.delete(e.seq);
    out.push({ ...shot, why: cleanText(e.why, 140) });
  }
  return out;
}

function remember(awaiting: Map<number, FollowShot>, shots: FollowShot[]): void {
  for (const s of shots) if (!s.why) awaiting.set(s.seq, s);
  for (const seq of awaiting.keys()) {
    if (awaiting.size <= AWAITING_WHY_MAX) break;
    awaiting.delete(seq);
  }
}

interface Memory {
  key: string;
  seen: Set<number>;
  stocks: Map<number, Stock>;
  awaiting: Map<number, FollowShot>;
  shotSeqs: Set<number>;
  batch: number;
  boot: boolean;
}

const blank = (key: string): Memory => ({
  key, seen: new Set(), stocks: new Map(), awaiting: new Map(), shotSeqs: new Set(), batch: 0, boot: true,
});

interface Take {
  seat: number | null;
  enabled: boolean;
  /** Treat the first view's events as news rather than history. */
  news: boolean;
}

/** Shots for one world view: its new events, plus earlier shots whose reason has now arrived. Null while off. */
function take(mem: Memory, world: WorldView, t: Take): FollowShot[] | null {
  const prev = new Map(mem.stocks);
  const fresh = world.events.filter((e) => !mem.seen.has(e.seq));
  for (const e of fresh) mem.seen.add(e.seq);
  const first = mem.boot;
  mem.boot = false;
  rememberStock(mem.stocks, world);
  mem.batch += 1;
  if (!t.enabled) {
    mem.awaiting.clear();
    return null;
  }
  if ((first && !t.news) || t.seat === null) return [];
  const late = lateReasons(world.events, mem.awaiting);
  // Even when the first view is news, only this round's events are: earlier rounds are history to any viewer.
  const news = first ? fresh.filter((e) => e.round === world.round) : fresh;
  const next = shotsFrom(news, world, t.seat, prev, mem.batch);
  for (const s of next) mem.shotSeqs.add(s.seq);
  remember(mem.awaiting, next);
  return [...next, ...late];
}

/**
 * `fromLobby`: the page watched this match start, so the first map view's events are news, not history. That is the
 * stream's case: Byte opens the page as the match is created, and the agent's first order can land before the page
 * sees round 1. After a replay jump (`resetKey`) the first view is history again.
 */
export function useFollow(world: WorldView | null, seat: number | null, enabled: boolean, resetKey = 0, fromLobby = false) {
  const [shots, setShots] = useState<FollowShot[]>([]);
  const [shown, setShown] = useState<FollowShot | null>(null);
  const mem = useRef<Memory>(blank(""));

  useEffect(() => {
    if (!world) return;
    const key = `${world.matchId}#${resetKey}`;
    if (mem.current.key !== key) {
      mem.current = blank(key);
      setShots([]);
      setShown(null);
    }
    const next = take(mem.current, world, { seat, enabled, news: fromLobby && resetKey === 0 });
    if (next === null) {
      setShots((cur) => (cur.length ? [] : cur));
      setShown((cur) => (cur ? null : cur));
    } else if (next.length) setShots(next);
  }, [world, enabled, seat, resetKey, fromLobby]);

  const onShow = useCallback((shot: FollowShot | null) => {
    setShown((cur) => (cur?.id === shot?.id && cur?.why === shot?.why && cur?.text === shot?.text ? cur : shot));
  }, []);

  /** True for an event the follow camera took as a shot, so its banner plays with that shot instead of on its own. */
  const isShot = useCallback((seq: number) => mem.current.shotSeqs.has(seq), []);

  return { shots, shown, onShow, isShot };
}

/**
 * Follow turns itself on once the page is opened for an agent (`?as=`), and stays off if the viewer switches it off.
 * When the name matches no realm it follows the leader.
 */
export function useStreamFollow(
  world: WorldView,
  asSeat: number | null,
  viewSeat: number | null,
  resetKey = 0,
  autoFollow = asSeat !== null,
  fromLobby = false,
) {
  // On from the first render when it will turn itself on anyway, so the first view's events are not skipped.
  const [on, setOn] = useState(() => autoFollow && world.realms.length > 0);
  const armed = useRef(on);
  const matchId = useRef(world.matchId);
  useEffect(() => {
    if (matchId.current !== world.matchId) {
      matchId.current = world.matchId;
      armed.current = false;
      setOn(false);
    }
    if (autoFollow && !armed.current && world.realms.length > 0) {
      armed.current = true;
      setOn(true);
    }
  }, [world.matchId, world.realms.length, autoFollow]);
  const seat = asSeat ?? viewSeat ?? leadSeat(world);
  const follow = useFollow(world, seat, on, resetKey, fromLobby);
  const frameTiles = useMemo(() => (seat === null ? [] : landIds(world, seat)), [world, seat]);
  const realm = world.realms.find((r) => r.seat === seat) ?? null;
  return { on, setOn, seat, realm, frameTiles, ...follow };
}
