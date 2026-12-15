import * as wasm from "../../wasm/node/oathlands.js";
import { feePayer } from "./config.ts";
import { keepAlive, reportError } from "./http.ts";
import { logMemo, step } from "./memo.ts";
import { payerPaused } from "./outcomes.ts";
import { sendByOf, sendPlan, type PlanStep, type PlanTurn } from "./plan.ts";
import { ix, matchHeader, matchSeed, Phase, readMatch, type Match, type Order, type Snapshot } from "./program.ts";
import { RpcDeadline, secondsNow, within } from "./rpc.ts";
import { computeExceeded, NotSubmitted, PayerFailure, send, TxFailure, Unconfirmed } from "./solana.ts";

export {
  sendByOf, sendPlan, TURN_MARGIN_SECONDS, type PlanHalt, type PlanResult, type PlanStep, type PlanTurn,
} from "./plan.ts";

/**
 * The shared crank's own budget, apart from any caller's: on a node that takes 3 s a call, a blockhash, a send, a
 * confirmation and a read fit. Callers stop waiting at their own deadline; the work goes on and later callers see it.
 */
const CRANK_MS = 15_000;
const END_TURN: Order = { endTurn: {} };

type Shared = { work: Promise<Snapshot>; from: Snapshot; latest: Snapshot };
const inFlight = new Map<string, Shared>();

const newest = (a: Snapshot, b: Snapshot | null | undefined) => b && b.slot >= a.slot ? b : a;

function quiet(error: unknown) {
  return error instanceof TxFailure || error instanceof RpcDeadline || error instanceof NotSubmitted ||
    error instanceof Unconfirmed || error instanceof PayerFailure;
}

function ownMatch(state: Buffer) {
  return matchHeader(state).creator.equals(feePayer().publicKey.toBuffer());
}

/** Whether the lobby start, map generation, the round clock or a house bot has work. Local only: no RPC. */
export function crankDue(snapshot: Snapshot): boolean {
  const { state } = snapshot;
  const phase = wasm.phase(state);
  const now = secondsNow();
  if (phase === Phase.Lobby) return wasm.lobbyReady(state, now);
  if (phase === Phase.Generating) return true;
  if (phase !== Phase.Playing) return false;
  return wasm.roundReady(state, now) || (wasm.pendingBots(state).length > 0 && ownMatch(state));
}

/**
 * Plays whatever the match is waiting on and returns the newest snapshot seen by `waitUntil`. Returns the same
 * snapshot at once, with no RPC, when nothing is due. Rejects with `PayerFailure` while the fee payer cannot pay.
 */
export function crank(match: Match, snapshot: Snapshot, waitUntil: number): Promise<Snapshot> {
  if (!crankDue(snapshot)) return Promise.resolve(snapshot);
  // After the fee payer could not pay, the crank stops sending for a while instead of failing on every call.
  if (payerPaused()) return Promise.reject(new PayerFailure());
  return follow(match, snapshot, waitUntil);
}

function share(match: Match, snapshot: Snapshot): Shared {
  const running = inFlight.get(match.text);
  if (running) {
    running.latest = newest(running.latest, snapshot);
    return running;
  }
  const shared: Shared = { from: snapshot, latest: snapshot, work: Promise.resolve(snapshot) };
  shared.work = runCrank(match, shared, Date.now() + CRANK_MS).finally(() => {
    if (inFlight.get(match.text) === shared) inFlight.delete(match.text);
  });
  shared.work.catch(() => undefined);
  inFlight.set(match.text, shared);
  keepAlive(shared.work);
  return shared;
}

async function follow(match: Match, snapshot: Snapshot, waitUntil: number): Promise<Snapshot> {
  let best = snapshot;
  for (let pass = 0; pass < 2; pass++) {
    const shared = share(match, best);
    const settled = await within(shared.work.then(value => ({ value })), waitUntil, null);
    if (!settled) return newest(best, shared.latest);
    const mine = best;
    best = newest(best, settled.value);
    // Work that began from an older snapshot can miss a start this caller sees; work that moved may have more to do.
    const again = best === mine || settled.value.slot > shared.from.slot;
    if (!again || !crankDue(best) || Date.now() + 300 >= waitUntil) return best;
  }
  return best;
}

async function runCrank(match: Match, shared: Shared, deadline: number): Promise<Snapshot> {
  let current = shared.from;
  const publish = (next: Snapshot | null) => {
    if (next) current = next;
    shared.latest = newest(shared.latest, current);
  };
  try {
    const { state } = current;
    // Waits for every agent's realm pick, or 90 s after the last join, though the program would start sooner.
    if (wasm.phase(state) === Phase.Lobby && wasm.lobbyReady(state, secondsNow())) {
      const receipt = await send([ix.start(match), logMemo("start", 0, [step.start()])], 35_000, deadline);
      publish(await readMatch(match, deadline, receipt.slot));
    }
    while (wasm.phase(current.state) === Phase.Generating && Date.now() + 450 < deadline) {
      const next = await generate(match, current, deadline);
      const moved = next && !next.state.equals(current.state);
      publish(next);
      if (!moved) return current;
    }
    if (wasm.phase(current.state) === Phase.Playing && Date.now() + 550 < deadline) {
      publish(await playRound(match, current, deadline));
    }
  } catch (error) {
    if (error instanceof PayerFailure) throw error;
    if (!quiet(error)) reportError("crank", error);
    publish(await readMatch(match, deadline, current.slot).catch(() => null));
  }
  return current;
}

/** Preflight simulates the send, so a step count over the compute budget is refused before it can land. */
async function generate(match: Match, snapshot: Snapshot, deadline: number) {
  const cursor = matchHeader(snapshot.state).cursor;
  const seed = matchSeed(snapshot.state);
  for (let steps = 32; steps >= 1; steps /= 2) {
    const instructions = [ix.generate(match, steps), logMemo("generate", cursor, [step.generate(steps, seed)])];
    try {
      const receipt = await send(instructions, 1_000_000, deadline);
      return readMatch(match, deadline, receipt.slot);
    } catch (error) {
      if (!computeExceeded(error) || steps === 1) throw error;
    }
  }
  return null;
}

async function advance(match: Match, snapshot: Snapshot, deadline: number) {
  const memo = logMemo("round", matchHeader(snapshot.state).round, [step.advance()]);
  const receipt = await send([ix.advance(match), memo], 650_000, deadline);
  return await readMatch(match, deadline, receipt.slot) ?? snapshot;
}

/** A failed bot turn or advance leaves the round for the next crank, except an empty fee payer, which stops it. */
function settleQuietly<T>(operation: string, fallback: T) {
  return (error: unknown): T => {
    if (error instanceof PayerFailure) throw error;
    if (!quiet(error)) reportError(operation, error);
    return fallback;
  };
}

async function playRound(match: Match, snapshot: Snapshot, deadline: number) {
  const round = matchHeader(snapshot.state).round;
  if (wasm.roundReady(snapshot.state, secondsNow())) return advance(match, snapshot, deadline);
  const bots = [...wasm.pendingBots(snapshot.state)];
  if (!bots.length || !ownMatch(snapshot.state)) return snapshot;

  const slots = await Promise.all(bots.map(seat => playBot(match, snapshot, seat, deadline)
    .catch(settleQuietly<number | null>("bot-turn", null))));
  const minSlot = Math.max(snapshot.slot, ...slots.map(slot => slot ?? 0));
  const current = await readMatch(match, deadline, minSlot).catch(() => null) ?? snapshot;
  if (matchHeader(current.state).round === round && wasm.roundReady(current.state, secondsNow()) &&
      Date.now() + 550 < deadline) {
    return advance(match, current, deadline).catch(settleQuietly("advance", current));
  }
  return current;
}

async function playBot(match: Match, snapshot: Snapshot, seat: number, deadline: number) {
  const plan = JSON.parse(wasm.botTurn(snapshot.state, seat, secondsNow())) as Order[];
  const steps: PlanStep[] = [...plan.filter(order => !("endTurn" in order)), END_TURN].map(order => ({ order, why: null }));
  const turn: PlanTurn = {
    match, seat, round: matchHeader(snapshot.state).round, deadline, state: snapshot.state, sendBy: sendByOf(snapshot.state),
    pending: state => wasm.pendingBots(state).includes(seat),
  };
  const result = await sendPlan(turn, steps, wasm.moveCounter(snapshot.state, seat));
  if (result.stopped !== undefined) settleQuietly("bot-turn", null)(result.stopped);
  return result.slot;
}
