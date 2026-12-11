import * as wasm from "../../wasm/node/oathlands.js";
import { memosOf } from "./memo.ts";
import { reportError } from "./http.ts";
import { decodeEvents, type Match } from "./program.ts";
import { rpc, within } from "./rpc.ts";

type Note = { signature: string; why: string | null };
export type World = {
  events: { seq: number; signature: string | null; why: string | null }[];
  recentSignatures: string[];
  [key: string]: unknown;
};
type Index = {
  recent: string[];
  pending: Map<string, boolean>;
  notes: Map<number, Note>;
  refreshed: number;
  work?: Promise<void>;
};

const indexes = new Map<string, Index>();
const WINDOW = 24;

function indexFor(match: Match): Index {
  const index = indexes.get(match.text) ?? { recent: [], pending: new Map<string, boolean>(), notes: new Map(), refreshed: 0 };
  indexes.delete(match.text);
  indexes.set(match.text, index);
  if (indexes.size > 120) indexes.delete(indexes.keys().next().value!);
  return index;
}

function hasOrderReason(memo: string | null) {
  const log = memosOf(memo).find(text => text.startsWith("oath1:"));
  if (!log) return false;
  const decoded = JSON.parse(wasm.memoDecode(log)) as { steps?: { order?: { why?: string } }[] };
  return decoded.steps?.some(step => !!step.order?.why) ?? false;
}

async function discover(match: Match, index: Index, deadline: number) {
  const rows = await rpc(deadline, conn => conn.getSignaturesForAddress(match.address, {
    limit: WINDOW, until: index.recent[0],
  }, "confirmed"), "archive");
  const recent = new Set(index.recent);
  const added = rows.filter(row => !recent.has(row.signature));
  index.recent = [...added.map(row => row.signature), ...index.recent].slice(0, WINDOW);
  for (const row of added) if (!row.err) index.pending.set(row.signature, hasOrderReason(row.memo));
  for (const signature of index.pending.keys()) if (!index.recent.includes(signature)) index.pending.delete(signature);
  index.refreshed = Date.now();
}

async function decode(match: Match, index: Index, deadline: number) {
  // An agent order may be behind a whole round of house-bot transactions.
  const batch = [...index.pending].sort((a, b) => Number(b[1]) - Number(a[1])).slice(0, 4).map(([sig]) => sig);
  if (!batch.length || deadline <= Date.now()) return;
  const results = await rpc(deadline, conn => conn.getTransactions(batch, {
    commitment: "confirmed", maxSupportedTransactionVersion: 0,
  }), "archive");
  for (const tx of results) {
    if (!tx?.meta || (!tx.meta.err && !tx.meta.logMessages)) continue;
    // JSON-RPC batch responses can arrive in any order.
    const signature = tx.transaction.signatures[0];
    if (!index.pending.delete(signature) || tx.meta.err) continue;
    for (const event of decodeEvents(tx.meta.logMessages ?? [])) {
      if (event.seq && match.id.equals(Buffer.from(event.match_id))) {
        index.notes.set(event.seq, { signature, why: event.why });
      }
    }
  }
  // Missing transaction bodies are retriable. Let other signatures through on the next poll.
  for (const signature of batch) {
    if (index.pending.delete(signature)) index.pending.set(signature, false);
  }
  // Retain the newest chronicle sequence numbers, independent of transaction response order.
  if (index.notes.size > 128) {
    const oldest = [...index.notes.keys()].sort((a, b) => a - b).slice(0, -128);
    for (const seq of oldest) index.notes.delete(seq);
  }
}

async function refresh(match: Match, index: Index, deadline: number) {
  // A slow index lookup may leave the transactions for the next poll.
  if (!index.recent.length || Date.now() - index.refreshed >= (index.pending.size ? 3_000 : 1_500)) {
    await discover(match, index, deadline);
  }
  await decode(match, index, deadline);
}

export async function annotate(view: World, match: Match, deadline: number) {
  const index = indexFor(match);
  const until = Math.min(deadline - 100, Date.now() + 1_000);
  if (Date.now() < until) {
    index.work ??= refresh(match, index, until)
      .catch(error => reportError("world-annotations", error))
      .finally(() => { index.work = undefined; });
    await within(index.work, until, undefined);
  }
  view.recentSignatures = index.recent.slice(0, 10);
  for (const event of view.events) Object.assign(event, index.notes.get(event.seq));
}
