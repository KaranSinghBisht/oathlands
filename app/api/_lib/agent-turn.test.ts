/**
 * Decisions 5 to 9 of the Dec 15 fix round: end_turn spends what is left, service failures are not refusals,
 * `error` means refused or failed, end states say stop, and refusals say what to fix.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import wasm from "../../wasm/node/oathlands.js";
import {
  apply, calls, counted, exhaust, now, planOf, playingMatch, reply, rig, withCreator, YOUR_TURN,
} from "./agent.fixture.ts";

const { act, getState } = await import("./agent.ts");
const { ADVISED, CONFIRMED_UNREAD } = await import("./agent-reply.ts");
const { nextCall, OVER, STEWARD } = await import("./agent-view.ts");
const { report } = await import("./counsel.ts");
const { refusalText } = await import("./refusals.ts");
const { PAYER_UNAVAILABLE } = await import("./solana.ts");
const { clearStrikes, noteStrike, resetStrikes } = await import("./strikes.ts");

const ROUTINE = new Set(["move", "recruit", "build", "found_city", "upgrade_city", "research", "advance_age"]);
const routineOf = (state: Buffer) => planOf(state).find(step => !step.grave && ROUTINE.has(step.action));
const step = (s: { action: string; params: Record<string, string>; because?: string | null }) =>
  ({ action: s.action, params: s.params, because: s.because ?? null, grave: false });

/** Every routine step the advisers would take in order, and the state after them. */
function spendAll(state: Buffer) {
  const steps: ReturnType<typeof step>[] = [];
  for (let next = routineOf(state); next; next = routineOf(state)) {
    steps.push(step(next));
    state = apply(state, next.action, next.params);
  }
  return { steps, state };
}

test("5: end_turn has the advisers spend every routine step left, then ends the turn, in one transaction", async () => {
  const ctx = playingMatch();
  const { steps, state } = spendAll(ctx.snapshot.state);
  assert.ok(steps.length >= 2, "the opening plan has several routine steps");
  const { result, sent } = await counted(() => act(ctx, "end_turn", { round: 1 }, Date.now() + 9_000));
  const body = reply(result);
  assert.equal(sent, 1);
  assert.equal(body.error, null);
  assert.equal(body.you.turnEnded, true);
  assert.equal(body.moveNumber, steps.length + 1);
  assert.deepEqual(body.carriedOut, report(steps));
  assert.deepEqual(rig.state, apply(state, "end_turn", {}));
});

test("5: hold, or too little time for a bundle, ends the turn with nothing spent", async () => {
  for (const [body, budget] of [[{ round: 1, hold: true }, 9_000], [{ round: 1 }, 3_600]] as const) {
    const ctx = playingMatch();
    const { result, sent } = await counted(() => act(ctx, "end_turn", body, Date.now() + budget));
    assert.equal(sent, 1);
    assert.equal(reply(result).moveNumber, 1);
    assert.equal(reply(result).carriedOut, undefined);
    assert.equal(reply(result).you.turnEnded, true);
  }
});

test("5: a bundle with the longest whys still lands whole, with the turn ending last", async t => {
  // The real plan on every state, each reason stretched to the 140-byte limit: whatever the advisers plan, the
  // steps and the turn ending fit with the compact memo.
  const original = wasm.agentView;
  t.mock.method(wasm, "agentView", (...args: Parameters<typeof original>) => {
    const view = JSON.parse(original(...args));
    for (const entry of view.counsel?.plan ?? []) entry.because = `${entry.action} `.repeat(40).slice(0, 140);
    return JSON.stringify(view);
  });
  const ctx = playingMatch();
  const { steps, state } = spendAll(ctx.snapshot.state);
  assert.ok(steps.length >= 2 && steps.every(s => s.because?.length === 140));
  const { result } = await counted(() => act(ctx, "end_turn", { round: 1 }, Date.now() + 9_000));
  assert.equal(reply(result).you.turnEnded, true);
  assert.deepEqual(reply(result).carriedOut, report(steps));
  assert.equal(reply(result).moveNumber, steps.length + 1);
  assert.deepEqual(rig.state, apply(state, "end_turn", {}));
});

test("5: a bundle over the compute budget is sent in halves, with the turn ending last", async () => {
  const ctx = playingMatch();
  const { steps, state } = spendAll(ctx.snapshot.state);
  rig.maxOrders = 2;
  try {
    const { result, sent } = await counted(() => act(ctx, "end_turn", { round: 1 }, Date.now() + 9_000));
    assert.equal(sent, 3, "the whole bundle, refused at preflight, then two halves");
    assert.equal(reply(result).error, null);
    assert.equal(reply(result).you.turnEnded, true);
    assert.deepEqual(reply(result).carriedOut, report(steps));
    assert.deepEqual(rig.state, apply(state, "end_turn", {}));
  } finally {
    rig.maxOrders = Infinity;
  }
});

test("5: when the round turns inside the call that ended the turn, the reply says which round ended", async () => {
  const own = playingMatch(0n, true);
  const { result } = await counted(() => act(own, "end_turn", { round: 1, hold: true }, Date.now() + 9_000));
  assert.equal(reply(result).round, 2, "the crank played the bots and turned the round");
  assert.equal(reply(result).error, null);
  assert.equal(reply(result).next, `Round 1 is over. Round 2 has begun. ${YOUR_TURN}`);
  const ctx = playingMatch(0n, true);
  ctx.snapshot.state = rig.state = withCreator(exhaust(ctx.snapshot.state), ctx.snapshot.state);
  await act(ctx, "move", { army: "40" }, Date.now() + 9_000);
  const advised = await counted(() => act({ ...ctx, snapshot: { state: rig.state, slot: 30 } }, "move", { army: "40" },
    Date.now() + 9_000));
  assert.equal(reply(advised.result).round, 2);
  assert.match(reply(advised.result).error ?? "",
    /Your advisers acted instead: ended your turn for round 1\. Round 2 has begun\.$/);
  assert.equal(reply(advised.result).next, `${ADVISED} ${YOUR_TURN}`);
});

test("6: a fee payer that cannot pay is a service failure: nothing more is sent and the turn stays open", async () => {
  const ctx = playingMatch();
  const order = routineOf(ctx.snapshot.state)!;
  rig.send = "payer";
  try {
    const direct = await counted(() => act(ctx, order.action, order.params, Date.now() + 9_000));
    assert.equal(reply(direct.result).error, PAYER_UNAVAILABLE);
    assert.equal(reply(direct.result).next, "Wait 30 seconds, then call GET /api/state.");
    await act(ctx, "move", { army: "40" }, Date.now() + 9_000);
    const advised = await counted(() => act(ctx, "move", { army: "40" }, Date.now() + 9_000));
    assert.equal(advised.sent, 1, "one adviser attempt, no turn ending after it");
    assert.match(reply(advised.result).error ?? "", /^Refused: You have no army 40.*cannot pay for moves/);
    assert.equal(reply(advised.result).you.turnEnded, false);
  } finally {
    rig.send = "ok";
  }
});

test("6: a submission the node never accepted says to send it again, naming the same call", async () => {
  const ctx = playingMatch();
  const order = routineOf(ctx.snapshot.state)!;
  rig.send = "busy";
  try {
    const { result } = await counted(() => act(ctx, order.action, order.params, Date.now() + 9_000));
    assert.equal(reply(result).error, "Nothing was sent. Send it again.");
    assert.equal(reply(result).next, `Call ${order.action} again.`);
    assert.deepEqual(rig.state, ctx.snapshot.state);
  } finally {
    rig.send = "ok";
  }
});

test("6: an unconfirmed adviser step is never followed by a turn ending or a resend", async () => {
  const ctx = playingMatch();
  await act(ctx, "wait", {}, Date.now() + 9_000);
  rig.failConfirmation = true;
  try {
    const { result, sent } = await counted(() => act(ctx, "wait", {}, Date.now() + 4_500));
    assert.equal(sent, 1);
    assert.equal(reply(result).carriedOut, undefined);
    assert.match(reply(result).error ?? "", /^Refused: It is your turn.*unconfirmed\. Do not resend this action\.$/);
    assert.equal(reply(result).next, "Call GET /api/state.");
  } finally {
    rig.failConfirmation = false;
  }
});

test("6: a lost submission response is only ever resent as the same signed bytes", async () => {
  const ctx = playingMatch();
  rig.send = "lost";
  try {
    const { result } = await counted(() => act(ctx, "end_turn", { round: 1, hold: true }, Date.now() + 6_000));
    const wires = new Set(calls.filter(call => call.method === "sendTransaction").map(call => String(call.params[0])));
    assert.equal(wires.size, 1);
    assert.equal(reply(result).you.turnEnded, true);
    assert.deepEqual(rig.state, apply(ctx.snapshot.state, "end_turn", {}));
  } finally {
    rig.send = "ok";
  }
});

test("7: a success never sets error, and a view older than the action sends the agent to the state", async () => {
  const ctx = playingMatch();
  const order = routineOf(ctx.snapshot.state)!;
  const done = await counted(() => act(ctx, order.action, order.params, Date.now() + 9_000));
  assert.equal(reply(done.result).error, null);
  assert.equal(reply(done.result).next, YOUR_TURN);
  const unread = playingMatch();
  await act(unread, "wait", {}, Date.now() + 9_000);
  rig.failRead = true;
  try {
    const { result } = await counted(() => act(unread, "wait", {}, Date.now() + 4_500));
    assert.equal(reply(result).carriedOut?.length, 1);
    assert.match(reply(result).error ?? "", /acted instead/);
    assert.equal(reply(result).next, `${ADVISED} ${CONFIRMED_UNREAD}`);
    const own = await counted(() => act(playingMatch(), order.action, order.params, Date.now() + 4_500));
    assert.equal(reply(own.result).error, null);
    assert.equal(reply(own.result).next, CONFIRMED_UNREAD);
  } finally {
    rig.failRead = false;
  }
});

function finishedMatch() {
  const ctx = playingMatch();
  for (let round = 1; round <= 12; round++) {
    ctx.snapshot.state = apply(ctx.snapshot.state, "end_turn", {});
    ctx.snapshot.state = Buffer.from(wasm.simAdvance(ctx.snapshot.state, now() + 300n * BigInt(round)));
  }
  rig.state = ctx.snapshot.state;
  return ctx;
}

test("8: once the match is finished every reply says to stop, including GET /api/state", async () => {
  const ctx = finishedMatch();
  assert.equal((await getState(ctx, Date.now() + 2_800)).next, OVER);
  for (const action of ["wait", "build", "follow_counsel"]) {
    const { result, sent } = await counted(() => act(ctx, action, {}, Date.now() + 4_500));
    assert.equal(sent, 0);
    assert.equal(reply(result).error, "This match is over. Nothing was done.");
    assert.equal(reply(result).next, OVER);
  }
});

test("8: a seat handed to a steward reads defeat and is told so without blame", async () => {
  const abdicated = playingMatch();
  abdicated.snapshot.state = rig.state = apply(abdicated.snapshot.state, "abdicate", {});
  const silent = playingMatch();
  for (let round = 1; round <= 2; round++) {
    silent.snapshot.state = Buffer.from(wasm.simAdvance(silent.snapshot.state, now() + 301n * BigInt(round)));
  }
  assert.equal(wasm.signerSeat(silent.snapshot.state, silent.authority.publicKey.toBytes()), -1);
  for (const ctx of [abdicated, silent]) {
    rig.state = ctx.snapshot.state;
    const state = await getState(ctx, Date.now() + 2_800);
    assert.deepEqual([state.you?.status, state.you?.outcome, state.next], ["defeat", "defeat", STEWARD]);
    const { result, sent } = await counted(() => act(ctx, "build", {}, Date.now() + 4_500));
    assert.equal(sent, 0);
    assert.equal(reply(result).error, STEWARD);
  }
  // A steward that goes on to win does not change this: crates/wasm/tests/rows.rs covers the finish natively.
});

test("next names the realms the round still waits on, once the field is in the view", async () => {
  const row = (realm: string, callsign: string, turnEnded?: boolean, isYou = false) =>
    ({ seat: 0, realm, callsign, isYou, ...(turnEnded === undefined ? {} : { turnEnded }) });
  const view = (realms: object[]) => ({ matchId: "m", error: null, next: "", phase: "playing", roundEndsInSeconds: 212,
    you: { status: "alive", turnEnded: true, realm: "Ashkar" }, realms }) as Parameters<typeof nextCall>[0];
  assert.equal(nextCall(view([row("Ashkar", "DuoA", true, true), row("Halloway", "DuoB", false),
    row("Saltreach", "Saltreach", false), row("Dunmarrow", "house-warden-3", true)])),
  "Call wait. Waiting on Halloway (DuoB) and Saltreach; the round ends in 212 s at the latest.");
  assert.equal(nextCall(view([row("Ashkar", "DuoA", undefined, true), row("Halloway", "DuoB")])), "Call wait.",
    "nothing extra while the rows carry no turnEnded");
  assert.equal(nextCall(view([row("Ashkar", "DuoA", true, true), row("Halloway", "DuoB", true)])), "Call wait.");
  const open = (decisions: object[]) => ({ ...view([row("Ashkar", "DuoA", false, true)]),
    you: { status: "alive", turnEnded: false, realm: "Ashkar" }, counsel: { plan: [], decisions } });
  assert.equal(nextCall(open([])), YOUR_TURN);
  assert.equal(nextCall(open([{ action: "declare_war" }, { action: "propose_treaty" }])),
    `${YOUR_TURN} Your advisers raise 2 decisions that are yours to take: see counsel.decisions.`);
  assert.equal(nextCall(open([{ action: "answer_treaty" }])),
    `${YOUR_TURN} Your advisers raise 1 decision that is yours to take: see counsel.decisions.`);
  const many = ["Halloway", "Saltreach", "Dunmarrow", "Vesperine", "Morrowveil"].map((realm, i) => row(realm, `Duo${i}`, false));
  assert.equal(nextCall(view([row("Ashkar", "DuoA", true, true), ...many])),
    "Call wait. Waiting on Halloway (Duo0), Saltreach (Duo1), Dunmarrow (Duo2) and 2 more; the round ends in 212 s at the latest.");
  assert.equal(nextCall({ ...view([row("Ashkar", "DuoA", true, true), row("Halloway", "DuoB", false)]), roundEndsInSeconds: 0 }),
    "Call wait. Waiting on Halloway (DuoB); the round is about to turn.");
  const ctx = playingMatch();
  const { result } = await counted(() => act(ctx, "end_turn", { round: 1, hold: true }, Date.now() + 9_000));
  const rows = (result.payload as unknown as { realms: { realm: string; callsign: string; isYou: boolean }[] }).realms;
  const others = rows.filter(r => !r.isYou).map(r => `${r.realm} (${r.callsign})`);
  assert.match(reply(result).next,
    new RegExp(`^Call wait\\. Waiting on ${others.slice(0, -1).join(", ")} and ${others.at(-1)}; the round ends in \\d+ s at the latest\\.$`
      .replace(/[()]/g, "\\$&")));
});

test("9: refusals say what was wrong in the state's terms and point to the fix", () => {
  const realms = [{ seat: 2, realm: "Saltreach" }];
  const cases: [string, string, RegExp][] = [
    ["found_city", "this realm does not own the target", /stands on land another realm owns.*armies\[\]\.canFoundCity/],
    ["build", "this realm does not own the target", /^That tile is not your land; build only on a tile listed in cities\[\]\.canBuild\.$/],
    ["research", "this realm has used its Council action this round", /councilLeft is 0.*possible again next round\.$/],
    ["recruit", "this realm has no Orders left this round", /ordersLeft is 0/],
    ["trade", "this realm needs a market", /none can be built now: cities\[\]\.cannotBuild and council\.research/],
    ["propose_treaty", "this realm has yet to meet seat 2", /^This realm has yet to meet Saltreach; deal only with realms whose realms\[\]\.met is true\.$/],
    ["build", "requires track 1 level 2", /^Requires crown level 2 \(council\.research/],
    ["answer_treaty", "there is no live treaty offer from that seat", /offer listed in offers\[\]/],
    ["move", "the army cannot reach the destination this Order", /armies\[\]\.moves\.$/],
    ["move", "you have no army 40", /^You have no army 40; armies\[\] lists your army ids\.$/],
  ];
  for (const [action, reason, expected] of cases) assert.match(refusalText(action, reason, { realms }), expected, reason);
  assert.equal(refusalText("move", "this realm does not own the target"), "That army is not yours; use an id from armies[].");
  assert.equal(refusalText("trade", "this realm needs a market", { cities: [{ canBuild: [{ what: "market" }] }] }),
    "Trading needs a market: build one from cities[].canBuild.");
  assert.equal(refusalText("build", "this round's 300 seconds are up; end_turn or wait for the next round"),
    "This round's time ran out before this order arrived.");
});

test("refusals name the move list and the stance that forbids a treaty, from the request and the view", () => {
  const realms = [{ seat: 0, realm: "Ashkar", isYou: true, stance: null }, { seat: 1, realm: "Dunmarrow", callsign: "DuoB", stance: "war" },
    { seat: 2, realm: "Saltreach", stance: "alliance" }, { seat: 3, realm: "Halloway", stance: "peace" }];
  const armies = [{ id: 0, moves: [{ to: "B2" }, { to: "C3" }] }];
  const seen = (params: Record<string, string>) => ({ realms, armies, params });
  assert.equal(refusalText("move", "seat 2 has closed borders", seen({ army: "0", to: "a9" })),
    "A9 is not among army 0's moves (armies[].moves).");
  assert.equal(refusalText("move", "seat 2 has closed borders", seen({ army: "army:0", to: "B2" })),
    "Saltreach has closed borders.", "a listed tile keeps the engine's reason");
  // A reason that is not about the destination stands alone: it is why the move list is empty, not the tile.
  assert.equal(refusalText("move", "this realm has no Orders left this round", seen({ army: "0", to: "A9" })),
    "This realm has no Orders left this round (you.ordersLeft is 0); move, recruit, build, found_city and " +
    "upgrade_city are possible again next round.");
  assert.equal(refusalText("move", "this round's 300 seconds are up; end_turn or wait for the next round",
    seen({ army: "0", to: "A9" })), "This round's time ran out before this order arrived.");
  const invalid = "this treaty is invalid for the current stance or duration";
  assert.equal(refusalText("renounce_alliance", invalid, seen({ realm: "Halloway" })),
    "You have no alliance with Halloway to renounce (treaties[] lists yours).");
  assert.equal(refusalText("propose_treaty", invalid, seen({ realm: "duob", kind: "alliance" })),
    "You are at war with Dunmarrow; a truce must come first.");
  assert.equal(refusalText("propose_treaty", invalid, seen({ realm: "2", kind: "truce", rounds: "3" })),
    "You are allied with Saltreach; renounce_alliance turns an alliance into a 2-round truce.");
  assert.equal(refusalText("propose_treaty", invalid, seen({ realm: "Halloway", kind: "truce", rounds: "3" })),
    "A truce lasts 3, 5 or 8 rounds; send rounds 3, 5 or 8.");
});

test("a move the engine refuses to an unlisted tile leads with the move list, on a real view", async () => {
  const ctx = playingMatch();
  const { result, sent } = await counted(() => act(ctx, "move", { army: "0", to: "A1" }, Date.now() + 9_000));
  assert.equal(sent, 0);
  assert.match(String(reply(result).error), /^A1 is not among army 0's moves \(armies\[\]\.moves\)\. Nothing was done\./);
});

test("strikes count per seat and position, reset on progress, expire and stay bounded", t => {
  resetStrikes();
  assert.equal(noteStrike("m", 0, 1, 0), 1);
  assert.equal(noteStrike("m", 0, 1, 0), 2);
  assert.equal(noteStrike("m", 1, 1, 0), 1, "another seat counts on its own");
  assert.equal(noteStrike("m", 0, 1, 1), 1, "a new move number is a new position");
  clearStrikes("m", 0);
  assert.equal(noteStrike("m", 0, 1, 1), 1);
  const start = Date.now();
  t.mock.method(Date, "now", () => start + 11 * 60_000);
  assert.equal(noteStrike("m", 0, 1, 1), 1, "an entry older than ten minutes is forgotten");
  assert.equal(noteStrike("g", 0, 2, 5, "round 2"), 0, "a late duplicate from the round before is not counted");
  assert.equal(noteStrike("g", 0, 2, 5, "round 2"), 1, "only once: a stuck caller still gets the rule");
  assert.equal(noteStrike("g", 0, 2, 5), 2);
  clearStrikes("g", 0);
  assert.equal(noteStrike("g", 0, 2, 6, "round 2"), 1, "a landed step at a new position does not give the round's grace again");
  assert.equal(noteStrike("g", 0, 2, 6, "move 2:6"), 0, "a stale move number from just before has its own grace");
  for (let i = 0; i < 6_000; i++) noteStrike(`flood${i}`, 0, 1, 0);
  assert.equal(noteStrike("flood5999", 0, 1, 0), 2, "recent entries survive pruning");
  assert.equal(noteStrike("flood0", 0, 1, 0), 1, "the oldest entries were pruned");
  resetStrikes();
});
