import { rpcUrl } from "./config.ts";
import { HttpError } from "./http.ts";
import { delay, rpc, rpcMetrics } from "./rpc.ts";

// A transaction reads the Clock as it was when its block began. On devnet that is the block time of the parent
// block, not the transaction's own block time (18 of 18 stored timestamps; 3 of them differ from their own block
// time; see progress/replay.md). The public RPC allows about ten getBlockTime calls per 10 seconds but answers a
// JSON-RPC batch of 150 in one request, so parent block times are fetched in batches.
const blockTimes = new Map<number, number>();
const parents = new Map<number, number>();
const WINDOW_GAP = 5_000;
const LOOKBACK = 64;
const BATCH = 100;

type RpcReply = { id: number; result?: number | null; error?: { message?: string } };

function remember(cache: Map<number, number>, slot: number, value: number) {
  cache.set(slot, value);
  if (cache.size > 50_000) cache.delete(cache.keys().next().value!);
}

function windows(slots: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const slot of slots) {
    const last = out.at(-1);
    if (last && slot - last[1] <= WINDOW_GAP) last[1] = slot;
    else out.push([slot, slot]);
  }
  return out;
}

async function findParents(slots: number[], deadline: number) {
  const wanted = slots.filter(slot => !parents.has(slot));
  for (const [first, last] of windows(wanted)) {
    const blocks = await rpc(deadline, conn => conn.getBlocks(Math.max(0, first - LOOKBACK), last, "confirmed"));
    for (let i = 1; i < blocks.length; i++) remember(parents, blocks[i], blocks[i - 1]);
  }
  for (const slot of wanted.filter(slot => !parents.has(slot))) {
    const blocks = await rpc(deadline, conn => conn.getBlocks(Math.max(0, slot - WINDOW_GAP), slot - 1, "confirmed"));
    const parent = blocks.at(-1);
    if (parent === undefined) throw new HttpError(503, "A block in this match's history could not be found.");
    remember(parents, slot, parent);
  }
}

async function postBatch(slots: number[], deadline: number): Promise<RpcReply[]> {
  for (let attempt = 0; ; attempt++) {
    const metrics = rpcMetrics();
    if (metrics) metrics.calls++;
    const body = slots.map((slot, id) => ({ jsonrpc: "2.0", id, method: "getBlockTime", params: [slot] }));
    const response = await fetch(rpcUrl(), {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(Math.max(1, Math.min(4_000, deadline - Date.now()))),
    });
    if (response.ok) {
      const replies: unknown = await response.json();
      if (Array.isArray(replies)) return replies as RpcReply[];
    }
    if (metrics && response.status === 429) metrics.rateLimited++;
    if (attempt >= 2) throw new HttpError(503, "The block times for this match could not be read. Please try again.");
    await delay(600 * (attempt + 1), deadline);
  }
}

async function fetchTimes(slots: number[], deadline: number) {
  const missing = [...new Set(slots)].filter(slot => !blockTimes.has(slot));
  for (let i = 0; i < missing.length; i += BATCH) {
    const chunk = missing.slice(i, i + BATCH);
    for (const reply of await postBatch(chunk, deadline)) {
      const slot = chunk[reply.id];
      if (slot !== undefined && typeof reply.result === "number") remember(blockTimes, slot, reply.result);
    }
  }
}

/**
 * The Clock timestamp each slot's transactions saw. `known` holds block times already read for some slots (from
 * the signature list); the others are fetched and kept for the life of the warm instance.
 */
export async function slotClocks(slots: number[], known: Map<number, number>, deadline: number) {
  for (const [slot, time] of known) remember(blockTimes, slot, time);
  const sorted = [...new Set(slots)].sort((a, b) => a - b);
  await findParents(sorted, deadline);
  await fetchTimes(sorted.map(slot => parents.get(slot)!), deadline);
  const clocks = new Map<number, number>();
  for (const slot of sorted) {
    const time = blockTimes.get(parents.get(slot) ?? -1);
    if (time === undefined) throw new HttpError(503, "A block time in this match's history is not available yet.");
    clocks.set(slot, time);
  }
  return clocks;
}
