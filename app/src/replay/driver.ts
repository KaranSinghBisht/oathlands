// Plays a bot-only match with the real rules engine (the wasm package), one order at a time. Pure logic with no
// timers: the worker paces it, and scripts/check-replay.ts drives it in Node. Seats take turns one order each, and
// each bot re-plans before every order, so realms act side by side as they do on-chain.

export interface Engine {
  simNew(configJson: string, creator: Uint8Array, now: bigint): Uint8Array;
  simStart(state: Uint8Array, seed: Uint8Array, now: bigint): Uint8Array;
  simApply(state: Uint8Array, seat: number, orderJson: string, now: bigint): Uint8Array;
  simAdvance(state: Uint8Array, now: bigint): Uint8Array;
  botTurn(state: Uint8Array, seat: number, now: bigint): string;
  pendingBots(state: Uint8Array): Uint8Array;
  phase(state: Uint8Array): number;
  roundReady(state: Uint8Array, now: bigint): boolean;
  worldView(state: Uint8Array, now: bigint, matchId: string, programId: string): string;
}

export interface LocalConfig {
  seed: number;
  seats: number;
  map: "standard" | "large";
  length: "skirmish" | "standard";
  /** Rounds played instantly before the first view, so a background match starts mid-game. */
  skipRounds: number;
}

export type StepKind = "order" | "quiet" | "round" | "done";

export interface StepResult {
  kind: StepKind;
  /** The order's variant ("move", "build", "research", …) for visible orders. */
  order?: string;
  /** Rule sentences of orders the engine refused (the bot then ends its turn). */
  refused: string | null;
}

const PLAYING = 2;
const START = 1_700_000_000n;
/** An order takes a quarter of a second of match time, so a round stays well inside its 300-second limit. */
const ORDER_SECONDS = 0.25;
const MAX_ORDERS_PER_SEAT = 24;
const END_TURN = JSON.stringify({ endTurn: {} });

export function seedBytes(seed: number): Uint8Array {
  const out = new Uint8Array(32);
  let h = (seed ^ 0x9e3779b9) >>> 0;
  for (let i = 0; i < 32; i += 1) {
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
    h = (h + 0x6d2b79f5 + i) >>> 0;
    out[i] = h & 0xff;
  }
  return out;
}

export class ReplayDriver {
  private state: Uint8Array;
  private seconds = 0;
  private cursor = 0;
  private ordersThisRound = new Map<number, number>();

  constructor(private engine: Engine, private cfg: LocalConfig, private matchId: string) {
    const config = { mode: "crown", seats: cfg.seats, agents: 0, bots: true, map: cfg.map, length: cfg.length };
    this.state = engine.simNew(JSON.stringify(config), new Uint8Array(32).fill(1), START);
  }

  get now(): bigint {
    return START + BigInt(Math.floor(this.seconds));
  }

  get playing(): boolean {
    return this.engine.phase(this.state) === PLAYING;
  }

  view(): string {
    return this.engine.worldView(this.state, this.now, this.matchId, "");
  }

  /** Takes the seed and generates the map, then plays any rounds the config skips. */
  start(): void {
    this.seconds += 30;
    this.state = this.engine.simStart(this.state, seedBytes(this.cfg.seed), this.now);
    let skipped = 0;
    for (let guard = 0; guard < 20_000 && this.playing && skipped < this.cfg.skipRounds; guard += 1) {
      if (this.step().kind === "round") skipped += 1;
    }
  }

  /** One order by one seat, or the round advancing. */
  step(): StepResult {
    if (!this.playing) return { kind: "done", refused: null };
    const pending = Array.from(this.engine.pendingBots(this.state));
    if (pending.length === 0) return this.advance();
    const seat = pending[this.cursor % pending.length];
    this.cursor += 1;
    const count = (this.ordersThisRound.get(seat) ?? 0) + 1;
    this.ordersThisRound.set(seat, count);
    const plan = count > MAX_ORDERS_PER_SEAT ? END_TURN : this.firstOrder(seat);
    const result = this.apply(seat, plan);
    // The last realm to end its turn advances the round inside the same order.
    if (result.kind === "quiet" && pending.length === 1) return this.roundEnded(result.refused);
    return result;
  }

  private roundEnded(refused: string | null): StepResult {
    this.ordersThisRound.clear();
    this.cursor = 0;
    return { kind: this.playing ? "round" : "done", refused };
  }

  private firstOrder(seat: number): string {
    const plan = JSON.parse(this.engine.botTurn(this.state, seat, this.now)) as unknown[];
    return plan.length > 0 ? JSON.stringify(plan[0]) : END_TURN;
  }

  private apply(seat: number, order: string): StepResult {
    this.seconds += ORDER_SECONDS;
    try {
      this.state = this.engine.simApply(this.state, seat, order, this.now);
      if (order === END_TURN) return { kind: "quiet", refused: null };
      return { kind: "order", order: Object.keys(JSON.parse(order) as object)[0], refused: null };
    } catch (err) {
      const refused = err instanceof Error ? err.message : String(err);
      this.state = this.engine.simApply(this.state, seat, END_TURN, this.now);
      return { kind: "quiet", refused };
    }
  }

  private advance(): StepResult {
    if (!this.engine.roundReady(this.state, this.now)) throw new Error("No bot is left to act, but the round is still open.");
    this.state = this.engine.simAdvance(this.state, this.now);
    return this.roundEnded(null);
  }
}
