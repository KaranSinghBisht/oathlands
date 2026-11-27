import type { Keypair, TransactionInstruction } from "@solana/web3.js";
import * as wasm from "../../wasm/node/oathlands.js";
import { crank } from "./crank.ts";
import { HttpError, reportError, type Params } from "./http.ts";
import { actionParams, expectedMove, RuleError, staleRound, trimWhy } from "./input.ts";
import { logRefusal } from "./log.ts";
import { logMemo, step } from "./memo.ts";
import { ix, matchHeader, Phase, readMatch, type Match, type Order, type Snapshot } from "./program.ts";
import { transactionRefusal } from "./refusals.ts";
import { delay, secondsNow } from "./rpc.ts";
import { send, TxTooLarge } from "./solana.ts";
import { rememberMatch } from "./matches.ts";

const actions = new Set([
  "pick_realm", "move", "recruit", "build", "found_city", "upgrade_city", "research", "advance_age",
  "propose_treaty", "answer_treaty", "declare_war", "renounce_alliance", "send_tribute", "trade", "end_turn",
  "wait", "abdicate",
]);

type AgentView = { error: string | null; matchId: string; [key: string]: unknown };
type Context = { match: Match; authority: Keypair; snapshot: Snapshot; seat: number };
type Parsed = { order?: Order; pickRealm?: number; wait?: true; error?: string };

export function agentView(match: Match, snapshot: Snapshot, seat: number, error?: string): AgentView {
  const view = JSON.parse(wasm.agentView(snapshot.state, seat, secondsNow(), match.text)) as AgentView;
  return error ? { ...view, error } : view;
}

export async function agentContext(match: Match, authority: Keypair, deadline: number): Promise<Context> {
  const snapshot = await readMatch(match, deadline);
  if (!snapshot) throw new HttpError(404, "This match could not be found.");
  rememberMatch(match);
  const seat = wasm.seatOf(snapshot.state, authority.publicKey.toBytes());
  if (seat < 0) throw new HttpError(401, "This key does not control a seat in the match.");
  return { match, authority, snapshot, seat };
}

export async function getState(ctx: Context, deadline: number) {
  const snapshot = await crank(ctx.match, ctx.snapshot, Math.min(deadline, Date.now() + 2_800));
  return agentView(ctx.match, snapshot, ctx.seat);
}

/** How long `wait` holds the call, documented in byte/game.md; with a cold start the call still fits in 12 s. */
export const WAIT_MS = 7_000;

async function waitForTurn(ctx: Context, deadline: number) {
  const { match, seat, snapshot } = ctx;
  const now = Date.now();
  const until = Math.min(deadline, now + WAIT_MS);
  const start = matchHeader(snapshot.state);
  let current = snapshot;
  while (Date.now() + 100 < until) {
    current = await crank(match, current, Math.min(until, Date.now() + 2_750));
    const latest = matchHeader(current.state);
    if (latest.phase === "finished" || latest.round !== start.round ||
        (start.phase !== "playing" && latest.phase === "playing")) break;
    try {
      await delay(1_100, until);
      current = await readMatch(match, until, current.slot) ?? current;
    } catch {
      break;
    }
  }
  return agentView(match, current, seat);
}

type Plan = { instructions: TransactionInstruction[]; smaller?: TransactionInstruction[]; units: number };

function planAction(ctx: Context, action: string, body: Params): Plan {
  const { match, authority, seat, snapshot } = ctx;
  const { state } = snapshot;
  const result = JSON.parse(wasm.parseAction(state, seat, action, JSON.stringify(actionParams(body)))) as Parsed;
  if (result.error) throw new RuleError(result.error);
  if (result.pickRealm !== undefined) {
    if (wasm.phase(state) !== Phase.Lobby) throw new RuleError("Realms can only be picked in the lobby.");
    const taken = wasm.pickRealmError(state, seat, result.pickRealm);
    if (taken) throw new RuleError(taken);
    const memo = logMemo("pick", snapshot.slot, [step.pick(seat, result.pickRealm)]);
    return { instructions: [ix.pick(match, authority.publicKey, result.pickRealm), memo], units: 30_000 };
  }
  const parsed = result.order;
  if (!parsed) throw new Error("Unexpected action parser response");
  if (wasm.signerSeat(state, authority.publicKey.toBytes()) !== seat) {
    throw new RuleError("You have abdicated: a steward plays this realm now, and your key can no longer give it orders.");
  }
  const current = wasm.moveCounter(state, seat);
  const expected = expectedMove(body.moveNumber, current);
  if (expected !== current) throw new RuleError("That move number is stale. Read the latest state before trying again.");
  const reason = wasm.checkOrder(state, seat, JSON.stringify(parsed), secondsNow());
  if (reason) throw new RuleError(reason);
  const why = trimWhy(body.why);
  const order = ix.order(match, authority.publicKey, parsed, why, expected, null);
  const logged = (text: string | null) => logMemo("order", expected, [step.order(seat, false, parsed, text, !!why && !text)]);
  return {
    instructions: [order, logged(why)],
    // The log copies the reason; if that ever pushes the transaction past its size limit, it records the order alone.
    smaller: why ? [order, logged(null)] : undefined,
    units: 650_000,
  };
}

async function submit(plan: Plan, deadline: number, authority: Keypair) {
  try {
    return await send(plan.instructions, plan.units, deadline, authority);
  } catch (error) {
    // Raised before submission, so the smaller transaction cannot duplicate the first.
    if (!(error instanceof TxTooLarge) || !plan.smaller) throw error;
    return send(plan.smaller, plan.units, deadline, authority);
  }
}

/** The view with the refusal sentence, and one log line saying what was refused. */
function refuse(ctx: Context, action: string, snapshot: Snapshot, refusal: string) {
  logRefusal({ matchId: ctx.match.text, seat: ctx.seat, action, round: matchHeader(snapshot.state).round, refusal });
  return agentView(ctx.match, snapshot, ctx.seat, refusal);
}

export async function act(ctx: Context, action: string, body: Params, deadline: number) {
  const { match, snapshot, seat, authority } = ctx;
  if (!actions.has(action)) {
    return { status: 404, payload: refuse(ctx, action, snapshot, "This action is unknown.") };
  }
  if (wasm.phase(snapshot.state) === Phase.Finished) {
    return { payload: refuse(ctx, action, snapshot, "This match is over.") };
  }
  if (action === "wait") return { payload: await waitForTurn(ctx, deadline) };
  try {
    const stale = action === "end_turn" ? staleRound(body.round, matchHeader(snapshot.state).round) : null;
    if (stale) return { payload: refuse(ctx, action, snapshot, stale) };
  } catch (error) {
    if (error instanceof RuleError) return { payload: refuse(ctx, action, snapshot, error.message) };
    throw error;
  }
  try {
    const receipt = await submit(planAction(ctx, action, body), deadline - 1_000, authority);
    const updated = await readMatch(match, deadline, receipt.slot);
    if (!updated) throw new Error("Confirmed match missing");
    const latest = await crank(match, updated, Math.min(deadline, Date.now() + 3_300));
    return { payload: agentView(match, latest, seat) };
  } catch (error) {
    const engine = error instanceof RuleError;
    const refusal = engine ? error.message : transactionRefusal(error);
    if (!refusal) reportError("agent-action", error);
    const fresh = engine ? snapshot : await readMatch(match, deadline, snapshot.slot).catch(() => null) ?? snapshot;
    if (refusal) return { payload: refuse(ctx, action, fresh, refusal) };
    return { payload: agentView(match, fresh, seat, "The relay could not confirm this action. Read the latest state before retrying.") };
  }
}
