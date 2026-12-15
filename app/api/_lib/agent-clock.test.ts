/**
 * Review round 2 (.omc/reports/fix/relay-review-2.md N1, N2, N8 and the two untested branches of finding 2): no turn
 * ending sent on an agent's behalf lands in a later round, near the clock the match is cranked before the advisers
 * act, and the bare turn ending after a plan never sends from an old or unread state.
 */
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { exhaust, now, playingMatch, reply, rig } from "./agent.fixture.ts";
import { base, byAgent, hooked, you } from "./agent.hooks.ts";

const { act } = await import("./agent.ts");
const { matchHeader } = await import("./program.ts");

/** The crank's own advance refused, as when the chain's clock is behind ours: the round does not turn. */
const noAdvance = async (method: string, init: { body?: unknown }) =>
  method === "sendTransaction" && !byAgent(init) ? new Response("gateway unavailable", { status: 503 }) : undefined;

test("N1: follow_counsel after the clock cranks first and acts on the round that is open, never the old one's ending", async () => {
  const ctx = playingMatch(301n);
  const result = await act(ctx, "follow_counsel", {}, Date.now() + 9_000);
  assert.equal(matchHeader(rig.state).round, 2, "the crank turned the round before the advisers acted");
  assert.equal(reply(result).round, 2);
  const step = reply(result).carriedOut?.[0];
  assert.ok(step && step.action !== "end_turn", "a round-2 step, decided on the round-2 state");
  assert.equal(you().turnEnded, false);
});

test("N1: when the crank cannot turn the round, follow_counsel and a second strike send no turn ending", async () => {
  for (const calls of [["follow_counsel"], ["move", "move"]]) {
    const ctx = playingMatch(301n);
    ctx.snapshot.state = rig.state = exhaust(ctx.snapshot.state);
    let agentSends = 0;
    const result = await hooked(async (method, init) => {
      if (method === "sendTransaction" && byAgent(init)) agentSends++;
      return noAdvance(method, init);
    }, async () => {
      let last;
      for (const action of calls) last = await act(ctx, action, { army: "40" }, Date.now() + 9_000);
      return last!;
    });
    assert.equal(agentSends, 0, calls.join("+"));
    assert.equal(matchHeader(rig.state).round, 1);
    assert.equal(you().turnEnded, false);
    if (calls[0] === "follow_counsel") assert.match(String(reply(result).error), /^This round's time is up, so your advisers did not end your turn/);
  }
});

test("N2: a turn ending whose send is held back past the round's send-by time is not sent at all", async () => {
  const ctx = playingMatch(294n);
  const started = now() - 294n;
  let agentSends = 0;
  const result = await hooked(async (method, init) => {
    if (method !== "sendTransaction" || !byAgent(init)) return undefined;
    if (++agentSends === 1) return new Response("Too many requests", { status: 429, headers: { "retry-after": "5" } });
    while (now() - started < 300n) await sleep(50);
    return undefined;
  }, () => act(ctx, "end_turn", { round: "1" }, Date.now() + 9_000));
  assert.equal(agentSends, 1, "no attempt after the send-by time");
  assert.equal(you().turnEnded, false);
  assert.equal(reply(result).carriedOut, undefined);
});

/** A split end_turn whose head lands; then `after` decides what the node does with the reads that follow. */
async function headThen(after: (method: string) => Promise<Response | undefined> | undefined) {
  const ctx = playingMatch();
  rig.maxOrders = 2;
  let agentSends = 0;
  let landed = false;
  const result = await hooked(async (method, init) => {
    if (landed) {
      const special = await after(method);
      if (special) return special;
    }
    if (method !== "sendTransaction") return undefined;
    if (byAgent(init)) agentSends++;
    const before = rig.state;
    const response = await base("http://rpc.test", init as RequestInit);
    if (!rig.state.equals(before)) landed = true;
    return response;
  }, () => act(ctx, "end_turn", { round: "1" }, Date.now() + 9_000));
  return { result, agentSends };
}

test("finding 2 / N8: after a failed resume read, the bare turn ending is not sent from the call's old snapshot", async () => {
  const { result, agentSends } = await headThen(async method => {
    if (method === "getAccountInfo") throw new Error("read failed");
    return undefined;
  });
  assert.equal(agentSends, 2, "the refused whole bundle and its head; no turn ending after the failed read");
  assert.equal(reply(result).next, "Call GET /api/state.");
  assert.match(String(reply(result).error), /could not be read, so the turn ending was not sent\.$/);
  assert.doesNotMatch(String(reply(result).error), /unconfirmed/);
  assert.equal(you().turnEnded, false);
});

test("finding 2: a lagging node behind the plan's newest slot is not trusted for the bare turn ending", async () => {
  // Once the head lands, the node falls back to the slot the call started at: older than what the plan saw.
  const { result, agentSends } = await headThen(async () => {
    rig.lagTo = 30;
    return undefined;
  });
  assert.equal(agentSends, 2, "no turn ending built from the lagging node's old state");
  assert.equal(reply(result).next, "Call GET /api/state.");
  assert.equal(you().turnEnded, false);
});
