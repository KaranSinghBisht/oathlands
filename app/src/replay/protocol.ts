// Messages between the page and the replay worker.

import type { LocalConfig } from "./driver";

export type ToWorker =
  | { type: "start"; config: LocalConfig; matchId: string; speed: number }
  | { type: "speed"; speed: number }
  | { type: "pause"; paused: boolean };

export type FromWorker =
  | { type: "world"; json: string; intervalMs: number }
  | { type: "error"; message: string }
  | { type: "done" };

export const SPEEDS = [1, 2, 4] as const;

/** Match-time pacing at 1×: orders that change the map get a quarter second, paperwork less. */
export const ORDER_MS = 250;
export const PAPER_MS = 110;
export const ROUND_MS = 900;
export const LOBBY_MS = 1200;

const MAP_ORDERS = new Set(["move", "foundCity", "build", "recruit", "upgradeCity"]);

export function delayFor(kind: "order" | "round", order: string | undefined): number {
  if (kind === "round") return ROUND_MS;
  return order && MAP_ORDERS.has(order) ? ORDER_MS : PAPER_MS;
}
