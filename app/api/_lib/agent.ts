import type { Keypair } from "@solana/web3.js";
import * as wasm from "../../wasm/node/oathlands.js";
import { crank } from "./crank.ts";
import { HttpError, reportError, type Params } from "./http.ts";
import { actionParams, expectedMove, RuleError, trimWhy } from "./input.ts";
import { ix, matchHeader, Phase, readMatch, revisionMemo, type Match, type Order, type Snapshot } from "./program.ts";
import { transactionRefusal } from "./refusals.ts";
import { delay, secondsNow } from "./rpc.ts";
import { send } from "./solana.ts";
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

async function waitForTurn(ctx: Context, deadline: number) {
  const { match, seat, snapshot } = ctx;
  const now = Date.now();
  const until = Math.min(deadline, now + 8_950);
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

function planAction(ctx: Context, action: string, body: Params) {
  const { match, authority, seat, snapshot } = ctx;
  const { state } = snapshot;
  const result = JSON.parse(wasm.parseAction(state, seat, action, JSON.stringify(actionParams(body)))) as Parsed;
  if (result.error) throw new RuleError(result.error);
  if (result.pickRealm !== undefined) {
    if (wasm.phase(state) !== Phase.Lobby) throw new RuleError("Realms can only be picked in the lobby.");
    return {
      instructions: [ix.pick(match, authority.publicKey, result.pickRealm), revisionMemo("pick", snapshot.slot)],
      units: 30_000,
    };
  }
  if (!result.order) throw new Error("Unexpected action parser response");
  const current = wasm.moveCounter(state, seat);
  const expected = expectedMove(body.moveNumber, current);
  if (expected !== current) throw new RuleError("That move number is stale. Read the latest state before trying again.");
  const reason = wasm.checkOrder(state, seat, JSON.stringify(result.order), secondsNow());
  if (reason) throw new RuleError(reason);
  return {
    instructions: [ix.order(match, authority.publicKey, result.order, trimWhy(body.why), expected, null)],
    units: 650_000,
  };
}

export async function act(ctx: Context, action: string, body: Params, deadline: number) {
  const { match, snapshot, seat, authority } = ctx;
  if (!actions.has(action)) {
    return { status: 404, payload: agentView(match, snapshot, seat, "This action is unknown.") };
  }
  if (wasm.phase(snapshot.state) === Phase.Finished) {
    return { payload: agentView(match, snapshot, seat, "This match is over.") };
  }
  if (action === "wait") return { payload: await waitForTurn(ctx, deadline) };
  try {
    const { instructions, units } = planAction(ctx, action, body);
    const receipt = await send(instructions, units, deadline - 1_000, authority);
    const updated = await readMatch(match, deadline, receipt.slot);
    if (!updated) throw new Error("Confirmed match missing");
    const latest = await crank(match, updated, Math.min(deadline, Date.now() + 3_300));
    return { payload: agentView(match, latest, seat) };
  } catch (error) {
    const engine = error instanceof RuleError;
    const refusal = engine ? error.message : transactionRefusal(error);
    if (!refusal) reportError("agent-action", error);
    const fresh = engine ? snapshot : await readMatch(match, deadline, snapshot.slot).catch(() => null) ?? snapshot;
    return {
      payload: agentView(match, fresh, seat, refusal ??
        "The relay could not confirm this action. Read the latest state before retrying."),
    };
  }
}
