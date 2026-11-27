import { createHash } from "node:crypto";
import type { ConfirmedSignatureInfo } from "@solana/web3.js";
import * as wasm from "../../wasm/node/oathlands.js";
import { slotClocks } from "./clock.ts";
import { programId } from "./config.ts";
import { HttpError, reportError, type Request } from "./http.ts";
import { checkReplayLimits } from "./limits.ts";
import { matchHeader, matchSeed, readMatch, type Match, type Snapshot } from "./program.ts";
import { rpc } from "./rpc.ts";

const PREFIX = "oath1:";
const PAGE = 1_000;
const MAX_PAGES = 8;
const FOREVER = "public, max-age=31536000, immutable";
const LIVE = "public, max-age=2, s-maxage=4";

/** `time` is the Clock timestamp the transaction's instructions saw; `blockTime` is its own block's time. */
export type LogEntry = { signature: string; slot: number; time: number | null; blockTime: number | null; memo: string };
export type ReplayLog = {
  matchId: string;
  programId: string;
  /** The account is finished, or closed: nothing more can happen to this match. */
  finished: boolean;
  account: "open" | "closed";
  /** SHA-256 (hex) of the account's state bytes after the 8-byte discriminator, when the account exists. */
  stateHash: string | null;
  seed: string | null;
  entries: LogEntry[];
  /** Successful transactions without a log memo: older relay versions, or someone else's instruction. */
  unlogged: number;
  failed: number;
  /** The rules version the match was created under (1 for logs from before versions were recorded); null when the
   * log does not start with the match's creation. */
  rulesVersion: number | null;
  /** The rules version this relay replays with. */
  engineRulesVersion: number;
  /** A plain sentence when the log cannot be replayed with these rules; null otherwise. */
  notice: string | null;
};
type Row = ConfirmedSignatureInfo & { transactionIndex?: number };
type Cached = { expires: number; value: Promise<{ log: ReplayLog; cache: string }> };

const cache = new Map<string, Cached>();

/** The RPC joins memos as `[length] text; [length] text`, with the length in UTF-8 bytes. */
export function memosOf(field: string | null | undefined): string[] {
  if (!field) return [];
  const bytes = Buffer.from(field, "utf8");
  const scan = () => field.match(/oath1:[A-Za-z0-9_-]+/g) ?? [];
  const out: string[] = [];
  for (let at = 0; at < bytes.length;) {
    const head = /^\[(\d{1,5})\] /.exec(bytes.subarray(at, at + 8).toString("latin1"));
    if (!head) return scan();
    const start = at + head[0].length;
    const end = start + Number(head[1]);
    if (end > bytes.length || (end < bytes.length && bytes.subarray(end, end + 2).toString("latin1") !== "; ")) {
      return scan();
    }
    out.push(bytes.subarray(start, end).toString("utf8"));
    at = end + 2;
  }
  return out;
}

async function history(match: Match, deadline: number): Promise<Row[]> {
  const rows: Row[] = [];
  let before: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const batch: Row[] = await rpc(deadline, conn => conn.getSignaturesForAddress(match.address, {
      limit: PAGE, before,
    }, "confirmed"));
    rows.push(...batch);
    if (batch.length < PAGE) return rows;
    before = batch.at(-1)?.signature;
  }
  throw new HttpError(503, "This match's history is too long to replay.");
}

/** Oldest first, in block order: the RPC lists newest first and gives each transaction's index in its block. */
export function orderLog(rows: Row[]) {
  const indexed = rows.every(row => Number.isInteger(row.transactionIndex));
  const ordered = indexed
    ? [...rows].sort((a, b) => a.slot - b.slot || (a.transactionIndex ?? 0) - (b.transactionIndex ?? 0))
    : [...rows].reverse();
  const entries: LogEntry[] = [];
  let unlogged = 0;
  let failed = 0;
  for (const row of ordered) {
    if (row.err) {
      failed++;
      continue;
    }
    const memo = memosOf(row.memo).find(text => text.startsWith(PREFIX));
    if (memo) entries.push({ signature: row.signature, slot: row.slot, time: null, blockTime: row.blockTime ?? null, memo });
    else unlogged++;
  }
  return { entries, unlogged, failed };
}

function logSeed(entries: LogEntry[]): string | null {
  for (const entry of entries) {
    const decoded = JSON.parse(wasm.memoDecode(entry.memo)) as { steps?: { generate?: { seed: string } }[] };
    const seed = decoded.steps?.find(step => step.generate)?.generate?.seed;
    if (seed) return seed;
  }
  return null;
}

function accountSeed(snapshot: Snapshot | null): string | null {
  const seed = snapshot && matchHeader(snapshot.state).phase !== "lobby" ? matchSeed(snapshot.state) : null;
  return seed && seed.some(byte => byte !== 0) ? seed.toString("hex") : null;
}

/** The log's rules version and, when this engine cannot replay it, the sentence that says so. */
export function rulesOf(entries: LogEntry[]): { rulesVersion: number | null; notice: string | null } {
  const version = entries.length ? wasm.memoRulesVersion(entries[0].memo) : 0;
  if (!version) return { rulesVersion: null, notice: null };
  return { rulesVersion: version, notice: version === wasm.rulesVersion() ? null : wasm.outdatedRules(version) };
}

export function stateHash(state: Uint8Array) {
  return createHash("sha256").update(state).digest("hex");
}

/** The state the log replays to, or null when an entry is refused or has no time. */
export function replayEntries(entries: LogEntry[], seed: string | null): Uint8Array | null {
  const seedBytes = seed ? Buffer.from(seed, "hex") : new Uint8Array();
  let state: Uint8Array = new Uint8Array();
  try {
    for (const entry of entries) {
      if (entry.time === null) return null;
      state = wasm.replayApply(state, entry.memo, BigInt(entry.time), seedBytes);
    }
  } catch {
    return null;
  }
  return state.length ? state : null;
}

async function load(match: Match, deadline: number) {
  const snapshot = await readMatch(match, deadline);
  const rows = await history(match, deadline);
  if (!snapshot && !rows.length) throw new HttpError(404, "This match could not be found.");
  const { entries, unlogged, failed } = orderLog(rows);
  const known = new Map(rows.flatMap(row => typeof row.blockTime === "number" ? [[row.slot, row.blockTime]] : []));
  const clocks = await slotClocks(entries.map(entry => entry.slot), known, deadline);
  for (const entry of entries) entry.time = clocks.get(entry.slot) ?? null;
  const seed = logSeed(entries) ?? accountSeed(snapshot);
  const finished = !snapshot || matchHeader(snapshot.state).phase === "finished";
  const log: ReplayLog = {
    matchId: match.text, programId: programId().toBase58(), finished, account: snapshot ? "open" : "closed",
    stateHash: snapshot ? stateHash(snapshot.state) : null, seed, entries, unlogged, failed,
    ...rulesOf(entries), engineRulesVersion: wasm.rulesVersion(),
  };
  if (!finished) return { log, cache: LIVE };
  if (!snapshot || !entries.length || log.notice) return { log, cache: "public, max-age=3600, s-maxage=86400" };
  // A finished account whose log does not reproduce it may be ahead of the signature index; retry soon.
  const replayed = replayEntries(entries, seed);
  const verified = replayed !== null && stateHash(replayed) === log.stateHash;
  return { log, cache: verified ? FOREVER : "public, max-age=5, s-maxage=10" };
}

export async function replayLog(match: Match, req: Request, deadline: number) {
  const hit = cache.get(match.text);
  let work = hit && hit.expires > Date.now() ? hit.value : undefined;
  if (!work) {
    checkReplayLimits(req);
    work = load(match, deadline);
    const entry: Cached = { expires: Date.now() + 4_000, value: work };
    cache.delete(match.text);
    cache.set(match.text, entry);
    if (cache.size > 64) cache.delete(cache.keys().next().value!);
    work.then(result => {
      if (result.cache === FOREVER) entry.expires = Infinity;
    }, error => {
      if (cache.get(match.text) === entry) cache.delete(match.text);
      if (!(error instanceof HttpError)) reportError("replay-log", error);
    });
  }
  const { log, cache: header } = await work;
  return { payload: log, cache: header, cap: 3_000_000 };
}
