/**
 * The strike rule (decisions 1 to 4 of the Dec 15 fix round): one free refusal, then one routine adviser step; a
 * crank before every reply; lenient guards; every action holding like `wait` once the turn has ended.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import wasm from "../../wasm/node/oathlands.js";
import {
  advise, apply, counted, exhaust, lobbyMatch, now, planOf, playingMatch, reply, rig, YOUR_TURN,
} from "./agent.fixture.ts";

const { act } = await import("./agent.ts");
const { report } = await import("./counsel.ts");
const { phrase } = await import("./fallback.ts");
const { setLogSink } = await import("./log.ts");

const ROUTINE = new Set(["move", "recruit", "build", "found_city", "upgrade_city", "research", "advance_age"]);
const routineOf = (state: Buffer) => planOf(state).find(step => !step.grave && ROUTINE.has(step.action))!;
const step = (s: { action: string; params: Record<string, string>; because?: string | null }) =>
  ({ action: s.action, params: s.params, because: s.because ?? null, grave: false });
const WARNING = "If your next call also does nothing, your advisers will take one step for you.";
const NO_ARMY = "You have no army 40; armies[] lists your army ids. Nothing was done.";
/** A first strike on an open turn also says what a second one would do. */
const NO_ARMY_FIRST = `${NO_ARMY} ${WARNING}`;
const OPEN_WAIT_NEXT = "It is your turn, so there is nothing to wait for: call follow_counsel, or give your own order.";
const later = (ctx: ReturnType<typeof playingMatch>) => ({ ...ctx, snapshot: { state: rig.state, slot: 30 } });

test("1: a first refusal at a position sends nothing, spends nothing and says what to call", async () => {
  const ctx = playingMatch();
  const { result, sent, calls } = await counted(() => act(ctx, "move", { army: "40", to: "A1" }, Date.now() + 9_000));
  const body = reply(result);
  assert.equal(sent, 0);
  assert.equal(calls, 0, "nothing due, so the crank made no RPC call either");
  assert.equal(body.error, NO_ARMY_FIRST);
  assert.equal(body.next, YOUR_TURN);
  assert.equal(body.moveNumber, 0);
  assert.equal(body.carriedOut, undefined);
});

test("1: a second refusal in a row at one position lets the advisers take exactly one routine step", async () => {
  const lines: string[] = [];
  const restore = setLogSink(line => lines.push(line));
  try {
    const ctx = playingMatch();
    const first = routineOf(ctx.snapshot.state);
    await act(ctx, "move", { army: "40", to: "A1" }, Date.now() + 9_000);
    const { result, sent } = await counted(() => act(ctx, "research", { track: "war" }, Date.now() + 9_000));
    const body = reply(result);
    assert.equal(sent, 1);
    assert.equal(body.error, "Refused: Not enough lore: research costs 4, you have 0. " +
      `Your advisers acted instead: ${phrase(step(first))}.`);
    assert.deepEqual(body.carriedOut, report([step(first)]));
    assert.deepEqual(rig.state, apply(ctx.snapshot.state, first.action, first.params));
    assert.equal(body.moveNumber, 1);
    assert.equal(JSON.parse(lines.at(-1)!).instead, phrase(step(first)));
    // The step moved the position, so the next mistake is free again.
    const third = await counted(() => act(later(ctx), "move", { army: "40", to: "A1" }, Date.now() + 9_000));
    assert.equal(third.sent, 0);
    assert.equal(reply(third.result).error, NO_ARMY_FIRST);
  } finally {
    setLogSink(restore);
  }
});

test("1: a second refusal with no routine step left ends the turn", async () => {
  const ctx = playingMatch();
  ctx.snapshot.state = rig.state = exhaust(ctx.snapshot.state);
  assert.equal((await counted(() => act(ctx, "move", { army: "40" }, Date.now() + 9_000))).sent, 0);
  const { result, sent } = await counted(() => act(ctx, "move", { army: "40" }, Date.now() + 9_000));
  assert.equal(sent, 1);
  assert.equal(reply(result).you.turnEnded, true);
  assert.deepEqual(reply(result).carriedOut?.map(s => s.action), ["end_turn"]);
  assert.match(reply(result).error ?? "", /^Refused: You have no army 40.* Your advisers acted instead: ended your turn for round 1\.$/);
});

test("1: after a refused diplomatic action the advisers never take a diplomatic step", async t => {
  const ctx = playingMatch();
  const routine = routineOf(ctx.snapshot.state);
  advise(t, [{ action: "propose_treaty", params: { realm: "Vesperine", kind: "truce", rounds: "3" } },
    { action: "answer_treaty", params: { realm: "Vesperine", answer: "accept" } }, routine]);
  for (let i = 0; i < 2; i++) await act(ctx, "declare_war", { realm: "Saltreach" }, Date.now() + 9_000);
  assert.deepEqual(rig.state, apply(ctx.snapshot.state, routine.action, routine.params));
});

test("1: wait on an open turn is free the first time and lets the advisers act the second", async () => {
  const ctx = playingMatch();
  const first = routineOf(ctx.snapshot.state);
  const started = Date.now();
  const free = await counted(() => act(ctx, "wait", {}, Date.now() + 9_000));
  assert.ok(Date.now() - started < 1_000, "the first wait on an open turn does not hold");
  assert.equal(free.sent, 0);
  assert.equal(reply(free.result).error, null);
  assert.equal(reply(free.result).next, OPEN_WAIT_NEXT);
  const { result, sent } = await counted(() => act(ctx, "wait", {}, Date.now() + 9_000));
  assert.equal(sent, 1);
  assert.equal(reply(result).error, "Refused: It is your turn, so there is nothing to wait for. " +
    `Your advisers acted instead: ${phrase(step(first))}.`);
  assert.deepEqual(reply(result).carriedOut, report([step(first)]));
});

test("1: wait twice on an exhausted turn ends it and invites the next wait", async () => {
  const ctx = playingMatch();
  ctx.snapshot.state = rig.state = exhaust(ctx.snapshot.state);
  await act(ctx, "wait", {}, Date.now() + 9_000);
  const { result, sent } = await counted(() => act(ctx, "wait", {}, Date.now() + 9_000));
  assert.equal(sent, 1);
  assert.deepEqual(rig.state, apply(ctx.snapshot.state, "end_turn", {}));
  assert.deepEqual(reply(result).carriedOut?.map(s => s.action), ["end_turn"]);
  assert.equal(reply(result).error, "Refused: It is your turn, so there is nothing to wait for. " +
    "Your advisers acted instead: ended your turn for round 1.");
  assert.match(reply(result).next, /^(?:Your advisers just took a step for you \(see error\)\. )?Call wait\. Waiting on .+\.$/);
});

test("1: strict never acts and is not counted as a strike", async () => {
  const ctx = playingMatch();
  for (const strict of [true, "yes", " 1 "]) {
    const { result, sent } = await counted(() => act(ctx, "move", { army: "40", strict }, Date.now() + 9_000));
    assert.equal(sent, 0);
    assert.equal(reply(result).error, NO_ARMY);
  }
  assert.equal((await counted(() => act(ctx, "move", { army: "40" }, Date.now() + 9_000))).sent, 0);
  assert.equal((await counted(() => act(ctx, "move", { army: "40" }, Date.now() + 9_000))).sent, 1);
});

test("1: a stale end_turn never ends the new round as its first effect", async () => {
  for (const exhausted of [false, true]) {
    const ctx = playingMatch();
    let state: Buffer = apply(ctx.snapshot.state, "end_turn", {});
    state = Buffer.from(wasm.simAdvance(state, now() + 301n));
    if (exhausted) state = exhaust(state);
    ctx.snapshot.state = rig.state = state;
    // Round 1 is the position just before: the first such call is not counted (a late duplicate), then the rule runs.
    const graced = await counted(() => act(ctx, "end_turn", { round: "1" }, Date.now() + 9_000));
    assert.equal(graced.sent, 0);
    assert.equal(reply(graced.result).error, "It is round 2, not round 1. Nothing was done.");
    const free = await counted(() => act(ctx, "end_turn", { round: "1" }, Date.now() + 9_000));
    assert.equal(free.sent, 0);
    assert.equal(reply(free.result).error, `It is round 2, not round 1. Nothing was done. ${WARNING}`);
    assert.equal(reply(free.result).next, "Call end_turn with round 2, or call follow_counsel.");
    const { result } = await counted(() => act(ctx, "end_turn", { round: "1" }, Date.now() + 9_000));
    const acted = reply(result).carriedOut?.map(s => s.action);
    assert.deepEqual(acted, exhausted ? ["end_turn"] : [routineOf(state).action]);
    assert.equal(reply(result).you.turnEnded, exhausted);
  }
});

test("final wasm: after the advisers act on a stale end_turn and the read fails, next sends the agent to the state", async () => {
  const ctx = playingMatch();
  const ended = apply(ctx.snapshot.state, "end_turn", {});
  ctx.snapshot.state = rig.state = Buffer.from(wasm.simAdvance(ended, now() + 301n));
  await act(ctx, "end_turn", { round: "1" }, Date.now() + 9_000);
  await act(ctx, "end_turn", { round: "1" }, Date.now() + 9_000);
  rig.failRead = true;
  try {
    const { result, sent } = await counted(() => act(ctx, "end_turn", { round: "1" }, Date.now() + 9_000));
    assert.equal(sent, 1, "the advisers' step landed");
    assert.match(reply(result).next, /Call GET \/api\/state/);
    assert.doesNotMatch(reply(result).next, /Call end_turn with round/, "no action invited on a view older than the step");
  } finally {
    rig.failRead = false;
  }
});

test("1: an unknown action and a late pick_realm are strikes too", async () => {
  const ctx = playingMatch();
  const unknown = await counted(() => act(ctx, "end-turn", {}, Date.now() + 9_000));
  assert.equal(unknown.result.status, 404);
  assert.equal(unknown.sent, 0);
  assert.match(reply(unknown.result).error ?? "", /^This action is unknown.*Nothing was done\. If your next call/);
  const pick = await counted(() => act(ctx, "pick_realm", { realm: "Ashkar" }, Date.now() + 9_000));
  assert.equal(pick.sent, 1, "the second strike in a row acts");
  assert.match(reply(pick.result).error ?? "", /^Refused: Realms can only be picked in the lobby\. Your advisers acted/);
});

test("chaos R3: an unknown action answers 404, except when its second strike landed a step (200)", async () => {
  const ctx = playingMatch();
  const first = await counted(() => act(ctx, "end-turn", {}, Date.now() + 9_000));
  assert.equal(first.result.status, 404);
  const second = await counted(() => act(ctx, "end-turn", {}, Date.now() + 9_000));
  assert.equal(second.sent, 1);
  assert.equal(second.result.status, undefined, "a step landed, so the reply is a 200");
  assert.equal(reply(second.result).carriedOut?.length, 1);
  assert.equal(reply(second.result).next, `Your advisers just took a step for you (see error). ${YOUR_TURN}`);
});

test("2: a refusal cranks the match first, so a round whose clock ran out turns", async () => {
  for (const [action, body] of [["move", { army: "40" }], ["end-turn", {}], ["end_turn", { round: "7" }]] as const) {
    const ctx = playingMatch(400n);
    const { result, sent } = await counted(() => act(ctx, action, body, Date.now() + 9_000));
    assert.equal(sent, 1, `${action}: the crank sent the round's advance`);
    assert.equal(reply(result).round, 2, action);
    assert.match(reply(result).error ?? "", /Nothing was done\./);
  }
});

test("3: a round or move number with its whole number anywhere is read; one with none is ignored", async () => {
  const build = routineOf(playingMatch().snapshot.state);
  for (const round of ["Round 1", "1.0", 1, " 1 ", "1/12", "soon", true, {}, [], "{{round}}", null, ""]) {
    const ctx = playingMatch();
    const { result, sent } = await counted(() => act(ctx, build.action, { ...build.params, round }, Date.now() + 9_000));
    assert.equal(sent, 1, JSON.stringify(round));
    assert.equal(reply(result).error, null);
  }
  for (const round of ["Round 1", "1.0", 1, " 1 ", "1/12"]) {
    const { result, sent } = await counted(() => act(playingMatch(), "end_turn", { round, hold: true }, Date.now() + 9_000));
    assert.equal(sent, 1, JSON.stringify(round));
    assert.equal(reply(result).you.turnEnded, true);
  }
  const ctx = playingMatch();
  const moved = await counted(() => act(ctx, "end_turn", { round: 1, moveNumber: "Move 0", hold: true }, Date.now() + 9_000));
  assert.equal(moved.sent, 1);
  for (const [field, value, error] of [["round", "Round 2", "It is round 1, not round 2."],
    ["moveNumber", "move #3", "The moveNumber is now 0, not 3."]] as const) {
    const stale = await counted(() => act(playingMatch(), "build", { [field]: value }, Date.now() + 9_000));
    assert.equal(stale.sent, 0);
    assert.equal(reply(stale.result).error, `${error} Nothing was done. ${WARNING}`);
  }
});

test("11: end_turn needs the current round: a missing or unreadable one is a strike, never a silent ending", async () => {
  for (const round of [undefined, "soon", true, {}, null, ""]) {
    const ctx = playingMatch();
    const { result, sent } = await counted(() => act(ctx, "end_turn", { round, hold: true }, Date.now() + 9_000));
    assert.equal(sent, 0, JSON.stringify(round));
    assert.equal(reply(result).error, `An end_turn needs the current round: send round 1. Nothing was done. ${WARNING}`);
    assert.equal(reply(result).next, "Call end_turn with round 1, or call follow_counsel.", "next names the same call");
    assert.equal(reply(result).you.turnEnded, false);
  }
  // An unfilled manifest template is the platform's gap, not a stale round: it ends the current round (review-2 N9).
  for (const round of ["{{round}}", " {{ round }} "]) {
    const filled = await counted(() => act(playingMatch(), "end_turn", { round, hold: true }, Date.now() + 9_000));
    assert.equal(filled.sent, 1, round);
    assert.equal(reply(filled.result).you.turnEnded, true);
  }
  const ctx = playingMatch();
  await act(ctx, "end_turn", {}, Date.now() + 9_000);
  const second = await counted(() => act(ctx, "end_turn", {}, Date.now() + 9_000));
  assert.notDeepEqual(reply(second.result).carriedOut?.map(s => s.action), ["end_turn"],
    "the second roundless end_turn takes a routine step, not the turn ending");
});

test("4: once the turn has ended every action holds like wait and sends nothing", async () => {
  const ctx = playingMatch();
  ctx.snapshot.state = rig.state = apply(ctx.snapshot.state, "end_turn", {});
  const cases = [["end_turn", { round: 1 }, null], ["wait", {}, null], ["follow_counsel", {}, null],
    ["build", { tile: "A1", what: "farm" }, "Your turn has already ended this round. Nothing was done."],
    ["pick_realm", { realm: "Ashkar" }, "Realms can only be picked in the lobby. Nothing was done."]] as const;
  for (const [action, body, error] of cases) {
    const started = Date.now();
    const { result, sent } = await counted(() => act(ctx, action, body, started + 300));
    assert.ok(Date.now() - started >= 150, `${action} returned without holding`);
    assert.equal(sent, 0, action);
    assert.equal(reply(result).error, error, action);
    assert.match(reply(result).next, /^(?:Your advisers just took a step for you \(see error\)\. )?Call wait\. Waiting on .+\.$/);
  }
  const abdicated = await counted(() => act(ctx, "abdicate", {}, Date.now() + 9_000));
  assert.equal(abdicated.sent, 1, "abdicate still goes through after the turn ended");
});

test("4: wait holds in the lobby and while generating, with no error", async () => {
  const ctx = lobbyMatch();
  rig.state = ctx.snapshot.state;
  const started = Date.now();
  const { result, sent } = await counted(() => act(ctx, "wait", {}, started + 200));
  assert.ok(Date.now() - started >= 100);
  assert.equal(sent, 0);
  assert.equal(reply(result).error, null);
  assert.equal(reply(result).next, "Call pick_realm.");
  const order = await counted(() => act(ctx, "move", { army: "a1" }, Date.now() + 9_000));
  assert.match(reply(order.result).error ?? "", /Nothing was done\.$/);
  assert.equal(order.sent, 0);
});
