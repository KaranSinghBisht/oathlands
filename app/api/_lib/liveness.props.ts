/**
 * The properties every fuzzed call is checked against, for liveness.test.ts and liveness-stubborn.test.ts.
 * P1: on an open turn a call takes a step or lands nothing; landing nothing is a free strike or a service failure,
 * and the advisers act only on a second strike in a row at one position. P3: the reply accounts truthfully for what
 * landed. P4: the reply's shape, `next` and wording. P5: no double spend. P2 (stubborn agents) is in its own suite.
 */
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import bs58 from "bs58";
import wasm from "../../wasm/node/oathlands.js";
import type { Params } from "./http.ts";
import {
  ACTIONS, actionParams, AGENT, chain, decisionsRaised, nextCall, payer, phrase, round, viewOf, type Done, type Scenario,
} from "./liveness.sim.ts";

type Step = { action: string; params: Params; because: string | null; grave: boolean };
export type Finding = { prop: string; msg: string };
const KNOWN_ACTIONS = new Set<string>(ACTIONS);
const DIRECT = new Set<string>(ACTIONS.filter(a => a !== "wait" && a !== "follow_counsel"));
const affirmed = (v: unknown) => v === true || (typeof v === "string" && ["true", "yes", "1"].includes(v.trim().toLowerCase()));
const LEAK = /\/Users\/|node_modules|rpc\.test|https?:\/\/|\bat \S+:\d+|Error:|RuntimeError|unreachable|panicked|AnchorError|Program log|\.rs\b|\.ts\b/;
const SECRETS = [bs58.encode(payer.secretKey), bs58.encode(AGENT.secretKey), Buffer.from(payer.secretKey).toString("hex")];
export const STATE = "Call GET /api/state.";
export const CONFIRMED_UNREAD = "Action confirmed. Call GET /api/state for the updated view.";
const PAYER_NEXT = "Wait 30 seconds, then call GET /api/state.";
/** A service failure: the relay could not send, confirm or pay, or had no time. Never the agent's mistake. */
export const SERVICE =
  /Nothing was sent\. Send it again\.|was not sent|unconfirmed\. Do not resend|cannot pay for moves|too little time|could not be read/;
/** A free strike's error: the reason, "Nothing was done.", and on an open turn the warning about a second one. */
const NOTHING_DONE = /Nothing was done\.(?: If your next call also does nothing, your advisers will take one step for you\.)?$/;
const OPEN_WAIT_NEXT = "It is your turn, so there is nothing to wait for: call follow_counsel, or give your own order.";

export function openTurn(state: Buffer) {
  const v = viewOf(state);
  return v.phase === "playing" && v.you?.status === "alive" && v.you.turnEnded === false;
}

export const position = (state: Buffer) => `${round(state)}:${wasm.moveCounter(state, 0)}`;

export function progressed(d: Done) {
  const [a, b] = [d.after, d.before];
  if (wasm.phase(a) !== 2 || round(a) !== round(b) || wasm.moveCounter(a, 0) > wasm.moveCounter(b, 0)) return true;
  const you = viewOf(a).you;
  return you.turnEnded === true || you.status !== "alive";
}

const landedAny = (d: Done) => d.subs.some(s => s.agent && s.landed);
const errorOf = (d: Done) => typeof d.outcome?.payload.error === "string" ? d.outcome.payload.error : "";

/** A `round` or `moveNumber` with a whole number in it that differs from the current one: a strike for any action. */
function staleGuard(d: Done): boolean {
  const differs = (value: unknown, current: number) => {
    const text = typeof value === "number" && Number.isFinite(value) ? String(value) : value;
    const digits = typeof text === "string" && !/^\s*\{\{\s*\w+\s*\}\}\s*$/.test(text) ? /-?\d{1,12}/.exec(text) : null;
    return !!digits && Number(digits[0]) !== current;
  };
  return differs(d.call.body.round, round(d.before)) || differs(d.call.body.moveNumber, wasm.moveCounter(d.before, 0));
}

/** Calls that are not the agent's mistake and may land nothing: strict, short budgets, faults, deliberate actions. */
function exemption(d: Done): string | null {
  const { action, body } = d.call;
  if (action === "abdicate") return action;
  if (affirmed(body.strict)) return "strict";
  if (d.budget < 2_200) return "under 2.2 s";
  if (d.call.fault && d.call.fault !== "none") return `fault ${d.call.fault}`;
  if (SERVICE.test(errorOf(d))) return "service failure";
  return null;
}

/** Was this call a strike: on an open turn, not strict, nothing landed, and not a service failure. */
export function wasStrike(d: Done): boolean {
  return openTurn(d.before) && !d.call.overlap && !affirmed(d.call.body.strict) && !landedAny(d) && !SERVICE.test(errorOf(d));
}

/**
 * `struckAt`: the position of the previous call in this sequence if it was a strike there, so the advisers may act
 * now. Every first call from a freshly loaded state has none.
 */
export function liveness(d: Done, stats: Stats, struckAt: string | null = null): string[] {
  if (!openTurn(d.before) || d.call.overlap) return [];
  const error = errorOf(d);
  const out: string[] = [];
  if (error.startsWith("Refused:") && landedAny(d) && struckAt !== position(d.before)) {
    out.push("the advisers acted on a first mistake");
  }
  const exempt = exemption(d);
  if (exempt) {
    stats.add(`P1 exempt: ${exempt}`);
    return out;
  }
  stats.add("P1 open-turn calls checked");
  if (progressed(d)) return out;
  if (d.call.action === "follow_counsel" && !staleGuard(d)) return [...out, "follow_counsel took no step on an open turn"];
  stats.add("P1 free strikes");
  if (landedAny(d)) out.push("a call that took no step still landed something");
  if (error === "" && d.call.action !== "wait") out.push("a call that took no step has no error");
  if (error && !NOTHING_DONE.test(error)) out.push("a call that took no step does not say nothing was done");
  return out;
}

let largestReply = 0;

/** `next` is the view's own call, or a call to the state when the view may be old, or the same call again. */
function nextFits(p: Record<string, any>, d: Done): string[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const error = typeof p.error === "string" ? p.error : "";
  // A call that ended the turn just before the round turned says so ahead of the new round's call.
  // An adviser step or a turn that ended just before the round turned is said ahead of the view's own call.
  const call = typeof p.next === "string"
    ? p.next.replace(/^Your advisers just took a step for you \(see error\)\. /, "")
      .replace(/^Round \d+ is over\. Round \d+ has begun\. /, "")
    : p.next;
  const retired = p.phase !== "finished" && p.you?.status === "defeat";
  const allowed = [nextCall(p as Parameters<typeof nextCall>[0], retired), CONFIRMED_UNREAD, STATE, PAYER_NEXT,
    ...(d.call.action === "wait" && p.error === null ? [`${OPEN_WAIT_NEXT}${decisionsRaised(p as Parameters<typeof decisionsRaised>[0])}`] : [])];
  const roundCall = d.call.action === "end_turn" && call === `Call end_turn with round ${p.round}, or call follow_counsel.`;
  if (!allowed.includes(call) && !roundCall && !/^Call [a-z_]+ again\.$/.test(call)) {
    return [`next ${JSON.stringify(p.next)} does not fit`];
  }
  if (/Do not resend/.test(error) && p.next !== STATE) return ["error says do not resend but next names another call"];
  if (/Send it again/.test(error) && !/ again\.$/.test(p.next)) return ["error says send it again but next does not"];
  if (/Call GET \/api\/state/.test(error) && !/GET \/api\/state/.test(p.next)) return ["error and next name different calls"];
  return [];
}

export function shape(d: Done): string[] {
  if (d.thrown || !d.outcome) return [`threw: ${d.thrown instanceof Error ? d.thrown.message : String(d.thrown)}`];
  const out: string[] = [];
  const p = d.outcome.payload;
  let json = "";
  try { json = JSON.stringify(p); } catch (error) { out.push(`payload is not JSON: ${String(error)}`); }
  largestReply = Math.max(largestReply, Buffer.byteLength(json));
  if (Buffer.byteLength(json) >= 64_000) out.push(`payload is ${Buffer.byteLength(json)} bytes, over the response cap`);
  const status = d.outcome.status ?? 200;
  // An unknown route answers 404, unless its second strike landed an adviser step (then 200, with carriedOut).
  const stepped = Array.isArray(p.carriedOut) && p.carriedOut.length > 0;
  if (status !== (KNOWN_ACTIONS.has(d.call.action) || stepped ? 200 : 404)) out.push(`status ${status}`);
  if (p.error !== null && typeof p.error !== "string") out.push("error is neither text nor null");
  if (typeof p.next !== "string") out.push("next is not text");
  else out.push(...nextFits(p, d));
  const text = `${p.error ?? ""} ${p.next}`;
  if (LEAK.test(text)) out.push(`internal detail in the reply: ${text.slice(0, 200)}`);
  if (SECRETS.some(secret => json.includes(secret))) out.push("key material in the reply");
  const carried = p.carriedOut as Step[] | undefined;
  if (carried !== undefined && (!Array.isArray(carried) ||
      carried.some(s => typeof s?.action !== "string" || !s.params || typeof s.params !== "object"))) {
    out.push("carriedOut is malformed");
  }
  return out;
}

function canon(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canon).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map(k => `${k}:${canon((value as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** The order a body stands for under the rules, or a marker when the rules refuse to parse it. */
function orderFor(state: Buffer, action: string, params: Params): string {
  if (action === "end_turn") return canon({ endTurn: {} });
  let parsed: { order?: unknown; pickRealm?: number; error?: string };
  try {
    parsed = JSON.parse(wasm.parseAction(state, 0, action, JSON.stringify(actionParams(params))));
  } catch (error) {
    return `unparsable ${action}: ${error instanceof Error ? error.message : String(error)}`;
  }
  if (parsed.pickRealm !== undefined) return canon({ pickRealm: parsed.pickRealm });
  return parsed.order ? canon(parsed.order) : `unparsable ${action}: ${parsed.error}`;
}

/** Adviser steps are replayed one after another, each parsed on the state the steps before it left. */
function accounted(d: Done, error: string, acted: Step[]): string[] {
  const out: string[] = [];
  let state = d.before;
  for (const step of acted) {
    const order = orderFor(state, step.action, step.params);
    out.push(order);
    const parsed = JSON.parse(wasm.parseAction(state, 0, step.action, JSON.stringify(actionParams(step.params))));
    // The landing time is not known here; a step the clock now refuses only leaves the later parses on this state.
    const time = BigInt(Math.floor(Date.now() / 1_000));
    if (parsed.order && !wasm.checkOrder(state, 0, JSON.stringify(parsed.order), time)) {
      state = Buffer.from(wasm.simApply(state, 0, JSON.stringify(parsed.order), time));
    }
  }
  const { action, body } = d.call;
  if (!DIRECT.has(action) || error.startsWith("Refused:")) return out;
  return [...out, orderFor(d.before, action, body)];
}

export function truth(d: Done): string[] {
  const p = d.outcome?.payload;
  if (!p) return [];
  const landed = d.subs.filter(s => s.agent && s.landed).filter((s, i, all) => all.findIndex(o => o.sig === s.sig) === i)
    .flatMap(s => [...s.picks.map(realm => canon({ pickRealm: realm })), ...s.orders.map(o => canon(o.order))]);
  const carried = (Array.isArray(p.carriedOut) ? p.carriedOut : []) as Step[];
  const acted = carried.filter(s => s.action !== "wait");
  const error = typeof p.error === "string" ? p.error : "";
  const out = acted.length > 1 && d.call.action !== "end_turn" ? [`carriedOut names ${acted.length} adviser steps`] : [];
  if (!landed.length) {
    if (acted.length) out.push(`carriedOut names ${acted[0].action} but no order of this seat landed`);
    const claims = error === "" && DIRECT.has(d.call.action) && openTurn(d.before) && p.next !== CONFIRMED_UNREAD;
    if (claims && (d.outcome?.status ?? 200) === 200) out.push("the reply reports success but no order of this seat landed");
    if (/acted instead: (?!waited)/.test(error)) out.push("error names an adviser step that did not land");
    return out;
  }
  if (/unconfirmed/i.test(error)) return acted.length ? [...out, "an unconfirmed reply names an adviser step"] : out;
  const expected = accounted(d, error, acted);
  if (expected.join(" + ") !== landed.join(" + ")) {
    out.push(`landed ${landed.join(" + ")} but the reply accounts for ${expected.join(" + ") || "nothing"}`);
  }
  if (acted.length && error.startsWith("Refused:") && !error.includes(`acted instead: ${phrase(acted[0])}`)) {
    out.push("error does not name the adviser step that landed");
  }
  return out;
}

/**
 * A fresh reply shows the seat's move counter and turn state as the chain has them when the reply is sent. Only the
 * agent moves its own seat's counter; after abdication the crank's steward does, possibly while the reply is built.
 */
export function viewMatches(d: Done): string[] {
  const p = d.outcome?.payload;
  // A reply whose view may predate its landed steps sends the agent to the state; it is not held to the chain.
  if (!p || p.phase !== "playing" || p.you?.status !== "alive" || String(p.next).includes("Call GET /api/state") ||
      /unconfirmed/.test(String(p.error))) return [];
  const chainMove = wasm.moveCounter(d.atReturn, 0);
  if (p.moveNumber !== chainMove) return [`reply shows moveNumber ${p.moveNumber}, the chain has ${chainMove}`];
  const ended = viewOf(d.atReturn).you.turnEnded;
  if (p.round === round(d.atReturn) && p.you?.turnEnded !== ended) return [`reply shows turnEnded ${p.you?.turnEnded}, the chain has ${ended}`];
  return [];
}

/** At most one transaction per call lands, except end_turn's bundle, which may be split; never a second order after an unsure send. */
export function spend(d: Done): string[] {
  const out = [...d.problems, ...ownRound(d)];
  const agent = d.subs.filter(s => s.agent);
  const signatures = [...new Set(agent.map(s => s.sig))];
  const landed = signatures.filter(sig => agent.some(s => s.sig === sig && s.landed));
  const bundle = d.call.action === "end_turn";
  if (signatures.length > (bundle ? 4 : 2)) out.push(`${signatures.length} transactions sent for this seat in one call`);
  if (landed.length > (bundle ? 3 : 1)) out.push(`${landed.length} transactions of this seat landed in one call`);
  const cap = bundle ? 9 : 1;
  for (const s of agent.filter(a => a.landed)) if (s.orders.length > cap) out.push(`${s.orders.length} orders landed in one transaction`);
  const unsure = agent.findIndex(s => s.fault === "noStatus" || s.fault === "dropped");
  if (unsure >= 0 && agent.slice(unsure + 1).some(s => s.sig !== agent[unsure].sig)) {
    out.push("another order was sent after an unconfirmed submission");
  }
  return out;
}

/**
 * A turn ending is bound to the round it was decided in: the call's round for the agent's own end_turn, and for one
 * the advisers carried out (follow_counsel, wait, a second strike) the round its plan step names. One that lands in a
 * later round ended a turn nobody chose (review rounds 1 and 2: the bundle, and the advisers' ending after the clock).
 */
function ownRound(d: Done): string[] {
  if (wasm.phase(d.before) !== 2) return [];
  const own = d.call.action === "end_turn";
  const carried = (Array.isArray(d.outcome?.payload.carriedOut) ? d.outcome!.payload.carriedOut : []) as Step[];
  // An unconfirmed reply names no step; then the ending can only have been decided in the call's own round.
  const decided = carried.find(step => step.action === "end_turn")?.params.round ?? round(d.before);
  const out: string[] = [];
  for (const sub of d.subs.filter(s => s.agent && s.landed && s.round !== undefined)) {
    const ends = sub.orders.some(o => "endTurn" in o.order);
    if (own && sub.round! > round(d.before)) {
      out.push(`an end_turn called in round ${round(d.before)} landed ${sub.orders.length} orders in round ${sub.round}`);
    } else if (!own && ends && String(decided) !== String(sub.round)) {
      out.push(`a ${d.call.action} landed a turn ending in round ${sub.round} decided for round ${decided}`);
    }
  }
  return out;
}

/** reportError lines from the action path mean an exception the relay did not expect. */
function unexpected(d: Done): string[] {
  const lines = d.reports.map(line => JSON.parse(line) as { operation: string; type: string; issue?: string });
  return lines.filter(l => (l.operation === "agent-action" || l.operation === "request") && l.issue !== "deadline")
    .map(l => `relay reported an unexpected ${l.operation} error (${l.type}, ${l.issue ?? "no issue"})`);
}

export function check(d: Done, stats: Stats, struckAt: string | null = null): Finding[] {
  const tag = (prop: string) => (msg: string) => ({ prop, msg });
  return [...liveness(d, stats, struckAt).map(tag("P1")), ...truth(d).map(tag("P3")), ...viewMatches(d).map(tag("P3")),
    ...shape(d).map(tag("P4")), ...unexpected(d).map(tag("P4")), ...spend(d).map(tag("P5"))];
}

export class Stats extends Map<string, number> {
  add(key: string, n = 1) { this.set(key, (this.get(key) ?? 0) + n); }
}

const clip = (value: unknown) => JSON.stringify(value, (_, v) => typeof v === "string" && v.length > 40 ? `${v.slice(0, 37)}...(${v.length})` : v);

export function repro(sc: Scenario, d: Done, step: number) {
  const p = d.outcome?.payload;
  const sent = d.subs.filter(s => s.agent).map(s => s.landed ? `landed ${clip(s.orders.map(o => o.order))}` : s.refusal ?? s.fault);
  return `seed=${sc.seed} [${sc.desc}] step=${step} POST /api/act/${d.call.action} ${clip(d.call.body)} ` +
    `budget=${d.budget}ms fault=${d.call.fault ?? "none"} latency=${d.call.latency ?? 0}ms took=${d.took}ms -> ` +
    `status=${d.outcome?.status ?? 200} ` +
    `error=${clip(p?.error)} next=${clip(p?.next)} carriedOut=${clip(p?.carriedOut)} sent=[${sent.join("; ")}]`;
}

export type Ledger = { stats: Stats; failures: string[] };
export const ledger = (): Ledger => ({ stats: new Stats(), failures: [] });

export function record(l: Ledger, sc: Scenario, d: Done, step: number, struckAt: string | null = null) {
  l.stats.add("calls");
  for (const r of d.reports) {
    const { operation, issue } = JSON.parse(r) as { operation: string; issue?: string };
    l.stats.add(`relay error report: ${operation} ${issue ?? ""}`);
  }
  for (const f of check(d, l.stats, struckAt)) {
    l.failures.push(`${f.prop} ${f.msg} | ${repro(sc, d, step)}`);
    l.stats.add(`VIOLATION ${f.prop} ${f.msg.replace(/\d+/g, "N").slice(0, 90)}`);
  }
}

export function settle(t: TestContext, l: Ledger, started: number) {
  t.diagnostic(`largest agent transaction so far: ${chain.largest} of 1232 bytes; largest reply ${largestReply} bytes`);
  for (const [k, v] of [...l.stats].sort()) t.diagnostic(`${k}: ${v}`);
  t.diagnostic(`wall time ${Math.round(performance.now() - started)} ms`);
  assert.deepEqual(l.failures.slice(0, 12), [], `${l.failures.length} violations`);
}
