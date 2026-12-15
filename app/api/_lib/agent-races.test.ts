/**
 * The relay review's reproductions (.omc/reports/fix/relay-review.md, races A, B, D, E, F, G), as regression tests:
 * an end_turn bound to its round across the clock, the bare turn ending after a failed read, the clock refusal's
 * wording, and what a reply says after an unsent or refused step. Each hooks the rig's RPC to force one interleaving.
 */
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { apply, counted, now, planOf, playingMatch, reply, rig } from "./agent.fixture.ts";
import { advanceRound, base, byAgent, hooked, ordersIn, refusal, ROUND_OVER, you } from "./agent.hooks.ts";

const { act } = await import("./agent.ts");
const { matchHeader } = await import("./program.ts");

const ROUTINE = new Set(["move", "recruit", "build", "found_city", "upgrade_city", "research", "advance_age"]);
/** The advisers' first routine step in a state, whatever their plan is today. */
const routineOf = (state: Buffer) => planOf(state).find(step => !step.grave && ROUTINE.has(step.action))!;

test("review A: an end_turn bundle refused at the clock sends nothing more, so nothing lands in the next round", async () => {
  // Called 7 s before the clock (outside the 5 s margin, with room for a loaded machine); the chain refuses the
  // bundle as our clock nears the end, and another caller's advance would confirm before any later send.
  const ctx = playingMatch(293n);
  const started = now() - 293n;
  let agentSends = 0;
  let advanced = false;
  const result = await hooked(async (method, init) => {
    if (method !== "sendTransaction") return undefined;
    const agent = byAgent(init);
    if (agent) agentSends++;
    if (agentSends === 1 && agent) {
      while (now() - started < 299n) await sleep(100);
      return refusal(1, ROUND_OVER);
    }
    if (!advanced) {
      advanced = true;
      advanceRound(5n);
    }
    return undefined;
  }, () => act(ctx, "end_turn", { round: "1" }, Date.now() + 9_000));
  assert.equal(agentSends, 1, "nothing of the agent's was sent after the clock refusal, the turn ending included");
  assert.equal(you().turnEnded, false, "no turn ending landed, in either round");
  assert.equal(reply(result).carriedOut, undefined, "nothing landed in round 1 either");
  assert.match(String(reply(result).error), /^Round 1(?:'s time ran out| is about to end), so your turn ending was not sent/);
});

test("review A, chain clock ahead: once the chain says the round's time is up, not even the turn ending is sent", async () => {
  // Our clock says 290 s; the chain's is 15 s ahead, refuses the bundle and confirms another caller's advance.
  const ctx = playingMatch(290n);
  let sends = 0;
  const result = await hooked(async method => {
    if (method !== "sendTransaction") return undefined;
    sends++;
    if (sends === 1) return refusal(1, ROUND_OVER);
    if (sends === 2) advanceRound(15n);
    return undefined;
  }, () => act(ctx, "end_turn", { round: "1" }, Date.now() + 9_000));
  assert.equal(sends <= 2, true, "at most the bundle and another caller's advance");
  assert.equal(you().turnEnded, false, "no turn ending landed, in either round");
  assert.equal(reply(result).carriedOut, undefined);
  // Our clock has not reached 300 s, so the reply's crank does not turn the round yet; either wording is true.
  assert.match(String(reply(result).error), /^Round 1(?:'s time ran out| is about to end), so your turn ending was not sent/);
});

test("an end_turn within five seconds of the round clock sends nothing and says why", async () => {
  const ctx = playingMatch(297n);
  const { result, sent } = await counted(() => act(ctx, "end_turn", { round: "1", hold: true }, Date.now() + 9_000));
  assert.equal(sent, 0);
  assert.match(String(reply(result).error), /^Round 1 is about to end, so your turn ending was not sent: the round ends without it\.$/);
  assert.equal(reply(result).next, "Call GET /api/state.");
});

test("review B: when the plan saw the round turn and the next read fails, no bare turn ending is sent", async () => {
  // The chain's clock runs ahead of ours: it refuses the bundle and turns the round at 290 s by our clock.
  const ctx = playingMatch(290n);
  let sends = 0;
  let reads = 0;
  const result = await hooked(async method => {
    if (method === "getAccountInfo" && sends >= 1 && ++reads >= 2) throw new Error("read failed");
    if (method !== "sendTransaction") return undefined;
    sends++;
    if (sends === 1) {
      advanceRound(15n);
      return refusal(1, ROUND_OVER);
    }
    return undefined;
  }, () => act(ctx, "end_turn", { round: "1" }, Date.now() + 9_000));
  assert.equal(matchHeader(rig.state).round, 2);
  assert.equal(you().turnEnded, false, "the bare end_turn did not land in round 2");
  assert.equal(sends, 1);
  assert.equal(reply(result).next, "Call GET /api/state.");
});

test("review D: an order after the round's clock is refused without naming a call under the next round's view", async () => {
  // Any routine step from the advisers' real plan: after the clock the rules refuse every one of them.
  const order = routineOf(playingMatch().snapshot.state);
  const result = await act(playingMatch(301n), order.action, order.params, Date.now() + 9_000);
  assert.equal(reply(result).round, 2);
  assert.match(String(reply(result).error), /^This round's time ran out before this order arrived\. Nothing was done\./);
  assert.doesNotMatch(String(reply(result).error), /end_turn|wait/);
  // Review-2 N6: the strike was at round 1's position and the view is round 2, so no warning about a second call.
  assert.doesNotMatch(String(reply(result).error), /If your next call/);
});

test("review E and review-2 N4: an adviser step that was not sent says so and asks for follow_counsel", async () => {
  const ctx = playingMatch();
  await act(ctx, "move", { army: "40" }, Date.now() + 9_000);
  rig.send = "busy";
  const result = await hooked(async () => undefined, () => act(ctx, "move", { army: "40" }, Date.now() + 9_000));
  assert.equal(reply(result).error, "Refused: You have no army 40; armies[] lists your army ids. " +
    "Your advisers' step could not be sent. Nothing was done.");
  assert.equal(reply(result).next, "Call follow_counsel.");
});

test("review F: a split bundle whose tail is never sent says what landed and that the turn ending was not sent", async () => {
  const ctx = playingMatch();
  rig.maxOrders = 2;
  let landedOnce = false;
  const result = await hooked(async (method, init) => {
    if (method !== "sendTransaction") return undefined;
    if (landedOnce) return new Response("Too many requests", { status: 429 });
    const before = rig.state;
    const response = await base("http://rpc.test", init as RequestInit);
    if (!rig.state.equals(before)) landedOnce = true;
    return response;
  }, () => act(ctx, "end_turn", { round: "1" }, Date.now() + 9_000));
  const body = reply(result);
  assert.ok(body.carriedOut?.length, "the head's steps are reported");
  assert.match(String(body.error), /^Your advisers .+, but the turn ending was not sent\. Send end_turn again\.$/);
  assert.equal(body.next, "Call end_turn again.");
  assert.equal(you().turnEnded, false);
});

test("review G: a refused turn ending after landed steps, with reads failing, does not show the old view as fresh", async () => {
  const ctx = playingMatch();
  rig.maxOrders = 2;
  let landedOnce = false;
  let reads = 0;
  const result = await hooked(async (method, init) => {
    if (method === "getAccountInfo" && landedOnce && ++reads >= 2) throw new Error("read failed");
    if (method !== "sendTransaction") return undefined;
    if (landedOnce) return refusal(ordersIn(JSON.parse(String(init.body)).params[0]), "this realm has ended its turn");
    const before = rig.state;
    const response = await base("http://rpc.test", init as RequestInit);
    if (!rig.state.equals(before)) landedOnce = true;
    return response;
  }, () => act(ctx, "end_turn", { round: "1" }, Date.now() + 9_000));
  const body = reply(result);
  assert.ok(body.carriedOut?.length, "the landed steps are reported");
  assert.equal(body.next, "Call GET /api/state.");
  assert.doesNotMatch(body.next, /your turn/);
  // Review-2 N5: no read after the steps showed the turn open, so the reply does not claim it is.
  assert.doesNotMatch(String(body.error), /still open/);
});

test("review 8: a failed turn ending after landed steps keeps the view and the steps while the fee payer fails", async () => {
  const ctx = playingMatch(0n, true);
  rig.maxOrders = 2;
  let landedOnce = false;
  const outcome = await hooked(async (method, init) => {
    if (method !== "sendTransaction") return undefined;
    if (landedOnce) rig.send = "payer";
    const before = rig.state;
    const response = await base("http://rpc.test", init as RequestInit);
    if (!rig.state.equals(before)) landedOnce = true;
    return response;
  }, () => act(ctx, "end_turn", { round: "1" }, Date.now() + 9_000));
  assert.equal(outcome.status, undefined, "an HTTP 200 with the view, not a bare 503");
  assert.ok(reply(outcome).carriedOut?.length, "the landed steps are still reported");
  assert.match(String(reply(outcome).error), /^Your advisers .+, but the turn ending was not sent\. The game server cannot pay/);
});

test("chaos R1: a follow_counsel that loses a race to another call says what changed, and next agrees", async () => {
  const ctx = playingMatch();
  const first = routineOf(ctx.snapshot.state);
  let sends = 0;
  const result = await hooked(async method => {
    if (method !== "sendTransaction") return undefined;
    if (++sends > 1) return undefined;
    // Another call of this seat lands first, so this one's move guard is stale.
    rig.state = apply(rig.state, first.action, first.params);
    return refusal(1, "The expected move counter is stale", "StaleMove", 6063);
  }, () => act(ctx, "follow_counsel", {}, Date.now() + 9_000));
  assert.equal(reply(result).error, "The moveNumber is now 1. Nothing was done.");
  assert.doesNotMatch(String(reply(result).error), /GET \/api\/state/);
  assert.match(reply(result).next, /^It is your turn: call follow_counsel/);
});

test("chaos R2: a call held after the turn ended that returns in a new round says the round began", async () => {
  const ctx = playingMatch();
  ctx.snapshot.state = rig.state = apply(ctx.snapshot.state, "end_turn", {});
  let turned = false;
  const result = await hooked(async method => {
    if (method === "getAccountInfo" && !turned) {
      turned = true;
      advanceRound(301n);
    }
    return undefined;
  }, () => act(ctx, "build", { tile: "A1", what: "farm" }, Date.now() + 9_000));
  assert.equal(reply(result).round, 2);
  assert.equal(reply(result).error, "Round 2 has begun; your build was not sent. Nothing was done.");
  assert.equal(reply(result).you.turnEnded, false);
});

