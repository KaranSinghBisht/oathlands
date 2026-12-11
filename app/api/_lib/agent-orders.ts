import type { TransactionInstruction } from "@solana/web3.js";
import * as wasm from "../../wasm/node/oathlands.js";
import { agentView, type Context } from "./agent-view.ts";
import { counselPlan, holdsOrders, nextRoutine, stepBody, type Step } from "./counsel.ts";
import { reportError, type Params } from "./http.ts";
import { actionParams, RuleError, trimWhy } from "./input.ts";
import { logMemo, step } from "./memo.ts";
import { ix, Phase, readMatch, type Order } from "./program.ts";
import { transactionRefusal } from "./refusals.ts";
import { secondsNow, within } from "./rpc.ts";
import { send, TxFailure, TxTooLarge } from "./solana.ts";

type Plan = { instructions: TransactionInstruction[]; smaller?: TransactionInstruction[]; units: number; carried?: Step };
type Parsed = { error?: string; pickRealm?: number; order?: Order };
export type Result =
  | { kind: "applied"; ctx: Context; fresh: boolean; carried?: Step }
  | { kind: "local" | "rejected" | "unknown"; ctx: Context; reason: string };

const UNCONFIRMED = "Action unconfirmed. Call GET /api/state. Do not resend this action.";
const END_ORDER = { endTurn: {} };

function parse(ctx: Context, action: string, body: Params): Parsed {
  const parsed: Parsed = JSON.parse(wasm.parseAction(ctx.snapshot.state, ctx.seat, action,
    JSON.stringify(actionParams(body))));
  if (parsed.error) throw new RuleError(parsed.error);
  if (parsed.order) {
    const reason = wasm.checkOrder(ctx.snapshot.state, ctx.seat, JSON.stringify(parsed.order), secondsNow());
    if (reason) throw new RuleError(reason);
  }
  return parsed;
}

function pick(ctx: Context, realm: number): Plan {
  const { match, authority, seat, snapshot } = ctx;
  if (wasm.phase(snapshot.state) !== Phase.Lobby) throw new RuleError("Realms can only be picked in the lobby.");
  const taken = wasm.pickRealmError(snapshot.state, seat, realm);
  if (taken) throw new RuleError(taken);
  return { instructions: [ix.pick(match, authority.publicKey, realm),
    logMemo("pick", snapshot.slot, [step.pick(seat, realm)])], units: 30_000 };
}

type Entry = { order: Order; why: string | null };

function orders(ctx: Context, entries: Entry[], carried?: Step): Plan {
  const expected = wasm.moveCounter(ctx.snapshot.state, ctx.seat);
  const instructions = entries.map(({ order, why }, i) =>
    ix.order(ctx.match, ctx.authority.publicKey, order, why, expected + i, null));
  const logged = (compact: boolean) => logMemo("order", expected, entries.map(({ order, why }) =>
    step.order(ctx.seat, false, order, compact ? null : why, compact && !!why)));
  return { instructions: [...instructions, logged(false)], smaller: entries.some(entry => entry.why)
    ? [...instructions, logged(true)] : undefined, units: carried ? 1_400_000 : 650_000, carried };
}

/** Both instructions confirm together, with consecutive move guards and one replay memo. */
function earlyEnd(ctx: Context, ending: Entry): Plan {
  const routine = nextRoutine(counselPlan(agentView(ctx.match, ctx.snapshot, ctx.seat)));
  if (!routine) return orders(ctx, [ending]);
  try {
    const body = stepBody(routine);
    const { order } = parse(ctx, routine.action, body);
    if (order) {
      const after = wasm.simApply(ctx.snapshot.state, ctx.seat, JSON.stringify(order), secondsNow());
      if (!wasm.checkOrder(after, ctx.seat, JSON.stringify(END_ORDER), secondsNow())) {
        return orders(ctx, [{ order, why: trimWhy(body.why) }, ending], routine);
      }
    }
  } catch (error) {
    reportError("optional-end-turn-order", error);
  }
  return orders(ctx, [ending]);
}

function plan(ctx: Context, action: string, body: Params, spend: boolean): Plan {
  const parsed = parse(ctx, action, body);
  if (parsed.pickRealm !== undefined) return pick(ctx, parsed.pickRealm);
  if (!parsed.order) throw new Error("Missing order");
  const entry = { order: parsed.order, why: trimWhy(body.why) };
  return action === "end_turn" && spend && !holdsOrders(body.hold) ? earlyEnd(ctx, entry) : orders(ctx, [entry]);
}

async function submit(ctx: Context, planned: Plan, deadline: number) {
  try {
    return await send(planned.instructions, planned.units, deadline, ctx.authority);
  } catch (error) {
    // Size is checked before submission.
    if (!(error instanceof TxTooLarge) || !planned.smaller) throw error;
    return send(planned.smaller, planned.units, deadline, ctx.authority);
  }
}

async function refresh(ctx: Context, deadline: number, slot: number) {
  try {
    const snapshot = await within(readMatch(ctx.match, deadline, slot), deadline, null);
    return snapshot && { ...ctx, snapshot };
  } catch (error) {
    reportError("action-state", error);
    return null;
  }
}

export async function execute(ctx: Context, action: string, body: Params, deadline: number, spend = false): Promise<Result> {
  let planned: Plan;
  try {
    planned = plan(ctx, action, body, spend);
  } catch (error) {
    if (error instanceof RuleError) return { kind: "local", ctx, reason: error.message };
    throw error;
  }
  let slot: number;
  try {
    slot = (await submit(ctx, planned, deadline - 350)).slot;
  } catch (error) {
    const reason = transactionRefusal(error) ?? (error instanceof TxFailure ? "The chain refused this action." : undefined);
    if (!reason) reportError("agent-action", error);
    const latest = await refresh(ctx, deadline, ctx.snapshot.slot);
    return { kind: reason ? "rejected" : "unknown", ctx: latest ?? ctx, reason: reason ?? UNCONFIRMED };
  }
  const latest = await refresh(ctx, deadline, slot);
  return { kind: "applied", ctx: latest ?? ctx, fresh: !!latest, carried: planned.carried };
}
