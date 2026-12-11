import assert from "node:assert/strict";
import { test } from "node:test";

function scriptedRelay(stall: boolean) {
  const calls: string[] = [];
  let why = "";
  let round = 1;
  let moveNumber = 0;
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
        if (stall) return Response.json({ ...view(), error: "not enough lore. Call follow_counsel now." });
        moveNumber++;
        round++;
        return Response.json({ ...view(), error: "Refused: not enough lore.", carriedOut: [{ action: "end_turn" }] });
      default: throw new Error(`Unexpected call ${path}`);
    }
  };
  return calls;
}

test("the localhost check fails on the first stalled refusal with its reason and checks three rounds on success", async () => {
  process.env.RELAY_BASE_URL = "http://127.0.0.1:8788";
  const script = new URL("../../scripts/check-refusal-fallback.mjs", import.meta.url).href;
  const failed = scriptedRelay(true);
  await assert.rejects(import(script + "?stall"), /round 1.*move 1 -> 1.*not enough lore/);
  assert.equal(failed.filter(path => path === "/api/seats").length, 1);
  assert.equal(failed.at(-1), "/api/act/research");
  const played = scriptedRelay(false);
  await import(script + "?progress");
  assert.equal(played.filter(path => path === "/api/act/research").length, 3);
});
