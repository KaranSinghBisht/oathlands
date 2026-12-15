import { setImmediate as yieldTurn } from "node:timers/promises";
import * as wasm from "../../wasm/node/oathlands.js";
import { replayRow, visibleEvents, type Note } from "./notes.ts";
import type { Match } from "./program.ts";
import { matchLog, stateHash } from "./replay.ts";

/**
 * Notes for the events a spectator instance did not see happen: the match's replay log (shared with the replay
 * route) replayed from the start with each transaction's clock. They count only when the replay reproduces the chain:
 * the log's own snapshot exactly, or else every event of `state` up to where the log ends.
 */
export type Earlier = { notes: Map<number, Note>; recent: { signature: string; slot: number }[] };

const BOOTSTRAP_MS = 8_000;

function vouched(replayed: Buffer, logHash: string | null, state: Buffer) {
  if (logHash && stateHash(replayed) === logHash) return true;
  const reached = wasm.eventSeq(replayed);
  if (reached === 0 || reached > wasm.eventSeq(state)) return false;
  const mine = visibleEvents(replayed);
  const chain = visibleEvents(state);
  for (const [seq, line] of chain) if (seq <= reached && mine.get(seq) !== line) return false;
  return true;
}

export async function earlierNotes(match: Match, state: Buffer): Promise<Earlier | null> {
  const log = await matchLog(match, Date.now() + BOOTSTRAP_MS);
  if (log.notice || !log.entries.length) return null;
  const seed = log.seed ? Buffer.from(log.seed, "hex") : new Uint8Array();
  let replayed: Buffer = Buffer.alloc(0);
  const notes = new Map<number, Note>();
  for (const [i, entry] of log.entries.entries()) {
    const row = { signature: entry.signature, slot: entry.slot, err: null, memo: entry.memo, blockTime: entry.time ?? entry.blockTime };
    const step = replayRow(replayed, row, entry.memo, seed);
    if (!step) return null;
    replayed = step.state;
    for (const [seq, note] of step.notes) notes.set(seq, note);
    // A long match replays in slices, so other requests on this instance are not held up.
    if (i % 25 === 24) await yieldTurn();
  }
  if (!vouched(replayed, log.stateHash, state)) return null;
  const recent = log.entries.slice(-10).reverse().map(entry => ({ signature: entry.signature, slot: entry.slot }));
  return { notes, recent };
}
