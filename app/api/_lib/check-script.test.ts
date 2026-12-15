import assert from "node:assert/strict";
import { test } from "node:test";

/** A relay that follows the strike rule: a refused research is free once, and the repeat lets the advisers act. */
function scriptedRelay(stall: boolean) {
  const calls: string[] = [];
  let why = "";
  let round = 1;
  let moveNumber = 0;
  let free = true;
  const view = () => ({ matchId: "fixture", phase: "playing", round, moveNumber, roundEndsInSeconds: 290,
    you: { turnEnded: false, seat: 0, councilLeft: 1 }, council: { research: [{ track: "coin", affordable: false }] },
    counsel: { plan: [{ action: "move", params: { army: "0", to: "A1" } }] } });
  globalThis.fetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    calls.push(path);
    switch (path) {
      case "/api/seats": return Response.json({ apiKey: "fixture" });
      case "/api/act/pick_realm": return Response.json(view());
      case "/api/act/move":
        why = JSON.parse(String(init?.body)).why;
        moveNumber++;
        return Response.json(view());
      case "/api/world/fixture": return Response.json({ phase: "playing", events: [{ seat: 0, why, signature: "sig" }] });
      case "/api/act/research":
        if (stall || free) {
          free = false;
          return Response.json({ ...view(), error: "not enough lore. Nothing was done." });
        }
        free = true;
        moveNumber++;
        round++;
        return Response.json({ ...view(), error: "Refused: not enough lore.", carriedOut: [{ action: "end_turn" }] });
      default: throw new Error(`Unexpected call ${path}`);
    }
  };
  return calls;
}

test("the localhost check fails when a repeated refusal stalls, with its reason, and checks three rounds on success", async () => {
  process.env.RELAY_BASE_URL = "http://127.0.0.1:8788";
  const script = new URL("../../scripts/check-refusal-fallback.mjs", import.meta.url).href;
  const failed = scriptedRelay(true);
  await assert.rejects(import(script + "?stall"), /round 1.*move 1 -> 1.*not enough lore/);
  assert.equal(failed.filter(path => path === "/api/seats").length, 1);
  assert.deepEqual(failed.slice(-2), ["/api/act/research", "/api/act/research"]);
  const played = scriptedRelay(false);
  await import(script + "?progress");
  assert.equal(played.filter(path => path === "/api/act/research").length, 6, "a free refusal and an adviser step a round");
});

const idleScript = new URL("../../scripts/check-idle-turn.mjs", import.meta.url).href;
const wait = "/api/act/wait";
const follow = "/api/act/follow_counsel";

type IdleFault = "stall" | "no refusal" | "wait" | "no next" | "two steps" | "no alternation";

/** A relay where a lone wait on an open turn alternates a free reply and an adviser step, as the strike rule says. */
function idleRelay(fault?: IdleFault) {
  const calls: string[] = [];
  let round = 0;
  let moveNumber = 0;
  let turnEnded = false;
  let free = true;
  const view = () => ({ matchId: "fixture", phase: round ? "playing" : "lobby", round, moveNumber,
    you: { status: "alive", turnEnded }, next: turnEnded || !round ? "Call wait." : "Call follow_counsel." });
  globalThis.fetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    calls.push(path);
    assert.equal(init?.redirect, "error");
    assert.equal(init?.method, "POST");
    if (path === "/api/seats") {
      const { seats, agents, bots, length } = JSON.parse(String(init.body));
      assert.deepEqual([seats, agents, bots, length], ["4", "1", "true", "skirmish"]);
      return Response.json({ ...view(), apiKey: "fixture", next: "Call pick_realm." });
    }
    if (path === "/api/act/pick_realm") {
      assert.equal(JSON.parse(String(init.body)).realm, "Halloway");
      return Response.json({ ...view(), next: fault === "no next" ? undefined : "Call wait." });
    }
    assert.equal(path, round < 3 ? wait : follow);
    if (!round || turnEnded) {
      round++;
      turnEnded = false;
      free = true;
      return Response.json(view());
    }
    if (path === wait && (free || fault === "no alternation")) {
      free = false;
      return Response.json({ ...view(), error: null });
    }
    free = true;
    if (fault !== "stall") moveNumber++;
    turnEnded = moveNumber === round * 2;
    const action = fault === "wait" ? "wait" : turnEnded ? "end_turn" : "build";
    const error = path === wait && fault !== "no refusal" ? "Refused: nothing to wait for." : null;
    const carriedOut = fault === "two steps" ? [{ action }, { action }] : [{ action }];
    return Response.json({ ...view(), error, carriedOut });
  };
  return calls;
}

test("the idle-turn check rejects a remote relay, missing guidance and invalid wait replies", async () => {
  process.env.RELAY_BASE_URL = "https://relay.test";
  const remote = idleRelay();
  await assert.rejects(import(idleScript + "?remote"), /127\.0\.0\.1/);
  assert.equal(remote.length, 0);
  process.env.RELAY_BASE_URL = "http://127.0.0.1:8788";
  idleRelay("no next");
  await assert.rejects(import(idleScript + "?next"), /pick_realm missing next/);
  for (const fault of ["stall", "wait", "no refusal", "two steps", "no alternation"] as const) {
    const calls = idleRelay(fault);
    await assert.rejects(import(idleScript + "?" + fault), /wait round 1, move 0 ->/);
    assert.deepEqual(calls, ["/api/seats", "/api/act/pick_realm", wait, wait, wait]);
  }
});

test("the idle-turn check uses only wait for two rounds, alternating free replies and steps, then follow_counsel", async t => {
  process.env.RELAY_BASE_URL = "http://127.0.0.1:8788";
  const calls = idleRelay();
  const lines: string[] = [];
  t.mock.method(process.stdout, "write", (line: string) => { lines.push(line); return true; });
  await import(idleScript + "?progress");
  assert.deepEqual(calls, [
    "/api/seats", "/api/act/pick_realm", wait,
    wait, wait, wait, wait, wait,
    wait, wait, wait, wait, wait,
    follow, follow, follow,
  ]);
  const summary = JSON.parse(lines.pop()!);
  assert.equal(summary.roundsChecked, 3);
  assert.equal(summary.round, 4);
  assert.deepEqual(lines.map(line => JSON.parse(line).path), calls);
  assert.ok(lines.every(line => !line.includes("apiKey")));
});

test("the idle-turn check logs a failed gateway call without printing the response body", async t => {
  process.env.RELAY_BASE_URL = "http://127.0.0.1:8788";
  globalThis.fetch = async () => new Response("gateway unavailable", { status: 502 });
  const lines: string[] = [];
  t.mock.method(process.stdout, "write", (line: string) => { lines.push(line); return true; });
  await assert.rejects(import(idleScript + "?gateway"), /seats HTTP 502/);
  assert.equal(lines.length, 1);
  assert.equal(JSON.parse(lines[0]).path, "/api/seats");
  assert.doesNotMatch(lines[0], /gateway unavailable/);
});

test("the idle-turn check fails at 60 seconds even if the round turns", async t => {
  process.env.RELAY_BASE_URL = "http://127.0.0.1:8788";
  const calls = idleRelay();
  t.mock.method(Date, "now", () => calls.length < 6 ? 0 : 60_000);
  await assert.rejects(import(idleScript + "?slow"), /round 1 took 60000ms/);
});
