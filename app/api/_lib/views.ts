import * as wasm from "../../wasm/node/oathlands.js";
import { programId } from "./config.ts";
import { crank } from "./crank.ts";
import { HttpError } from "./http.ts";
import { rememberMatch } from "./matches.ts";
import { decodeEvents, readMatch, type ChainEvent, type Match, type Snapshot } from "./program.ts";
import { rpc, secondsNow } from "./rpc.ts";

type Event = { seq: number; signature: string | null; why: string | null };
type World = { events: Event[]; recentSignatures: string[]; [key: string]: unknown };

const signatureLists = new Map<string, { expires: number; work: Promise<string[]> }>();
const decoded = new Map<string, ChainEvent[]>();
const lastConfirmed = new Map<string, { snapshot: Snapshot; checked: number }>();
const perMatchEvents = new Map<string, Map<number, Pick<Event, "signature" | "why">>>();

function remember<T>(cache: Map<string, T>, key: string, value: T, limit: number) {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > limit) cache.delete(cache.keys().next().value!);
  return value;
}

function signatures(match: Match, deadline: number) {
  const cached = signatureLists.get(match.text);
  if (cached && cached.expires > Date.now()) return cached.work;
  const work = rpc(deadline, conn => conn.getSignaturesForAddress(match.address, { limit: 10 }))
    .then(rows => rows.map(row => row.signature))
    .catch(() => cached?.work ?? []);
  remember(signatureLists, match.text, { expires: Date.now() + 3_500, work }, 120);
  return work;
}

async function decodeRecent(signatures: string[], deadline: number) {
  // One batch and four new transactions at most. Cached transactions can be reused indefinitely.
  const missing = signatures.filter(signature => !decoded.has(signature)).slice(0, 4);
  if (!missing.length || Date.now() + 125 >= deadline) return;
  const results = await rpc(deadline, conn => conn.getTransactions(missing, {
    commitment: "confirmed", maxSupportedTransactionVersion: 0,
  }));
  for (const tx of results) {
    if (!tx) continue;
    const signature = tx.transaction.signatures[0];
    if (!missing.includes(signature)) continue;
    const events = tx.meta?.err ? [] : decodeEvents(tx.meta?.logMessages ?? []);
    remember(decoded, signature, events, 1_200);
  }
}

async function enrich(view: World, match: Match, deadline: number) {
  const cached = signatureLists.get(match.text);
  if (Date.now() >= deadline) {
    view.recentSignatures = await cached?.work ?? [];
  } else {
    const canDecode = (cached?.expires ?? 0) > Date.now();
    view.recentSignatures = await signatures(match, deadline);
    // A steady poll makes one archival RPC at most: refresh the index or fetch its transactions.
    if (canDecode) await decodeRecent(view.recentSignatures, deadline).catch(() => {});
  }
  const indexed = remember(perMatchEvents, match.text, perMatchEvents.get(match.text) ?? new Map(), 100);
  for (const signature of view.recentSignatures) {
    for (const event of decoded.get(signature) ?? []) {
      if (event.seq && match.id.equals(Buffer.from(event.match_id))) indexed.set(event.seq, { signature, why: event.why });
    }
  }
  const present = new Set(view.events.map(event => event.seq));
  for (const seq of indexed.keys()) if (!present.has(seq)) indexed.delete(seq);
  for (const event of view.events) Object.assign(event, indexed.get(event.seq));
}

function fitWorld(view: World) {
  let size = Buffer.byteLength(JSON.stringify(view));
  if (size < 64_000) return view;
  const oldest = [...view.events].sort((a, b) => a.seq - b.seq);
  for (const event of oldest) {
    const before = Buffer.byteLength(JSON.stringify(event));
    event.why = null;
    event.signature = null;
    size -= before - Buffer.byteLength(JSON.stringify(event));
    if (size < 64_000) return view;
  }
  const removed = new Set<number>();
  for (const event of oldest) {
    removed.add(event.seq);
    size -= Buffer.byteLength(JSON.stringify(event)) + 1;
    if (size < 64_000) break;
  }
  view.events = view.events.filter(event => !removed.has(event.seq));
  return view;
}

async function spectatorSnapshot(match: Match, deadline: number) {
  const cached = lastConfirmed.get(match.text);
  if (cached && Date.now() - cached.checked < 750) return { ...cached, live: true };
  try {
    const snapshot = await readMatch(match, Math.min(deadline, Date.now() + 1_600), cached?.snapshot.slot);
    return { snapshot, live: true, checked: Date.now() };
  } catch (error) {
    if (cached && Date.now() - cached.checked < 30_000) return { ...cached, live: false };
    throw error;
  }
}

export async function worldView(match: Match, deadline: number) {
  const { snapshot, live, checked } = await spectatorSnapshot(match, deadline);
  if (!snapshot) {
    lastConfirmed.delete(match.text);
    throw new HttpError(404, "This match could not be found.");
  }
  rememberMatch(match);
  const current = live ? await crank(match, snapshot, Math.min(deadline, Date.now() + 2_950)) : snapshot;
  if (live) {
    remember(lastConfirmed, match.text, { snapshot: current, checked: current.slot > snapshot.slot ? Date.now() : checked }, 120);
  }
  const view = JSON.parse(wasm.worldView(current.state, secondsNow(), match.text, programId().toBase58())) as World;
  const archivesUntil = live ? Math.min(deadline, Date.now() + 1_250) : Date.now();
  await enrich(view, match, archivesUntil).catch(() => {});
  return fitWorld(view);
}
