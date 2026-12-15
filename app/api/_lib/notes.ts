import * as wasm from "../../wasm/node/oathlands.js";
import { memosOf } from "./memo.ts";
import { matchSeed } from "./program.ts";

/**
 * Which transaction, and which order in it, produced each chronicle event, read from the transactions' replay memos
 * instead of their logs. The memos are replayed on a confirmed snapshot of the match with the real rules; a stretch
 * of transactions counts only when it reproduces the next snapshot's events exactly, so a reason is attached to the
 * event its order produced or to nothing.
 */

/** One transaction of the match, as the signature listing gives it (or as this instance saw it land). */
export type Row = { signature: string; slot: number; err: unknown; memo: string | null; blockTime?: number | null };
export type Note = { signature: string; why: string | null };
export type Snapshot = { state: Buffer; slot: number };
/** The replayed stretch: notes by event sequence, or why it could not be placed. */
export type Joined = { kind: "joined"; notes: Map<number, Note> } | { kind: "missing" } | { kind: "diverged" };

type Step = { order?: { seat: number; order: Record<string, unknown>; why: string | null } };
type Visible = Map<number, string>;

const PREFIX = "oath1:";

export function logOf(row: Row): string | undefined {
  return memosOf(row.memo).find(text => text.startsWith(PREFIX));
}

/** Each visible chronicle event as one comparable line, by sequence. */
export function visibleEvents(state: Buffer): Visible {
  const view = JSON.parse(wasm.worldView(state, 0n, "-", "-")) as { events: Record<string, unknown>[] };
  return new Map(view.events.map(event => [event.seq as number,
    JSON.stringify([event.kind, event.seat, event.tile, event.other, event.round, event.text])]));
}

/** The Clock a transaction may have seen: its block's time, then a second either side. */
function clocks(row: Row): bigint[] {
  const time = BigInt(row.blockTime ?? Math.floor(Date.now() / 1_000));
  return [time, time - 1n, time + 1n, time - 2n];
}

type Replayed = { state: Buffer; notes: [number, Note][] };

/** One transaction's steps on `state`, noting the events each order produced; null when the rules refuse it. */
export function replayRow(state: Buffer, row: Row, log: string, seed: Uint8Array): Replayed | null {
  const steps = (JSON.parse(wasm.memoDecode(log)) as { steps?: Step[] }).steps ?? [];
  for (const now of clocks(row)) {
    try {
      let current = state;
      const notes: [number, Note][] = [];
      steps.forEach((step, index) => {
        const before = wasm.eventSeq(current);
        const applied = wasm.replayStep(current, log, index, now, seed);
        current = Buffer.from(applied.state);
        const primary = applied.seq;
        applied.free();
        // The program publishes one event per order with its reason; others it produced share only the signature.
        if (step.order && !("endTurn" in step.order.order)) {
          for (let seq = before + 1; seq <= wasm.eventSeq(current); seq++) {
            notes.push([seq, { signature: row.signature, why: seq === primary ? step.order.why ?? null : null }]);
          }
        }
      });
      return { state: current, notes };
    } catch {
      // A clock on the other side of the round's end refuses the order; the next candidate may not.
    }
  }
  return null;
}

/** Whether the events `replayed` added after `from` are the target's events at the same sequences. */
function sameEvents(replayed: Buffer, from: number, target: Visible, targetSeq: number) {
  const to = wasm.eventSeq(replayed);
  if (to > targetSeq) return false;
  const mine = visibleEvents(replayed);
  for (let seq = from + 1; seq <= to; seq++) if (mine.get(seq) !== target.get(seq)) return false;
  return true;
}

/** Transactions after `base` up to `target`, oldest slot first; the listing's order within a slot is only a hint. */
function slotsOf(rows: Row[], base: Snapshot, target: Snapshot): Row[][] {
  const groups = new Map<number, Row[]>();
  for (const row of rows) {
    if (row.err || row.slot <= base.slot || row.slot > target.slot) continue;
    groups.set(row.slot, [...groups.get(row.slot) ?? [], row]);
  }
  return [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([, group]) => group.reverse());
}

/**
 * Replays the transactions between two snapshots of one match and attributes the events in between. Within a slot,
 * the transaction whose events come next in the target is taken first. `missing`: the rows do not yet reach the
 * target (the listing may be behind); `diverged`: they cannot reproduce it (a transaction without a replay memo).
 */
export function join(base: Snapshot, target: Snapshot, rows: Row[]): Joined {
  const targetSeq = wasm.eventSeq(target.state);
  const targetEvents = visibleEvents(target.state);
  const seedBytes = matchSeed(target.state);
  const seed = seedBytes.some(byte => byte !== 0) ? seedBytes : new Uint8Array();
  const notes = new Map<number, Note>();
  let state = base.state;
  for (const group of slotsOf(rows, base, target)) {
    const left = [...group];
    while (left.length) {
      const from = wasm.eventSeq(state);
      const index = left.findIndex(row => {
        const log = logOf(row);
        const replayed = log ? replayRow(state, row, log, seed) : null;
        if (!replayed || !sameEvents(replayed.state, from, targetEvents, targetSeq)) return false;
        state = replayed.state;
        for (const [seq, note] of replayed.notes) notes.set(seq, note);
        return true;
      });
      if (index < 0) return left.some(row => !logOf(row)) ? { kind: "diverged" } : { kind: "missing" };
      left.splice(index, 1);
    }
  }
  const reached = wasm.eventSeq(state);
  if (reached < targetSeq) return { kind: "missing" };
  return reached === targetSeq ? { kind: "joined", notes } : { kind: "diverged" };
}
