// Polls the world view every 2 seconds. Never pauses on document.hidden: the page runs inside a broadcast iframe that
// is never focused. On a failed poll it keeps the last good state and reports `reconnecting`.

import { useEffect, useRef, useState } from "react";
import { MockMatch, isMockMatch } from "../mock";
import { normalizeWorld } from "./normalize";
import type { WorldView } from "./types";

export const POLL_MS = 2000;
const TIMEOUT_MS = 6000;

export interface WorldFeed {
  world: WorldView | null;
  /** Set when there is no state at all to show. */
  error: string | null;
  reconnecting: boolean;
  mock: boolean;
  /** performance.now() of the last good update. */
  receivedAt: number;
}

export function apiBase(): string {
  const base = (import.meta.env.VITE_API_BASE as string | undefined) ?? "";
  return base.replace(/\/+$/, "");
}

async function fetchWorld(matchId: string, signal: AbortSignal): Promise<WorldView> {
  const res = await fetch(`${apiBase()}/api/world/${encodeURIComponent(matchId)}`, {
    signal,
    cache: "no-store",
    headers: { accept: "application/json" },
  });
  if (res.status === 404) throw new Error("No match with that ID was found.");
  if (!res.ok) throw new Error(`The match server answered ${res.status}.`);
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new Error("The match server did not send a world view.");
  }
  return normalizeWorld(body);
}

function describe(err: unknown): string {
  if (err instanceof DOMException && err.name === "AbortError") return "The match server took too long to answer.";
  if (err instanceof TypeError) return "Could not reach the match server.";
  return err instanceof Error ? err.message : "Something went wrong while loading the match.";
}

export function useWorld(matchId: string, opts: { fixture: boolean; startTick: number }): WorldFeed {
  const mock = isMockMatch(matchId, opts.fixture);
  const [feed, setFeed] = useState<WorldFeed>({ world: null, error: null, reconnecting: false, mock, receivedAt: 0 });
  const mockRef = useRef<MockMatch | null>(null);

  useEffect(() => {
    let stopped = false;
    let timer = 0;
    let controller: AbortController | null = null;
    mockRef.current = mock ? new MockMatch(matchId || "demo", opts.startTick) : null;

    const poll = async (first: boolean) => {
      controller = new AbortController();
      const abort = window.setTimeout(() => controller?.abort(), TIMEOUT_MS);
      try {
        const m = mockRef.current;
        const world = m ? normalizeWorld(first ? m.current() : m.next()) : await fetchWorld(matchId, controller.signal);
        if (stopped) return;
        setFeed({ world, error: null, reconnecting: false, mock, receivedAt: performance.now() });
      } catch (err) {
        if (stopped) return;
        setFeed((prev) => ({ ...prev, reconnecting: prev.world !== null, error: prev.world ? null : describe(err) }));
      } finally {
        window.clearTimeout(abort);
      }
      if (!stopped) timer = window.setTimeout(() => void poll(false), POLL_MS);
    };
    void poll(true);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      controller?.abort();
    };
  }, [matchId, mock, opts.startTick]);

  return feed;
}
