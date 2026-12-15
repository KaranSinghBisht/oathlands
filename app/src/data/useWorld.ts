// Where a world view comes from, and the hook that keeps it current.
// - relay: polls GET /api/world/:id every 2 seconds. It never pauses on document.hidden: the page runs inside a
//   broadcast iframe that is never focused. A failed poll keeps the last good state and reports `reconnecting`.
// - local: a real bot-only match played in a Web Worker by the rules engine (`/watch/local-<seed>`, `/watch/demo-*`).
// - mock: the scripted mock (`?fixture=1`). fixture: a saved world view (`?fixture=<name>`).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MockMatch } from "../mock";
import type { ChainPosition } from "../replay/chainDriver";
import type { EmptyReason, MarkInfo, Verdict } from "../replay/chainProtocol";
import type { LocalConfig } from "../replay/driver";
import { ReplayClient } from "../replay/client";
import { initialSpeed, localConfig } from "../replay/config";
import { isFixtureName, loadFixture } from "./fixtures";
import { normalizeWorld } from "./normalize";
import { NotFoundError, POLL_MS, START_GRACE_MS, STALE_SNAPSHOT_MS, TIMEOUT_MS, describeError, fetchWorld } from "./relay";
import type { WorldView } from "./types";

export { POLL_MS, apiBase } from "./relay";

export type SourceKind = "relay" | "local" | "mock" | "fixture" | "chain";

export type SourceSpec =
  | { kind: "relay"; matchId: string }
  | { kind: "local"; matchId: string; config: LocalConfig; speed: number }
  | { kind: "mock"; matchId: string; startTick: number }
  | { kind: "fixture"; name: string };

export interface ReplayControls {
  speed: number;
  paused: boolean;
  finished: boolean;
  setSpeed: (speed: number) => void;
  setPaused: (paused: boolean) => void;
}

/** An on-chain match rebuilt from its memo log (`/replay/:matchId`). */
export interface ChainReplay {
  marks: MarkInfo[];
  position: ChainPosition | null;
  verdict: Verdict | null;
  failure: string | null;
  /** Successful transactions without a log entry. */
  unlogged: number;
  /** Set when the match has no usable log: played before replays were recorded, recorded only in part, or played
   * under earlier rules than this build replays. */
  empty: EmptyReason | null;
  seek: (mark: number) => void;
  /** Rises on every jump, so the effects feed starts over instead of replaying the skipped events. */
  epoch: number;
}

export interface WorldFeed {
  world: WorldView | null;
  /** Set when there is no state at all to show. A relay match stays quiet about failures for its first minute. */
  error: string | null;
  notFound: boolean;
  /** The last poll failed while an older world is on screen. */
  reconnecting: boolean;
  /** The board on screen is not live: polls fail, or the relay serves a cached board (`snapshotAgeMs`). */
  stale: boolean;
  /** performance.now() at which the board on screen was confirmed from the chain. */
  freshAt: number;
  source: SourceKind;
  /** performance.now() of the last good update. */
  receivedAt: number;
  /** How long until the next update is expected; new events are spread across it. */
  intervalMs: number;
  replay: ReplayControls | null;
  chain?: ChainReplay;
}

export function sourceFor(matchId: string, search: URLSearchParams): SourceSpec {
  const fixture = search.get("fixture");
  if (fixture === "1") return { kind: "mock", matchId: matchId || "demo", startTick: Math.max(0, Math.min(60, Number(search.get("t")) || 0)) };
  if (isFixtureName(fixture)) return { kind: "fixture", name: fixture };
  const config = localConfig(matchId, search);
  if (config) return { kind: "local", matchId, config, speed: initialSpeed(search) };
  return { kind: "relay", matchId };
}

interface Sink {
  world: (world: WorldView, intervalMs: number) => void;
  fail: (err: unknown) => void;
  done: () => void;
}

function startRelay(matchId: string, sink: Sink): () => void {
  let stopped = false;
  let finished = false;
  let timer = 0;
  let controller: AbortController | null = null;
  const poll = async () => {
    controller = new AbortController();
    const abort = window.setTimeout(() => controller?.abort(), TIMEOUT_MS);
    try {
      const world = await fetchWorld(matchId, controller.signal);
      if (!stopped) {
        sink.world(world, POLL_MS);
        if (world.phase === "finished") {
          finished = true;
          sink.done();
        }
      }
    } catch (err) {
      if (!stopped) sink.fail(err);
    } finally {
      window.clearTimeout(abort);
    }
    if (!stopped && !finished) timer = window.setTimeout(() => void poll(), POLL_MS);
  };
  void poll();
  return () => {
    stopped = true;
    window.clearTimeout(timer);
    controller?.abort();
  };
}

function startMock(matchId: string, startTick: number, sink: Sink): () => void {
  const mock = new MockMatch(matchId, startTick);
  sink.world(normalizeWorld(mock.current()), POLL_MS);
  const id = window.setInterval(() => {
    sink.world(normalizeWorld(mock.next()), POLL_MS);
    if (mock.finished) window.clearInterval(id);
  }, POLL_MS);
  return () => window.clearInterval(id);
}

function startFixture(name: string, sink: Sink): () => void {
  let stopped = false;
  loadFixture(name).then((w) => !stopped && sink.world(w, POLL_MS), (err: unknown) => !stopped && sink.fail(err));
  return () => {
    stopped = true;
  };
}

function startSource(spec: SourceSpec, sink: Sink, client: { current: ReplayClient | null }): () => void {
  if (spec.kind === "relay") return startRelay(spec.matchId, sink);
  if (spec.kind === "mock") return startMock(spec.matchId, spec.startTick, sink);
  if (spec.kind === "fixture") return startFixture(spec.name, sink);
  try {
    client.current = new ReplayClient(spec.config, spec.matchId, spec.speed, {
      onWorld: sink.world, onError: (message) => sink.fail(new Error(message)), onDone: sink.done,
    });
  } catch (err) {
    sink.fail(err);
  }
  return () => {
    client.current?.stop();
    client.current = null;
  };
}

const EMPTY = { world: null, error: null, notFound: false, reconnecting: false, receivedAt: 0, freshAt: 0, intervalMs: POLL_MS };

export function useWorld(spec: SourceSpec): WorldFeed {
  const key = JSON.stringify(spec);
  const specRef = useRef(spec);
  specRef.current = spec;
  const client = useRef<ReplayClient | null>(null);
  const [state, setState] = useState<Omit<WorldFeed, "source" | "replay" | "stale">>(EMPTY);
  const [speed, setSpeedState] = useState(spec.kind === "local" ? spec.speed : 1);
  const [paused, setPausedState] = useState(false);
  const [finished, setFinished] = useState(false);

  useEffect(() => {
    setState(EMPTY);
    setFinished(false);
    const quietUntil = specRef.current.kind === "relay" ? performance.now() + START_GRACE_MS : 0;
    const sink: Sink = {
      world: (world, intervalMs) => {
        const now = performance.now();
        setState({ world, error: null, notFound: false, reconnecting: false, receivedAt: now, freshAt: now - (world.snapshotAgeMs ?? 0), intervalMs });
      },
      fail: (err) =>
        setState((prev) => {
          if (prev.world) return prev.reconnecting ? prev : { ...prev, reconnecting: true };
          // A match is not on chain yet in the moments after it is created: 404 and 5xx are expected then.
          const early = performance.now() < quietUntil;
          return {
            ...prev,
            reconnecting: false,
            error: early ? null : describeError(err),
            notFound: !early && err instanceof NotFoundError,
          };
        }),
      done: () => setFinished(true),
    };
    return startSource(specRef.current, sink, client);
  }, [key]);

  const setSpeed = useCallback((s: number) => {
    setSpeedState(s);
    client.current?.setSpeed(s);
  }, []);
  const setPaused = useCallback((p: boolean) => {
    setPausedState(p);
    client.current?.setPaused(p);
  }, []);
  const replay = useMemo(
    () => (spec.kind === "local" ? { speed, paused, finished, setSpeed, setPaused } : null),
    [spec.kind, speed, paused, finished, setSpeed, setPaused],
  );
  const stale = state.reconnecting || (state.world?.snapshotAgeMs ?? 0) > STALE_SNAPSHOT_MS;
  return { ...state, stale, source: spec.kind, replay };
}
