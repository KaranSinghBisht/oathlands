// Replays an on-chain match from its memo log with the rules engine, one program instruction at a time. Pure logic
// with no timers: chain.worker.ts paces it. On construction it replays the whole log once, keeping a snapshot at the
// lobby and at the start of every round (states are 7 KB), the final state, and the transaction signature and
// reason for every event; playback and seeking then reuse them.

import type { ChainEntry, ChainLog } from "./chainLog";
import { delayFor, LOBBY_MS, ROUND_MS } from "./protocol";

export interface ChainEngine {
  replayStep(state: Uint8Array, memo: string, index: number, now: bigint, seed: Uint8Array): { state: Uint8Array; seq: number; free(): void };
  memoDecode(memo: string): string;
  worldView(state: Uint8Array, now: bigint, matchId: string, programId: string): string;
  eventSeq(state: Uint8Array): number;
  phase(state: Uint8Array): number;
}

export interface ChainStep {
  entry: number;
  index: number;
  kind: string;
  /** The order's variant for order steps ("move", "endTurn", …). */
  order: string | null;
  why: string | null;
}

export interface Mark {
  label: string;
  round: number;
  cursor: number;
}

export interface ChainPosition {
  /** Steps applied so far, out of `total`. */
  cursor: number;
  total: number;
  mark: number;
  time: number;
  signature: string;
}

type Note = { signature: string; why: string | null };
type Decoded = { steps?: Record<string, { order?: Record<string, unknown>; why?: string | null }>[]; error?: string };

const PLAYING = 2;
const FINISHED = 3;
/** Byte offset of `header.round` in the engine state (crates/engine/src/state.rs). */
const ROUND_AT = 194;

function hexBytes(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16));
}

export class ChainDriver {
  readonly steps: ChainStep[] = [];
  readonly marks: Mark[] = [];
  /** Steps that replay. A refused step ends the replay there and `failure` says why. */
  end = 0;
  failure: string | null = null;
  finalState: Uint8Array = new Uint8Array();
  cursor = 0;
  private state: Uint8Array = new Uint8Array();
  private readonly snapshots = new Map<number, Uint8Array>();
  private readonly notes = new Map<number, Note>();
  private readonly seed: Uint8Array;

  constructor(private readonly engine: ChainEngine, private readonly log: ChainLog) {
    this.seed = log.seed ? hexBytes(log.seed) : new Uint8Array();
    this.flatten();
    this.precompute();
  }

  /** Whether the log starts at the match's creation, so it can be replayed at all. */
  get complete(): boolean {
    return this.steps[0]?.kind === "create";
  }

  private flatten(): void {
    for (const [entry, { memo, signature }] of this.log.entries.entries()) {
      const decoded = JSON.parse(this.engine.memoDecode(memo)) as Decoded;
      if (decoded.error || !decoded.steps) {
        this.failure = `Transaction ${signature.slice(0, 8)}… has a log entry the rules engine cannot read.`;
        return;
      }
      decoded.steps.forEach((step, index) => {
        const kind = Object.keys(step)[0] ?? "unknown";
        const order = step[kind]?.order;
        this.steps.push({ entry, index, kind, order: order ? Object.keys(order)[0] ?? null : null, why: step[kind]?.why ?? null });
      });
    }
  }

  private entryOf(step: ChainStep): ChainEntry {
    return this.log.entries[step.entry];
  }

  /** Applies step `i` to `state` and records the signature and reason of the events it produced. */
  private apply(state: Uint8Array, i: number): Uint8Array {
    const step = this.steps[i];
    const entry = this.entryOf(step);
    const before = state.length ? this.engine.eventSeq(state) : 0;
    const result = this.engine.replayStep(state, entry.memo, step.index, BigInt(entry.time), this.seed);
    const next = result.state;
    const primary = result.seq;
    result.free();
    const after = this.engine.eventSeq(next);
    for (let seq = before + 1; seq <= after; seq += 1) this.notes.set(seq, { signature: entry.signature, why: null });
    if (primary && step.why) this.notes.set(primary, { signature: entry.signature, why: step.why });
    return next;
  }

  private mark(label: string, round: number, cursor: number, state: Uint8Array): void {
    this.marks.push({ label, round, cursor });
    this.snapshots.set(cursor, state);
  }

  private precompute(): void {
    let state: Uint8Array = new Uint8Array();
    let round = -1;
    let i = 0;
    for (; i < this.steps.length; i += 1) {
      try {
        state = this.apply(state, i);
      } catch (err) {
        const sig = this.entryOf(this.steps[i]).signature.slice(0, 8);
        this.failure = `The log stops replaying at transaction ${sig}…: ${err instanceof Error ? err.message : String(err)}`;
        break;
      }
      if (i === 0) this.mark("Lobby", 0, 1, state);
      if (this.engine.phase(state) === PLAYING && state[ROUND_AT] !== round) {
        round = state[ROUND_AT];
        this.mark(`Round ${round}`, round, i + 1, state);
      }
    }
    this.end = i;
    this.finalState = state;
    if (this.engine.phase(state) === FINISHED && this.marks.at(-1)?.cursor !== i) this.mark("Final", round, i, state);
  }

  /** Jumps to a mark: the lobby, the start of a round, or the final state. */
  seek(mark: number): void {
    const target = this.marks[Math.max(0, Math.min(this.marks.length - 1, mark))];
    if (!target) return;
    this.cursor = target.cursor;
    this.state = this.snapshots.get(target.cursor) ?? this.state;
  }

  /** Applies the next step. Returns how long to show the result in match time, or null for a step with nothing to see. */
  next(): number | null {
    if (this.cursor >= this.end) return null;
    const step = this.steps[this.cursor];
    const round = this.state[ROUND_AT];
    const phase = this.state.length ? this.engine.phase(this.state) : -1;
    this.state = this.apply(this.state, this.cursor);
    this.cursor += 1;
    const advanced = this.state[ROUND_AT] !== round || this.engine.phase(this.state) !== phase;
    if (step.kind === "order" && step.order === "endTurn") return advanced ? ROUND_MS : null;
    if (step.kind === "generate") return advanced ? ROUND_MS : null;
    if (step.kind === "advance") return ROUND_MS;
    if (step.kind === "order") return delayFor("order", step.order ?? undefined);
    return LOBBY_MS / 2;
  }

  position(): ChainPosition {
    const step = this.steps[Math.max(0, this.cursor - 1)];
    const entry = this.entryOf(step);
    let mark = 0;
    this.marks.forEach((m, i) => {
      if (m.cursor <= this.cursor) mark = i;
    });
    return { cursor: this.cursor, total: this.end, mark, time: entry.time, signature: entry.signature };
  }

  /** The world view at the cursor, with each event's transaction and reason, and the current transaction. */
  view(): string {
    const { time, signature } = this.position();
    const world = JSON.parse(this.engine.worldView(this.state, BigInt(time), this.log.matchId, this.log.programId)) as {
      events?: { seq: number; signature: string | null; why: string | null }[];
      recentSignatures?: string[];
    };
    for (const event of world.events ?? []) {
      const note = this.notes.get(event.seq);
      if (note) Object.assign(event, { signature: note.signature, why: note.why ?? event.why });
    }
    world.recentSignatures = [signature];
    return JSON.stringify(world);
  }
}
