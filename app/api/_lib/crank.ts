import * as wasm from "../../wasm/node/oathlands.js";
import { feePayer } from "./config.ts";
import { reportError } from "./http.ts";
import { logMemo, step } from "./memo.ts";
import { ix, matchHeader, matchSeed, Phase, readMatch, type Match, type Order, type Snapshot } from "./program.ts";
import { RpcDeadline, secondsNow, within } from "./rpc.ts";
import { computeExceeded, send, simulate, TxFailure, TxTooLarge } from "./solana.ts";

const inFlight = new Map<string, Promise<Snapshot>>();
const END_TURN: Order = { endTurn: {} };

export function crank(match: Match, snapshot: Snapshot, deadline: number) {
  if (Date.now() + 300 >= deadline || wasm.phase(snapshot.state) === Phase.Finished) {
    return Promise.resolve(snapshot);
  }
  let work = inFlight.get(match.text);
  if (!work) {
    work = runCrank(match, snapshot, deadline).finally(() => inFlight.delete(match.text));
    inFlight.set(match.text, work);
  }
  return within(work, deadline + 20, snapshot).then(result => result.slot >= snapshot.slot ? result : snapshot);
}

async function runCrank(match: Match, initial: Snapshot, deadline: number): Promise<Snapshot> {
  let current = initial;
  try {
    const { state } = current;
    // Waits for every agent's realm pick, or 90 s after the last join, though the program would start sooner.
    if (wasm.phase(state) === Phase.Lobby && wasm.lobbyReady(state, secondsNow())) {
      const receipt = await send([ix.start(match), logMemo("start", 0, [step.start()])], 35_000, deadline);
      current = await readMatch(match, deadline, receipt.slot) ?? current;
    }
    while (wasm.phase(current.state) === Phase.Generating && Date.now() + 450 < deadline) {
      const next = await generate(match, current, deadline);
      if (!next || next.state.equals(current.state)) return next ?? current;
      current = next;
    }
    if (wasm.phase(current.state) === Phase.Playing && Date.now() + 550 < deadline) {
      current = await playRound(match, current, deadline);
    }
  } catch (error) {
    if (!(error instanceof TxFailure || error instanceof RpcDeadline)) reportError("crank", error);
    current = await readMatch(match, deadline, current.slot).catch(() => null) ?? current;
  }
  return current;
}

async function generate(match: Match, snapshot: Snapshot, deadline: number) {
  const cursor = matchHeader(snapshot.state).cursor;
  const seed = matchSeed(snapshot.state);
  for (let steps = 32; steps >= 1; steps /= 2) {
    const instructions = [ix.generate(match, steps), logMemo("generate", cursor, [step.generate(steps, seed)])];
    try {
      await simulate(instructions, 1_000_000, deadline);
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

async function playRound(match: Match, snapshot: Snapshot, deadline: number) {
  const round = matchHeader(snapshot.state).round;
  const now = secondsNow();
  if (wasm.roundReady(snapshot.state, now)) return advance(match, snapshot, deadline);
  const bots = [...wasm.pendingBots(snapshot.state)];
  if (!bots.length || !matchHeader(snapshot.state).creator.equals(feePayer().publicKey.toBuffer())) return snapshot;

  const results = await Promise.all(bots.map(seat => playBot(match, snapshot, seat, deadline).catch(error => {
    if (!(error instanceof TxFailure || error instanceof RpcDeadline)) reportError("bot-turn", error);
    return null;
  })));
  const minSlot = Math.max(snapshot.slot, ...results.map(slot => slot ?? 0));
  const current = await readMatch(match, deadline, minSlot).catch(() => null) ?? snapshot;
  if (matchHeader(current.state).round === round && wasm.roundReady(current.state, secondsNow()) &&
      Date.now() + 550 < deadline) {
    return advance(match, current, deadline).catch(() => current);
  }
  return current;
}

type BotTurn = { match: Match; seat: number; round: number; deadline: number };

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

function stale(error: unknown) {
  return error instanceof TxFailure && /\bStaleMove\b|\b6062\b|0x17ae/i
    .test([JSON.stringify(error.code), ...error.logs].join(" "));
}

async function playBot(match: Match, snapshot: Snapshot, seat: number, deadline: number) {
  const plan = JSON.parse(wasm.botTurn(snapshot.state, seat, secondsNow())) as Order[];
  const orders = [...plan.filter(order => !("endTurn" in order)), END_TURN];
  const turn = { match, seat, round: matchHeader(snapshot.state).round, deadline };
  return sendPlan(turn, orders, wasm.moveCounter(snapshot.state, seat));
}

async function sendPlan(turn: BotTurn, orders: Order[], expected: number): Promise<number | null> {
  const { match, seat, deadline } = turn;
  if (!orders.length || Date.now() + 450 >= deadline) return null;
  try {
    const payer = feePayer().publicKey;
    const instructions = orders.map((order, i) => ix.order(match, payer, order, null, expected + i, seat));
    const memo = logMemo("bot", expected, orders.map(order => step.order(seat, true, order, null)));
    return (await send([...instructions, memo], 1_400_000, deadline)).slot;
  } catch (error) {
    if (stale(error)) return null;
    if (error instanceof TxTooLarge || computeExceeded(error)) {
      if (orders.length === 1) {
        if ("endTurn" in orders[0]) throw error;
        return null;
      }
      return splitPlan(turn, orders, expected);
    }
    if (!(error instanceof TxFailure)) throw error;
    const index = failedOrder(error);
    if (index === undefined || index < 0 || index >= orders.length || "endTurn" in orders[index]) return null;
    return resumePlan(turn, orders.filter((_, i) => i !== index), expected, expected);
  }
}

async function splitPlan(turn: BotTurn, orders: Order[], expected: number) {
  const middle = Math.ceil(orders.length / 2);
  const head = orders.slice(0, middle);
  const slot = await sendPlan(turn, head, expected);
  return await resumePlan(turn, orders.slice(middle), expected, expected + head.length, slot ?? undefined) ?? slot;
}

async function resumePlan(turn: BotTurn, orders: Order[], minMove: number, maxMove: number, slot?: number) {
  const { match, seat, round, deadline } = turn;
  const current = await readMatch(match, deadline, slot);
  if (!current || matchHeader(current.state).round !== round || !wasm.pendingBots(current.state).includes(seat)) {
    return null;
  }
  const nextMove = wasm.moveCounter(current.state, seat);
  if (nextMove < minMove || nextMove > maxMove) return null;
  return sendPlan(turn, orders, nextMove);
}
