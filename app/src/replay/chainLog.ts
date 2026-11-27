// The on-chain replay log: GET {VITE_API_BASE}/api/replay/:matchId (CONTRACT.md §6). Every field is checked before
// the worker replays it; anything malformed makes the whole log unusable rather than half-replayed.

import { cleanSignature } from "../data/sanitize";

export interface ChainEntry {
  signature: string;
  slot: number;
  /** The Clock timestamp the transaction's instructions saw. */
  time: number;
  blockTime: number | null;
  memo: string;
}

export interface ChainLog {
  matchId: string;
  programId: string;
  finished: boolean;
  account: "open" | "closed";
  stateHash: string | null;
  seed: string | null;
  entries: ChainEntry[];
  unlogged: number;
  failed: number;
  /** The rules version the match was created under, when the log starts with its creation. */
  rulesVersion: number | null;
}

export class LogMissingError extends Error {
  constructor() {
    super("No match with that ID was found.");
    this.name = "LogMissingError";
  }
}

const MEMO = /^oath1:[A-Za-z0-9_-]{6,4000}$/;
const HEX32 = /^[0-9a-f]{64}$/;
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

const whole = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function entry(raw: unknown): ChainEntry {
  const e = (raw ?? {}) as Record<string, unknown>;
  const signature = cleanSignature(e.signature);
  if (!signature || !whole(e.slot) || !whole(e.time) || typeof e.memo !== "string" || !MEMO.test(e.memo)) {
    throw new Error("The replay log has an entry the page cannot read.");
  }
  return { signature, slot: e.slot, time: e.time, blockTime: whole(e.blockTime) ? e.blockTime : null, memo: e.memo };
}

export function parseLog(body: unknown): ChainLog {
  const raw = (body ?? {}) as Record<string, unknown>;
  if (!Array.isArray(raw.entries) || typeof raw.matchId !== "string" || typeof raw.programId !== "string" ||
      !BASE58.test(raw.programId)) {
    throw new Error("The match server did not send a replay log.");
  }
  const hex = (value: unknown) => (typeof value === "string" && HEX32.test(value) ? value : null);
  return {
    matchId: raw.matchId.slice(0, 64),
    programId: raw.programId,
    finished: raw.finished === true,
    account: raw.account === "closed" ? "closed" : "open",
    stateHash: hex(raw.stateHash),
    seed: hex(raw.seed),
    entries: raw.entries.slice(0, 20_000).map(entry),
    unlogged: whole(raw.unlogged) ? raw.unlogged : 0,
    failed: whole(raw.failed) ? raw.failed : 0,
    rulesVersion: whole(raw.rulesVersion) && raw.rulesVersion > 0 ? raw.rulesVersion : null,
  };
}

export async function fetchLog(base: string, matchId: string, signal?: AbortSignal): Promise<ChainLog> {
  let res: Response;
  try {
    res = await fetch(`${base}/api/replay/${encodeURIComponent(matchId)}`, { signal, headers: { accept: "application/json" } });
  } catch {
    throw new Error("Could not reach the match server.");
  }
  if (res.status === 404) throw new LogMissingError();
  if (res.status === 429) throw new Error("Too many replays were requested. Try again in a minute.");
  if (!res.ok) throw new Error(`The match server could not load this replay (${res.status}). Try again shortly.`);
  return parseLog(await res.json().catch(() => null));
}
