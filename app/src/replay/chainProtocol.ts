// Messages between the page and the on-chain replay worker.

import type { ChainPosition } from "./chainDriver";

/** Why a match has no replay: played before replays were logged, logged from partway in, or under earlier rules. */
export type EmptyReason = "unrecorded" | "partial" | "rules";

/** What the replay can say about itself against the chain. */
export type Verdict = "verified" | "differs" | "live" | "closed" | "failed" | "unchecked";

export interface MarkInfo {
  label: string;
  round: number;
}

export type ChainToWorker =
  | { type: "start"; base: string; matchId: string; speed: number }
  | { type: "speed"; speed: number }
  | { type: "pause"; paused: boolean }
  | { type: "seek"; mark: number };

export type ChainFromWorker =
  | { type: "ready"; marks: MarkInfo[]; verdict: Verdict; failure: string | null; unlogged: number }
  | { type: "world"; json: string; intervalMs: number; position: ChainPosition; reset: boolean }
  | { type: "empty"; reason: EmptyReason }
  | { type: "missing" }
  | { type: "error"; message: string }
  | { type: "done"; done: boolean };

export const CHAIN_SPEEDS = [1, 2, 4, 8] as const;
