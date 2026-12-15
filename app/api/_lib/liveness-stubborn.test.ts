/**
 * P2: an agent repeating any single call gets through each round in a bounded number of calls, and no single
 * mistake costs it anything. Also the regression tests for LF1 to LF4 (.omc/reports/audit2/liveness-fuzz.md), fixed
 * in the Dec 15 fix round. The harness is liveness.sim.ts; the per-call properties are liveness.props.ts.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import wasm from "../../wasm/node/oathlands.js";
import type { Params } from "./http.ts";
import {
  AGENT, chain, drain, END, endSeat, firstOf, getState, idle, load, MATCH, nowSec, pump, round, run, scenario, spectate,
  unmet, viewOf, type Call, type Scenario, type Shape, type View,
} from "./liveness.sim.ts";
import {
  CONFIRMED_UNREAD, ledger, progressed, repro, settle, shape, spend, truth, viewMatches, type Ledger,
} from "./liveness.props.ts";

type Stubborn = { name: string; action: string; body: (now: View, first: View) => Params; exempt?: string };

const STUBBORN: Stubborn[] = [
  { name: "wait", action: "wait", body: () => ({}) },
  { name: "follow_counsel", action: "follow_counsel", body: () => ({}) },
  { name: "follow_counsel strict", action: "follow_counsel", body: () => ({ strict: true }) },
  { name: "end_turn", action: "end_turn", body: () => ({}) },
  { name: "end_turn with the current round", action: "end_turn", body: v => ({ round: String(v.round) }) },
  { name: "end_turn with the current round and hold", action: "end_turn", body: v => ({ round: v.round, hold: true }) },
  { name: "end_turn with round 'soon'", action: "end_turn", body: () => ({ round: "soon" }) },
  { name: "end_turn with 'Round N'", action: "end_turn", body: v => ({ round: `Round ${v.round}` }) },
  { name: "build, legal once", action: "build", body: (_, f) => firstOf(f, "build") },
  { name: "move, legal once", action: "move", body: (_, f) => firstOf(f, "move") },
  { name: "recruit 1 spears", action: "recruit", body: () => ({ city: "0", unit: "spears", count: "1" }) },
  { name: "research war", action: "research", body: () => ({ track: "war" }) },
  { name: "advance_age", action: "advance_age", body: () => ({}) },
  { name: "found_city army 0", action: "found_city", body: () => ({ army: "0" }) },
  { name: "upgrade_city 0", action: "upgrade_city", body: () => ({ city: "0" }) },
  { name: "propose_treaty to an unmet realm", action: "propose_treaty", body: (_, f) => ({ realm: unmet(f), kind: "truce", rounds: "3" }) },
  { name: "answer_treaty with no offer", action: "answer_treaty", body: (_, f) => ({ realm: unmet(f), answer: "accept" }) },
  { name: "declare_war on an unmet realm", action: "declare_war", body: (_, f) => ({ realm: unmet(f) }) },
  { name: "renounce_alliance with no alliance", action: "renounce_alliance", body: (_, f) => ({ realm: unmet(f) }) },
  { name: "send_tribute to an unmet realm", action: "send_tribute", body: (_, f) => ({ realm: unmet(f), resource: "gold", amount: "1" }) },
  { name: "trade without a market", action: "trade", body: () => ({ give: "grain", get: "timber", amount: "1" }) },
  { name: "move, never legal", action: "move", body: () => ({ army: "40", to: "A1", share: "all" }) },
  { name: "end_turn with round 1 forever", action: "end_turn", body: () => ({ round: "1" }) },
  { name: "pick_realm", action: "pick_realm", body: () => ({ realm: "Ashkar" }) },
  { name: "unknown action end-turn", action: "end-turn", body: () => ({}) },
  // strict never acts, so a repeated strict wait holds until the round's clock: bounded in time, not calls.
  { name: "wait strict", action: "wait", body: () => ({ strict: true }), exempt: "strict" },
];

const ROUNDS = 4;

/**
 * The most calls a repeated mistake may take in a round: two per routine step the realm can take (Orders and the
 * Council action left at the round's start: a free strike, then the advisers' step), two to end the turn, one for a
 * stale value's first grace and one held call while the round turns. It follows the realm's budget, not a plan.
 */
function roundBound(state: Buffer): number {
  const you = viewOf(state).you as { ordersLeft: number; councilLeft: number };
  return 2 * (you.ordersLeft + you.councilLeft) + 4;
}

type Run = { rounds: number; calls: number; perRound: number[]; bounds: number[]; free: number };
type Rival = "none" | "slow" | "silent";
type Setup = { spectator: boolean; rival: Rival };

/** The second agent's own end_turn, 60 s into each round, for a slow rival. A silent rival never acts. */
function rivalActs(rival: Rival, roundStarted: number) {
  if (rival !== "slow" || Date.now() - roundStarted < 60_000) return;
  if (!wasm.checkOrder(chain.state, 1, END, nowSec())) chain.state = endSeat(chain.state, 1, nowSec());
}

const fresh = (shape: Partial<Shape> = {}) =>
  scenario(4_242, { seats: 4, agents: 1, length: "skirmish", rounds: 0, partial: 0, ended: false, into: 3, ...shape });

/** The same call twice in a row at one position: the first lands nothing and costs nothing. */
function freeFirst(sc: Scenario, d: Awaited<ReturnType<typeof run>>, previousLanded: boolean, l: Ledger, calls: number) {
  const refused = String(d.outcome?.payload.error ?? "").startsWith("Refused:");
  if (refused && !previousLanded && d.subs.some(s => s.agent && s.landed) && calls === 1) {
    l.failures.push(`P2 the advisers acted on the very first call | ${repro(sc, d, calls)}`);
  }
}

/** One agent repeats one call; the relay's crank plays the bots. `spectator` adds the stream page's world polls. */
async function stubborn(c: Stubborn, setup: Setup, l: Ledger, cap: number): Promise<Run> {
  const sc = fresh({ agents: setup.rival === "none" ? 1 : 2 });
  load(sc);
  const first = viewOf(sc.state);
  const start = round(chain.state);
  let [view, calls, inRound, free, roundStarted, landed] = [first, 0, 0, 0, Date.now() - 3_000, true];
  const perRound: number[] = [];
  const bounds = [roundBound(chain.state)];
  const until = Date.now() + 40 * 60_000; // 40 virtual minutes: a silent rival costs at most two 5-minute rounds
  while (calls < cap && Date.now() < until && round(chain.state) < start + ROUNDS && wasm.phase(chain.state) === 2) {
    const before = round(chain.state);
    const d = await run({ action: c.action, body: c.body(view, first) });
    [calls, inRound] = [calls + 1, inRound + 1];
    for (const f of [...truth(d), ...viewMatches(d), ...shape(d), ...spend(d)]) l.failures.push(`${f} | ${repro(sc, d, calls)}`);
    freeFirst(sc, d, landed, l, calls);
    landed = d.subs.some(s => s.agent && s.landed);
    if (!landed && !progressed(d)) free++;
    view = d.outcome?.payload ?? viewOf(chain.state);
    if (setup.spectator) await spectate(4);
    else await idle(4_000);
    rivalActs(setup.rival, roundStarted);
    if (round(chain.state) !== before) {
      [perRound[perRound.length], inRound, roundStarted] = [inRound, 0, Date.now()];
      bounds.push(roundBound(chain.state));
    }
  }
  return { rounds: round(chain.state) - start, calls, perRound, bounds, free };
}

const SETUPS: Setup[] = [{ spectator: false, rival: "none" }, { spectator: true, rival: "none" },
  { spectator: false, rival: "slow" }, { spectator: false, rival: "silent" }, { spectator: true, rival: "silent" }];
const RIVAL_CASES = new Set(["wait", "follow_counsel", "end_turn", "end_turn with the current round", "build, legal once",
  "move, never legal", "end_turn with round 1 forever", "unknown action end-turn"]);

test("P2 stubborn agents: one repeated call still gets through 4 rounds", async t => {
  const started = performance.now();
  const l = ledger();
  for (const c of STUBBORN) {
    for (const setup of SETUPS) {
      if (setup.rival !== "none" && !RIVAL_CASES.has(c.name)) continue;
      // A silent rival holds each round for the full 5-minute clock, so its bound is in time, not calls.
      const timed = setup.rival !== "none";
      const r = await stubborn(c, setup, l, c.exempt ? 20 : ROUNDS * 120 * 2);
      const label = `${c.name}${setup.rival === "none" ? "" : ` / ${setup.rival} rival`}${setup.spectator ? " / page" : ""}`;
      const summary = `${r.rounds} rounds in ${r.calls} calls, per round [${r.perRound}] within [${r.bounds}], ` +
        `${r.free} free replies`;
      l.stats.add(`P2 ${label}: ${summary}`);
      const within = r.perRound.every((n, i) => n <= (timed ? 120 : r.bounds[i]));
      if (c.exempt || (r.rounds >= ROUNDS && within)) continue;
      l.failures.push(`P2 ${label}: ${summary}`);
    }
  }
  settle(t, l, started);
});

test("LF1: a round or moveNumber with no whole number in it is ignored, not refused", async () => {
  const sc = fresh();
  for (const [action, body] of [["follow_counsel", { round: "Round 1" }], ["end_turn", { round: "Round 1" }],
    ["follow_counsel", { moveNumber: "soon" }], ["follow_counsel", { round: true }], ["build", { round: "{{round}}" }]] as const) {
    load(sc);
    const call = action === "build" ? { ...firstOf(viewOf(sc.state), "build"), ...body } : body;
    const d = await run({ action, body: call });
    assert.ok(progressed(d), repro(sc, d, 0));
  }
  load(sc);
  const waited = await run({ action: "wait", body: { round: "1/12" } });
  assert.equal(waited.outcome?.payload.error, null, repro(sc, waited, 0));
  assert.ok(progressed(await run({ action: "wait", body: { round: "1/12" } })), "the second wait lets the advisers act");
});

type Probe = [string, Call | "GET /api/state"];
const PROBES: Probe[] = [["wait", { action: "wait", body: {} }], ["wait strict", { action: "wait", body: { strict: true } }],
  ["follow_counsel", { action: "follow_counsel", body: {} }], ["GET /api/state", "GET /api/state"],
  ["build (any order)", { action: "build", body: { tile: "A1", what: "farm" } }],
  ["research", { action: "research", body: { track: "war" } }],
  ["propose_treaty", { action: "propose_treaty", body: { realm: "Morrowveil", kind: "truce" } }],
  ["end_turn", { action: "end_turn", body: {} }], ["end_turn round 1", { action: "end_turn", body: { round: 1 } }],
  ["end_turn round 1 hold", { action: "end_turn", body: { round: "1", hold: true } }],
  ["end_turn strict", { action: "end_turn", body: { strict: true } }], ["end_turn stale round 0", { action: "end_turn", body: { round: 0 } }],
  ["pick_realm", { action: "pick_realm", body: { realm: "Ashkar" } }], ["unknown end-turn", { action: "end-turn", body: {} }]];

/** One call in the stalled state: did the round advance, how fast was the reply, how many RPC calls did it make. */
async function probe(sc: Scenario, call: Probe[1]) {
  load(sc);
  const started = Date.now();
  if (call === "GET /api/state") {
    const ctx = { match: MATCH, authority: AGENT, snapshot: { state: chain.state, slot: chain.slot }, seat: 0 };
    Object.assign(chain, { rpc: 0 });
    await pump(getState(ctx, started + 9_000));
    const took = Date.now() - started;
    await drain(started + 9_100);
    return { advanced: round(chain.state) > round(sc.state), took, rpc: chain.rpc };
  }
  const d = await run(call);
  return { advanced: round(d.after) > round(d.before), took: d.took, rpc: chain.rpc };
}

// The second agent is silent, this seat has ended its turn and the round's clock has run out.
const stalled = () => fresh({ agents: 2, ended: true, bots: true, rivalEnded: false, into: 301 });

test("LF2: after the turn has ended every call holds and cranks a stalled round on, end_turn included", async t => {
  const sc = stalled();
  for (const [name, call] of PROBES) {
    const r = await probe(sc, call);
    t.diagnostic(`${name}: round ${r.advanced ? "advanced" : "did not advance"}, reply in ${r.took} ms, ${r.rpc} RPC calls`);
    assert.ok(r.advanced, `${name} did not crank the stalled round`);
  }
});

test("LF3: an order the chain refuses after the local check is a free strike; follow_counsel tries the next step", async () => {
  const sc = scenario(5, { ended: false, into: 298, partial: 0 });
  load(sc);
  const counsel = await run({ action: "follow_counsel", body: {}, latency: 3_000 });
  assert.ok(progressed(counsel), repro(sc, counsel, 0));
  load(sc);
  const body = firstOf(viewOf(sc.state), "build");
  const own = await run({ action: "build", body, latency: 3_000 });
  assert.ok(!own.subs.some(s => s.agent && s.landed), repro(sc, own, 0));
  assert.match(String(own.outcome?.payload.error), /Nothing was done\./, repro(sc, own, 0));
  const again = await run({ action: "build", body, latency: 3_000 });
  assert.ok(progressed(again), repro(sc, again, 1));
});

test("LF4: a confirmed action whose read-back fails sends the agent to the state, with no error", async () => {
  const sc = scenario(5, { ended: false, into: 20 });
  load(sc);
  const d = await run({ action: "end_turn", body: { round: round(sc.state), hold: true }, fault: "noRead" });
  const p = d.outcome!.payload;
  assert.equal(p.error, null, repro(sc, d, 0));
  assert.equal(p.next, CONFIRMED_UNREAD, repro(sc, d, 0));
});
