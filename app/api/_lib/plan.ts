import type { Keypair } from "@solana/web3.js";
import * as wasm from "../../wasm/node/oathlands.js";
import { feePayer } from "./config.ts";
import { logMemo, step } from "./memo.ts";
import { ix, matchHeader, readMatch, STALE_MOVE, type Match, type Order, type Snapshot } from "./program.ts";
import { transactionRefusal } from "./refusals.ts";
import { secondsNow } from "./rpc.ts";
import { computeExceeded, NotSubmitted, PayerFailure, send, TxFailure, TxTooLarge } from "./solana.ts";

export type PlanStep = { order: Order; why: string | null };

/**
 * Whose turn a plan plays and for which round. Without `signer` the fee payer signs as the seat's steward (house
 * bots); with it, that authority signs its own orders. `pending` says whether the seat still owes this round's turn.
 * `state` is the snapshot the plan was made from; with it the first send is checked like every later one.
 * `stopAtClock`: once the round's time is up, send nothing more, not even the turn ending (halt "turn-over"); a
 * turn ending sent after the clock can land in the next round if its advance confirms first. `sendBy` (epoch ms,
 * usually `sendByOf(state)`): no submission attempt starts after it; reaching it is halt "turn-over".
 */
export type PlanTurn = {
  match: Match; seat: number; round: number; deadline: number; signer?: Keypair; state?: Buffer;
  stopAtClock?: boolean; sendBy?: number; pending: (state: Buffer) => boolean;
};

/** Seconds before the round's clock after which no turn ending is sent: a late one can land in the next round. */
export const TURN_MARGIN_SECONDS = 5;

/** The send-by time (epoch ms) for a turn in the round `state` is in: its start plus 300 s, less the margin. */
export function sendByOf(state: Buffer): number {
  return (Number(state.readBigInt64LE(0)) + 300 - TURN_MARGIN_SECONDS) * 1_000;
}

/** Why a plan stopped with steps unsent. */
export type PlanHalt = "round-moved" | "turn-over" | "counter-moved" | "refused" | "not-sent" | "unknown" | "payer" | "time";

/**
 * `landed`: steps confirmed on chain, in order. `skipped`: steps the rules check or the chain refused on their
 * merits, with the sentence; the rest went on without them. `halt`: why steps were left unsent (absent when none
 * were). `stopped`: the error that ended the plan, if one did; nothing was sent after it. `seenSlot`: the highest
 * slot the plan confirmed or read, so a caller reads at or after it; `latest`: the newest snapshot a resume read.
 */
export type PlanResult = {
  slot: number | null; seenSlot: number | null; latest?: Snapshot; landed: PlanStep[];
  skipped: { step: PlanStep; reason: string }[]; halt?: PlanHalt; stopped?: unknown;
};

/** One plan being sent. `clockUp` holds the chain's sentence once it has said this round's time is up. */
type Run = { turn: PlanTurn; result: PlanResult; clockUp: string | null };

const PLAN_UNITS = 1_400_000;

function instructions(turn: PlanTurn, steps: PlanStep[], expected: number, compact: boolean) {
  const authority = turn.signer?.publicKey ?? feePayer().publicKey;
  const steward = turn.signer ? null : turn.seat;
  const orders = steps.map(({ order, why }, i) => ix.order(turn.match, authority, order, why, expected + i, steward));
  const memo = logMemo(turn.signer ? "order" : "bot", expected, steps.map(({ order, why }) =>
    step.order(turn.seat, !turn.signer, order, compact ? null : why, compact && !!why)));
  return [...orders, memo];
}

/** All steps in one transaction with consecutive move guards; the memo drops its copy of each `why` if that fits. */
async function sendOnce(turn: PlanTurn, steps: PlanStep[], expected: number) {
  try {
    return await send(instructions(turn, steps, expected, false), PLAN_UNITS, turn.deadline, turn.signer, turn.sendBy);
  } catch (error) {
    if (!(error instanceof TxTooLarge) || !steps.some(entry => entry.why)) throw error;
    return send(instructions(turn, steps, expected, true), PLAN_UNITS, turn.deadline, turn.signer, turn.sendBy);
  }
}

function failedOrder(error: TxFailure): number | undefined {
  if (typeof error.code === "string") {
    const index = /Error processing Instruction (\d+)/i.exec(error.code);
    return index ? Number(index[1]) - 1 : undefined;
  }
  if (error.code && typeof error.code === "object" && "InstructionError" in error.code) {
    const failure = error.code.InstructionError;
    if (Array.isArray(failure) && typeof failure[0] === "number") return failure[0] - 1;
  }
  return undefined;
}

const CLOCK_UP = /seconds are up/i;
const isEnd = (entry: PlanStep) => "endTurn" in entry.order;

function haltOf(error: unknown): PlanHalt {
  if (error instanceof PayerFailure) return "payer";
  if (error instanceof NotSubmitted) {
    return error.problem === "send-by" ? "turn-over" : error.problem === "deadline" ? "time" : "not-sent";
  }
  if (error instanceof TxFailure) return transactionRefusal(error) === STALE_MOVE ? "counter-moved" : "refused";
  return error instanceof TxTooLarge ? "refused" : "unknown";
}

function stop(run: Run, halt: PlanHalt, error?: unknown) {
  run.result.halt ??= halt;
  if (error !== undefined) run.result.stopped ??= error;
}

function seen(run: Run, slot: number) {
  run.result.seenSlot = Math.max(run.result.seenSlot ?? slot, slot);
}

/**
 * The steps the rules still allow on `state` at this moment, each checked after the ones before it. Once the
 * round's time is up only the turn ending is left. Null when the turn ending itself is refused: nothing may be sent.
 */
function stillLegal(run: Run, state: Buffer, steps: PlanStep[]): PlanStep[] | null {
  const { turn, result } = run;
  const now = secondsNow();
  let current = state;
  const kept: PlanStep[] = [];
  for (const entry of steps) {
    const order = JSON.stringify(entry.order);
    const reason = run.clockUp && !isEnd(entry) ? run.clockUp : wasm.checkOrder(current, turn.seat, order, now);
    if (reason) {
      result.skipped.push({ step: entry, reason });
      if (isEnd(entry)) return null;
      if (CLOCK_UP.test(reason)) run.clockUp = reason;
      continue;
    }
    current = Buffer.from(wasm.simApply(current, turn.seat, order, now));
    kept.push(entry);
  }
  return kept;
}

/**
 * Sends a seat's plan for one round: whole when it fits, halved when it is too large or over the compute budget,
 * without a step the rules or the chain refuse. Before every send the remaining steps are checked again on the
 * freshest state, and the plan stops once that state is in another round. Never sends after a submission that may
 * still land. Does not throw for failed submissions; see `PlanResult`.
 */
export async function sendPlan(turn: PlanTurn, steps: PlanStep[], expected: number): Promise<PlanResult> {
  const run: Run = { turn, result: { slot: null, seenSlot: null, landed: [], skipped: [] }, clockUp: null };
  try {
    await sendSteps(run, steps, expected, turn.state);
  } catch (error) {
    stop(run, "not-sent", error);
  }
  return run.result;
}

async function sendSteps(run: Run, steps: PlanStep[], expected: number, state?: Buffer): Promise<void> {
  const { turn, result } = run;
  if (!steps.length || result.halt) return;
  if (state && matchHeader(state).round !== turn.round) return stop(run, "round-moved");
  // A seat that still owes its turn sees the round ready only once the clock is up.
  if (turn.stopAtClock && state && wasm.roundReady(state, secondsNow())) run.clockUp ??= "this round's time is up";
  const live = state ? stillLegal(run, state, steps) : steps;
  if (turn.stopAtClock && run.clockUp) return stop(run, "turn-over");
  if (!live) return stop(run, "refused");
  if (!live.length) return;
  if (Date.now() >= (turn.sendBy ?? Infinity)) return stop(run, "turn-over", new NotSubmitted("send-by"));
  if (Date.now() + 450 >= turn.deadline) return stop(run, "time", new NotSubmitted("deadline"));
  try {
    const receipt = await sendOnce(turn, live, expected);
    result.slot = receipt.slot;
    seen(run, receipt.slot);
    result.landed.push(...live);
  } catch (error) {
    await recover(run, live, expected, error, state);
  }
}

async function recover(run: Run, steps: PlanStep[], expected: number, error: unknown, state?: Buffer) {
  if (error instanceof TxTooLarge || computeExceeded(error)) {
    if (steps.length > 1) return splitSteps(run, steps, expected, state);
    if (isEnd(steps[0])) return stop(run, "refused", error);
    run.result.skipped.push({ step: steps[0], reason: "This order does not fit in one transaction." });
    return;
  }
  if (!(error instanceof TxFailure)) return stop(run, haltOf(error), error);
  const index = failedOrder(error);
  if (transactionRefusal(error) === STALE_MOVE || index === undefined || index < 0 || index >= steps.length ||
      isEnd(steps[index])) {
    return stop(run, haltOf(error), error);
  }
  const reason = transactionRefusal(error) ?? "The chain refused this order.";
  // The chain's clock can pass the round's end before ours does; its word ends every step but the turn ending.
  const clock = error.logs.find(line => CLOCK_UP.test(line));
  if (clock) run.clockUp ??= reason;
  run.result.skipped.push({ step: steps[index], reason });
  await resumeSteps(run, steps.filter((_, i) => i !== index), expected, expected);
}

async function splitSteps(run: Run, steps: PlanStep[], expected: number, state?: Buffer) {
  const middle = Math.ceil(steps.length / 2);
  const head = steps.slice(0, middle);
  await sendSteps(run, head, expected, state);
  await resumeSteps(run, steps.slice(middle), expected, expected + head.length);
}

/** Goes on only while the same round's turn is still owed and the move counter is where this plan left it. */
async function resumeSteps(run: Run, steps: PlanStep[], minMove: number, maxMove: number) {
  const { turn, result } = run;
  if (!steps.length || result.halt) return;
  const current = await readMatch(turn.match, turn.deadline, result.slot ?? undefined);
  if (!current) return stop(run, "not-sent");
  seen(run, current.slot);
  if (!result.latest || current.slot >= result.latest.slot) result.latest = current;
  if (matchHeader(current.state).round !== turn.round) return stop(run, "round-moved");
  if (!turn.pending(current.state)) return stop(run, "turn-over");
  const nextMove = wasm.moveCounter(current.state, turn.seat);
  if (nextMove < minMove || nextMove > maxMove) return stop(run, "counter-moved");
  await sendSteps(run, steps, nextMove, current.state);
}
