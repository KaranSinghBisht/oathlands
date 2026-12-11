// Which events the follow camera should visit. The first world view is history, same as the cue feed, and events
// that arrive while following is off are marked seen so turning it on later does not replay the match.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Stock, WorldView } from "../data/types";
import { landIds, rememberStock, shotsFrom, type FollowShot } from "../effects/readout";

function leadSeat(world: WorldView): number | null {
  const alive = world.realms.filter((r) => r.status === "alive").sort((a, b) => a.rank - b.rank);
  return alive[0]?.seat ?? world.realms[0]?.seat ?? null;
}

export function useFollow(world: WorldView | null, seat: number | null, enabled: boolean, resetKey = 0) {
  const [shots, setShots] = useState<FollowShot[]>([]);
  const [shown, setShown] = useState<FollowShot | null>(null);
  const seen = useRef(new Set<number>());
  const stocks = useRef(new Map<number, Stock>());
  const boot = useRef(true);
  const match = useRef<string | null>(null);

  useEffect(() => {
    if (!world) return;
    const key = `${world.matchId}#${resetKey}`;
    if (match.current !== key) {
      match.current = key;
      seen.current = new Set();
      stocks.current = new Map();
      boot.current = true;
      setShots([]);
      setShown(null);
    }
    const prev = new Map(stocks.current);
    const fresh = world.events.filter((e) => !seen.current.has(e.seq));
    for (const e of fresh) seen.current.add(e.seq);
    const first = boot.current;
    boot.current = false;
    rememberStock(stocks.current, world);
    if (!enabled) {
      setShots((cur) => (cur.length ? [] : cur));
      setShown((cur) => (cur ? null : cur));
      return;
    }
    if (first || seat === null || fresh.length === 0) return;
    const next = shotsFrom(fresh, world, seat, prev);
    if (next.length) setShots(next.slice(-6));
  }, [world, enabled, seat, resetKey]);

  const onShow = useCallback((shot: FollowShot | null) => {
    setShown((cur) => (cur?.id === shot?.id ? cur : shot));
  }, []);

  return { shots, shown, onShow };
}

/** Follow turns itself on once when `?as=` names a realm, and stays off if the viewer switches it off. */
export function useStreamFollow(world: WorldView, asSeat: number | null, viewSeat: number | null, resetKey = 0) {
  const [on, setOn] = useState(false);
  const armed = useRef(false);
  const matchId = useRef(world.matchId);
  useEffect(() => {
    if (matchId.current !== world.matchId) {
      matchId.current = world.matchId;
      armed.current = false;
      setOn(false);
    }
    if (asSeat !== null && !armed.current) {
      armed.current = true;
      setOn(true);
    }
  }, [world.matchId, asSeat]);
  const seat = asSeat ?? viewSeat ?? leadSeat(world);
  const follow = useFollow(world, seat, on, resetKey);
  const frameTiles = useMemo(() => (seat === null ? [] : landIds(world, seat)), [world, seat]);
  const realm = world.realms.find((r) => r.seat === seat) ?? null;
  return { on, setOn, seat, realm, frameTiles, ...follow };
}
