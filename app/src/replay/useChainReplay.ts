// The world feed for /replay/:matchId: a finished on-chain match rebuilt in a worker from its memo log.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiBase, type ChainReplay, type WorldFeed } from "../data/useWorld";
import type { WorldView } from "../data/types";
import type { ChainPosition } from "./chainDriver";
import { ChainClient } from "./chainClient";
import type { MarkInfo, Verdict } from "./chainProtocol";

type Status = { marks: MarkInfo[]; verdict: Verdict | null; failure: string | null; unlogged: number };
type View = { world: WorldView | null; receivedAt: number; intervalMs: number; position: ChainPosition | null };

const NO_STATUS: Status = { marks: [], verdict: null, failure: null, unlogged: 0 };
const NO_VIEW: View = { world: null, receivedAt: 0, intervalMs: 900, position: null };

export function chainSpeed(search: URLSearchParams): number {
  const s = Number(search.get("speed"));
  return s === 2 || s === 4 || s === 8 ? s : 1;
}

export function useChainReplay(matchId: string, initialSpeed: number): WorldFeed {
  const client = useRef<ChainClient | null>(null);
  const [view, setView] = useState<View>(NO_VIEW);
  const [status, setStatus] = useState<Status>(NO_STATUS);
  const [problem, setProblem] = useState<{ error: string | null; notFound: boolean; empty: ChainReplay["empty"] }>({
    error: null, notFound: false, empty: null,
  });
  const [speed, setSpeedState] = useState(initialSpeed);
  const [paused, setPausedState] = useState(false);
  const [finished, setFinished] = useState(false);
  const [epoch, setEpoch] = useState(0);

  useEffect(() => {
    const c = new ChainClient(apiBase(), matchId, initialSpeed, {
      onReady: (info) => setStatus(info),
      onWorld: (world, intervalMs, position, reset) => {
        if (reset) setEpoch((e) => e + 1);
        setView({ world, receivedAt: performance.now(), intervalMs, position });
      },
      onEmpty: (empty) => setProblem({ error: null, notFound: false, empty }),
      onMissing: () => setProblem({ error: null, notFound: true, empty: null }),
      onError: (error) => setProblem({ error, notFound: false, empty: null }),
      onDone: setFinished,
    });
    client.current = c;
    return () => {
      c.stop();
      client.current = null;
    };
    // The initial speed only seeds the worker; later changes go through setSpeed.
  }, [matchId]);

  const setSpeed = useCallback((s: number) => {
    setSpeedState(s);
    client.current?.setSpeed(s);
  }, []);
  const setPaused = useCallback((p: boolean) => {
    setPausedState(p);
    client.current?.setPaused(p);
  }, []);
  const seek = useCallback((mark: number) => client.current?.seek(mark), []);

  const replay = useMemo(() => ({ speed, paused, finished, setSpeed, setPaused }), [speed, paused, finished, setSpeed, setPaused]);
  const chain = useMemo<ChainReplay>(
    () => ({ ...status, position: view.position, empty: problem.empty, seek, epoch }),
    [status, view.position, problem.empty, seek, epoch],
  );
  return {
    world: view.world,
    error: view.world ? null : problem.error,
    notFound: problem.notFound,
    reconnecting: false,
    stale: false,
    source: "chain",
    receivedAt: view.receivedAt,
    freshAt: view.receivedAt,
    intervalMs: view.intervalMs,
    replay,
    chain,
  };
}
