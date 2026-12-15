/**
 * Property tests for `act` (every POST /api/act/<action>), checked against liveness.props.ts: each call from random
 * play states and lobbies, random agents playing on with injected RPC faults, slow confirmation and the round clock's
 * edge. The harness is liveness.sim.ts; stubborn agents and the fixed defects LF1 to LF4 are in
 * liveness-stubborn.test.ts. Every violation message names the seed, the state and the exact call.
 */
import { test, type TestContext } from "node:test";
import wasm from "../../wasm/node/oathlands.js";
import type { Params } from "./http.ts";
import {
  ACTIONS, candidates, chain, endSeat, firstOf, genBody, idle, lobby, load, nowSec, ODD, pickAction, rng, round, run,
  scenario, viewOf, type Call, type Done, type Fault, type Scenario, type View,
} from "./liveness.sim.ts";
import { ledger, openTurn, position, progressed, record, repro, settle, wasStrike } from "./liveness.props.ts";

/** Where the relay now counts a strike for this seat, after call `d`, given where it counted one before. */
function struckAfter(previous: string | null, d: Done): string | null {
  if (wasStrike(d)) return position(d.before);
  return position(d.after) === previous && !d.subs.some(s => s.agent && s.landed) ? previous : null;
}

const SWEEP_SEEDS = [11, 23, 37, 41, 59, 61];

test("P1/P3/P4/P5 sweep: every action with generated bodies, from play states and lobbies", async t => {
  const started = performance.now();
  const l = ledger();
  const states = [...SWEEP_SEEDS.map(seed => scenario(seed, { ended: false, into: 10 + (seed % 150) })),
    lobby(1, 1, false), lobby(2, 2, false), lobby(3, 2, true)];
  for (const sc of states) {
    l.stats.add(`states: ${sc.desc}`);
    for (const [a, action] of [...ACTIONS, ...ODD.slice(0, 3)].entries()) {
      for (let b = 0; b < (sc.desc.startsWith("lobby") ? 4 : 9); b++) {
        load(sc);
        const r = rng(sc.seed * 10_000 + a * 100 + b);
        const budget = r.chance(0.12) ? 1_000 + r.int(3_500) : 9_000;
        record(l, sc, await run({ action, body: genBody(action, viewOf(sc.state), r), budget }), a * 100 + b);
      }
    }
  }
  settle(t, l, started);
});

const TRAJECTORIES = 40;
const TRAJECTORY_CALLS = 30;
const FAULTS: Fault[] = ["lost", "noStatus", "noRead", "dropped"];

test("P1/P3/P4/P5 trajectories: random agents play on from random states, with injected RPC faults", async t => {
  const started = performance.now();
  const l = ledger();
  for (let n = 0; n < TRAJECTORIES; n++) {
    const sc = scenario(1_000 + n);
    load(sc);
    const r = rng(77_000 + n);
    let view: View = viewOf(sc.state);
    let struck: string | null = null;
    for (let step = 0; step < TRAJECTORY_CALLS && wasm.phase(chain.state) === 2; step++) {
      if (viewOf(chain.state).you.status !== "alive") break;
      const action = pickAction(r);
      const fault = r.chance(0.08) ? r.pick(FAULTS) : "none";
      const budget = r.chance(0.08) ? 1_000 + r.int(4_000) : 9_000;
      const latency = r.chance(0.3) ? r.pick([400, 1_500, 3_000, 6_000]) : 0;
      const d = await run({ action, body: genBody(action, view, r), budget, fault, latency });
      record(l, sc, d, step, struck);
      struck = struckAfter(struck, d);
      view = d.outcome?.payload ?? viewOf(chain.state);
      if (sc.agents === 2 && r.chance(0.3)) chain.state = endSeat(chain.state, 1, nowSec());
      if (position(chain.state) !== position(d.after)) struck = null;
      await idle(1_000 + r.int(15_000));
    }
    l.stats.add(`trajectories ending in round ${round(chain.state)}`);
  }
  settle(t, l, started);
});

type Fixed = [string, (v: View) => Params];

/** Each fixed body from each state, once per variant (fault, budget or confirmation latency). */
async function matrix(t: TestContext, states: Scenario[], bodies: Fixed[], variants: Partial<Call>[]) {
  const started = performance.now();
  const l = ledger();
  for (const sc of states) {
    for (const [action, body] of bodies) {
      for (const variant of variants) {
        load(sc);
        record(l, sc, await run({ action, body: body(viewOf(sc.state)), ...variant }), 0);
      }
    }
  }
  settle(t, l, started);
}

test("P5/P3 faults: lost responses, missing statuses, missed reads and dropped submissions", t =>
  matrix(t, [5, 6, 7, 8].map(seed => scenario(seed, { ended: false, into: 20 })), [["follow_counsel", () => ({})],
    ["wait", () => ({})], ["end_turn", v => ({ round: v.round })], ["end_turn", v => ({ round: v.round, hold: true })],
    ["end_turn", v => ({ round: v.round, why: "🦉".repeat(35) })], ["move", () => ({ army: "40", to: "A1" })],
    ["build", v => firstOf(v, "build")]], FAULTS.flatMap(fault => [3_000, 9_000].map(budget => ({ fault, budget })))));

test("P1/P3/P5 calls near the round's 300 seconds, landing after them, with another caller turning the round", t =>
  // Also after the clock with the turn spent down, where follow_counsel's only step is the turn ending (review-2 N1).
  matrix(t, [5, 6, 7, 11].flatMap(seed => [...[294, 296, 298].map(into => scenario(seed, { ended: false, into, partial: 0 })),
    scenario(seed, { ended: false, into: 301, partial: 12 })]),
    ["build", "move", "recruit"].map((action): Fixed => [action, v => firstOf(v, action)])
      .concat([["follow_counsel", () => ({})], ["wait", () => ({})], ["end_turn", v => ({ round: v.round })],
        ["end_turn", v => ({ round: v.round, hold: true })]]),
    [{ latency: 1_500 }, { latency: 3_000 }, { latency: 1_500, outsider: true }, { latency: 3_000, outsider: true }]));

test("lobby flow: follow_counsel alone, or pick_realm then wait, reaches an open turn", async t => {
  const started = performance.now();
  const l = ledger();
  const flows: [string, (v: View) => Call][] = [["follow_counsel", () => ({ action: "follow_counsel", body: {} })],
    ["pick_realm then wait", v => v.you?.realm ? { action: "wait", body: {} } : { action: "pick_realm", body: { realm: "Saltreach" } }]];
  for (const [name, next] of flows) {
    for (const agents of [1, 2]) {
      const sc = lobby(7, agents, false);
      load(sc);
      let [view, calls] = [viewOf(sc.state), 0];
      for (; calls < 40 && !openTurn(chain.state); calls++) {
        const d = await run(next(view));
        record(l, sc, d, calls);
        view = d.outcome?.payload ?? viewOf(chain.state);
        if (agents === 2 && calls === 2) chain.state = Buffer.from(wasm.simPickRealm(chain.state, 1, 1));
        await idle(3_000);
      }
      l.stats.add(`flow ${name}, ${agents} agents: open turn after ${calls} calls, phase ${viewOf(chain.state).phase}`);
      if (!openTurn(chain.state)) l.failures.push(`${name} with ${agents} agents: no open turn after ${calls} calls`);
    }
  }
  settle(t, l, started);
});

test("P3/P5 slow confirmation: transactions land 0.4 to 12 s after submission, and the agent calls again meanwhile", async t => {
  const started = performance.now();
  const l = ledger();
  const bodies: [string, (v: View) => Params][] = [["follow_counsel", () => ({})], ["wait", () => ({})],
    ["end_turn", v => ({ round: v.round })], ["move", () => ({ army: "40", to: "A1" })],
    ["build", v => candidates(v, rng(1)).find(c => c.action === "build")?.params ?? {}]];
  for (const seed of [5, 6, 7]) {
    const sc = scenario(seed, { ended: false, into: 20 });
    for (const [action, body] of bodies) {
      for (const latency of [400, 1_500, 3_000, 5_000, 8_000, 12_000]) {
        load(sc);
        const first = await run({ action, body: body(viewOf(sc.state)), latency, overlap: true });
        record(l, sc, first, 0);
        // The agent calls again while the first transaction may still be in flight.
        const second = await run({ action: "follow_counsel", body: {}, latency });
        record(l, sc, second, 1);
        const landed = [...new Map([...first.subs, ...second.subs].filter(s => s.agent && s.landed).map(s => [s.sig, s])).values()];
        const moves = landed.flatMap(s => s.orders).length;
        if (openTurn(sc.state) && !progressed({ ...second, before: sc.state })) {
          l.failures.push(`P1 two overlapping calls made no progress | ${repro(sc, second, 1)}`);
        }
        if (wasm.moveCounter(chain.state, 0) - wasm.moveCounter(sc.state, 0) !== moves) {
          l.failures.push(`P5 move counter and landed orders disagree after two overlapping calls | ${repro(sc, second, 1)}`);
        }
        l.stats.add(`overlap: ${landed.length} of ${[...first.subs, ...second.subs].filter(s => s.agent).length} agent transactions landed`);
      }
    }
  }
  settle(t, l, started);
});
