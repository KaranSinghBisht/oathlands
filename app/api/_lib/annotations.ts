import type { ConfirmedSignatureInfo } from "@solana/web3.js";
import * as wasm from "../../wasm/node/oathlands.js";
import { earlierNotes } from "./bootstrap.ts";
import { keepAlive, reportError } from "./http.ts";
import { onLanded } from "./landed.ts";
import { join, type Joined, type Note, type Row, type Snapshot } from "./notes.ts";
import { allowListing } from "./pace.ts";
import type { Match } from "./program.ts";
import { rpc, within } from "./rpc.ts";

export type World = {
  events: { seq: number; signature: string | null; why: string | null }[];
  recentSignatures: string[];
  [key: string]: unknown;
};

/**
 * Per watched match: `base` is the last confirmed snapshot every note before it was settled against; `rows` are the
 * transactions after it (listed, or seen landing on this instance); `anchor` is the newest listed signature at or
 * before `base`, where the next listing starts.
 */
type Index = {
  base?: Snapshot;
  anchor?: string;
  rows: Map<string, Row & { listed: boolean }>;
  recent: { signature: string; slot: number }[];
  notes: Map<number, Note>;
  misses: number;
  baseAt: number;
  listedAt: number;
  work?: Promise<void>;
  /** Notes for events from before this instance first saw the match: waiting for a listing slot, running, or done. */
  earlier: "waiting" | Promise<void> | "done";
};

const indexes = new Map<string, Index>();
const WINDOW = 50;
/** A match lists its signatures at most this often, however many spectators poll it. */
const MATCH_GAP_MS = 2_000;
/** Listings a stretch may wait through for its transactions, and how long, before it is given up without notes. */
const MAX_MISSES = 3;
const MAX_WAIT_MS = 20_000;
const KEPT_NOTES = 256;
/** The chronicle ring (CONTRACT.md §0): a stretch with more events than this cannot be checked against the target. */
const RING = 128;

function indexFor(match: Match): Index {
  const index = indexes.get(match.text) ??
    { rows: new Map(), recent: [], notes: new Map(), misses: 0, baseAt: 0, listedAt: 0, earlier: "waiting" as const };
  indexes.delete(match.text);
  indexes.set(match.text, index);
  if (indexes.size > 120) indexes.delete(indexes.keys().next().value!);
  return index;
}

function remember(index: Index, signature: string, slot: number) {
  if (index.recent.some(row => row.signature === signature)) return;
  index.recent = [...index.recent, { signature, slot }].sort((a, b) => b.slot - a.slot).slice(0, 10);
}

// Transactions this instance confirmed need no listing to be attributed.
onLanded(({ match, signature, slot, memo }) => {
  const index = indexes.get(match);
  if (!index || (index.base && slot <= index.base.slot)) return;
  index.rows.set(signature, { signature, slot, err: null, memo, blockTime: Math.floor(Date.now() / 1_000), listed: false });
  remember(index, signature, slot);
});

async function list(match: Match, index: Index, deadline: number) {
  index.listedAt = Date.now();
  const rows: ConfirmedSignatureInfo[] = await rpc(deadline, conn => conn.getSignaturesForAddress(match.address, {
    limit: WINDOW, until: index.anchor,
  }, "confirmed"), "archive");
  const base = index.base!.slot;
  // Newest first: the first row at or before the base is where the next listing starts.
  const settled = rows.find(row => row.slot <= base);
  if (settled) index.anchor = settled.signature;
  for (const row of rows) {
    remember(index, row.signature, row.slot);
    if (row.slot > base) index.rows.set(row.signature, { ...row, listed: true });
  }
}

function rebase(index: Index, snapshot: Snapshot) {
  index.base = snapshot;
  index.baseAt = Date.now();
  index.misses = 0;
  let newest = -1;
  for (const [signature, row] of index.rows) {
    if (row.slot > snapshot.slot) continue;
    index.rows.delete(signature);
    if (row.listed && row.slot > newest) [newest, index.anchor] = [row.slot, signature];
  }
}

/** `listed`: this poll read the listing, so a stretch still missing transactions has waited through one more. */
function keepNewest(index: Index) {
  if (index.notes.size <= KEPT_NOTES) return;
  for (const seq of [...index.notes.keys()].sort((a, b) => a - b).slice(0, -KEPT_NOTES)) index.notes.delete(seq);
}

function settle(index: Index, snapshot: Snapshot, joined: Joined, listed: boolean) {
  if (listed && joined.kind === "missing") index.misses++;
  if (joined.kind === "missing" && index.misses < MAX_MISSES && Date.now() - index.baseAt < MAX_WAIT_MS) return;
  if (joined.kind === "joined") for (const [seq, note] of joined.notes) index.notes.set(seq, note);
  keepNewest(index);
  // A stretch that cannot be reproduced is skipped: its events show no reason rather than a wrong one.
  rebase(index, snapshot);
}

async function refresh(match: Match, index: Index, snapshot: Snapshot, deadline: number) {
  if (!index.base) return rebase(index, snapshot);
  if (snapshot.slot <= index.base.slot) return;
  // No new chronicle entries, or more than the target still shows: nothing this stretch can attribute.
  const added = wasm.eventSeq(snapshot.state) - wasm.eventSeq(index.base.state);
  if (added === 0 || added > RING) return rebase(index, snapshot);
  let joined = join(index.base, snapshot, [...index.rows.values()]);
  const listing = joined.kind === "missing" && Date.now() - index.listedAt >= MATCH_GAP_MS && allowListing();
  if (listing) {
    await list(match, index, deadline);
    joined = join(index.base, snapshot, [...index.rows.values()]);
  }
  settle(index, snapshot, joined, listing);
}

/**
 * Once per match and instance, in the background and within the listing budget: notes for the events already in the
 * chronicle when the instance first saw it. Any failure leaves those events without notes.
 */
function startEarlier(match: Match, index: Index, snapshot: Snapshot) {
  if (index.earlier !== "waiting" || !allowListing()) return;
  const work = earlierNotes(match, snapshot.state).then(found => {
    if (!found) return;
    for (const [seq, note] of found.notes) if (!index.notes.has(seq)) index.notes.set(seq, note);
    for (const row of found.recent) remember(index, row.signature, row.slot);
    keepNewest(index);
  }).catch(() => undefined).finally(() => { index.earlier = "done"; });
  index.earlier = work;
  keepAlive(work);
}

/** A finished match's page polls once, so that reply waits briefly for its earlier notes. */
const FINISHED_WAIT_MS = 1_500;

/**
 * Attaches each event's transaction signature and, for the event an order produced, the order's reason. Notes come
 * from the transactions' replay memos (see notes.ts), never from transaction bodies, which the public RPC limits.
 */
export async function annotate(view: World, match: Match, snapshot: Snapshot, deadline: number) {
  const index = indexFor(match);
  startEarlier(match, index, snapshot);
  if (view.phase === "finished" && typeof index.earlier === "object") {
    await within(index.earlier, Math.min(deadline - 100, Date.now() + FINISHED_WAIT_MS), undefined);
  }
  const until = Math.min(deadline - 100, Date.now() + 1_000);
  if (Date.now() < until) {
    index.work ??= refresh(match, index, snapshot, until)
      .catch(error => reportError("world-annotations", error))
      .finally(() => { index.work = undefined; });
    await within(index.work, until, undefined);
  }
  view.recentSignatures = index.recent.map(row => row.signature);
  for (const event of view.events) Object.assign(event, index.notes.get(event.seq));
}
