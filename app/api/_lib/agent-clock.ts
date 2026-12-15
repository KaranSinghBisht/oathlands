import wasm from "../../wasm/node/oathlands.js";
import { TURN_MARGIN_SECONDS } from "./plan.ts";
import { secondsNow } from "./rpc.ts";

/**
 * The round's clock, for every turn ending sent on an agent's behalf: its own end_turn, the advisers' at the end of
 * `follow_counsel` and on a second strike. The program has no round guard (codex 11), so a turn ending that reaches
 * the chain after another caller's advance ends the next round's turn. None is sent from `CLOCK_MARGIN_S` before the
 * clock: the round turns anyway, and the margin covers a confirmation in flight and some clock drift.
 */
export const CLOCK_MARGIN_S = BigInt(TURN_MARGIN_SECONDS);
const END = JSON.stringify({ endTurn: {} });

/** Whether this seat still owes its turn in this state. */
export function stillOwed(seat: number) {
  return (state: Buffer) => !wasm.checkOrder(state, seat, END, secondsNow());
}

/**
 * The round's time is up, or will be within the margin, while this seat still owes its turn (the round cannot be
 * ready on its account otherwise).
 */
export function clockUp(seat: number, state: Buffer): boolean {
  return stillOwed(seat)(state) && wasm.roundReady(state, secondsNow() + CLOCK_MARGIN_S);
}
