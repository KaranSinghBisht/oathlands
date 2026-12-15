import assert from "node:assert/strict";

const base = process.env.RELAY_BASE_URL ?? "http://127.0.0.1:8788";
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) {
  throw new Error("This check only talks to a relay on 127.0.0.1.");
}

const log = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

function trackOf(view) {
  const short = (view.council?.research ?? []).find((tech) => tech.affordable === false);
  return short?.track;
}

function advanced(before, after) {
  return after.moveNumber > before.moveNumber
    || (!before.you.turnEnded && after.you.turnEnded)
    || after.round > before.round
    || after.phase === "finished";
}

async function call(apiKey, method, path, body) {
  const headers = {};
  if (apiKey) headers.authorization = `Bearer ${apiKey}`;
  if (body) headers["content-type"] = "application/json";
  const started = Date.now();
  const response = await fetch(`${base}${path}`, {
    method, redirect: "error",
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  if (response.status !== 200) {
    let reason = response.statusText;
    try { reason = JSON.parse(text).error ?? reason; } catch { /* Non-JSON gateway response. */ }
    throw new Error(`${path} HTTP ${response.status}: ${reason}`);
  }
  return { view: JSON.parse(text), elapsed: Date.now() - started };
}

async function join() {
  const { view: lobby } = await call(null, "POST", "/api/seats", {
    callsign: "Refusal Check", seats: "4", agents: "1", bots: "true", length: "skirmish", map: "small",
  });
  if (lobby.error) throw new Error(lobby.error);
  const apiKey = lobby.apiKey;
  let { view } = await call(apiKey, "POST", "/api/act/pick_realm", { realm: "Halloway" });
  if (view.error) throw new Error(view.error);
  for (let i = 0; i < 20 && view.phase !== "playing"; i++) {
    ({ view } = await call(apiKey, "POST", "/api/act/wait"));
  }
  if (view.phase !== "playing") throw new Error(`lobby did not start: ${view.phase}`);
  return { apiKey, view, matchId: view.matchId };
}

async function research(apiKey, before, track) {
  return call(apiKey, "POST", "/api/act/research", { track, moveNumber: before.moveNumber, round: before.round });
}

/** The same refused research twice: the first costs nothing, the second lets the advisers take one routine step. */
async function refused(apiKey, before) {
  const track = trackOf(before);
  if (!track && before.you.councilLeft && !before.you.turnEnded && before.council?.research?.length) {
    // Spend an affordable Council action first so the next research really is refused.
    const { view } = await research(apiKey, before, before.council.research[0].track);
    assert.ok(!view.error && advanced(before, view), `research setup failed: ${view.error}`);
    return refused(apiKey, view);
  }
  const first = await research(apiKey, before, track ?? "coin");
  const free = first.view;
  const freeDetail = `round ${before.round}, move ${before.moveNumber} -> ${free.moveNumber}, ${first.elapsed}ms: ` +
    `${free.error ?? "no refusal"}`;
  assert.match(free.error ?? "", /Nothing was done\./, freeDetail);
  assert.equal(free.carriedOut, undefined, freeDetail);
  assert.equal(free.moveNumber, before.moveNumber, `the first refusal cost something: ${freeDetail}`);
  if (free.round !== before.round || free.you.turnEnded) return free;
  const { view, elapsed } = await research(apiKey, free, track ?? "coin");
  const detail = `round ${before.round}, move ${free.moveNumber} -> ${view.moveNumber}, ${elapsed}ms: ${view.error ?? "no refusal"}`;
  assert.match(view.error ?? "", /^Refused:/, detail);
  assert.equal(view.carriedOut?.length, 1, detail);
  assert.notEqual(view.carriedOut[0].action, "wait", detail);
  assert.ok(advanced(free, view), `refused call did not advance the realm: ${detail}`);
  log({ round: before.round, elapsed: first.elapsed + elapsed, move: view.moveNumber, action: view.carriedOut[0].action });
  return view;
}

async function playRound(apiKey, view) {
  const started = Date.now();
  const round = view.round;
  let current = view;
  for (let i = 0; i < 16 && current.round === round && current.phase === "playing"; i++) {
    if (current.you.turnEnded) {
      ({ view: current } = await call(apiKey, "POST", "/api/act/wait"));
    } else {
      current = await refused(apiKey, current);
    }
  }
  const took = Date.now() - started;
  assert.ok(took < Math.min(240_000, view.roundEndsInSeconds * 1_000), `round ${round} took ${took}ms and reached its time limit`);
  if (current.round === round && current.phase === "playing") throw new Error(`round ${round} did not end`);
  log({ round, took });
  return current;
}

async function checkOwnReason(apiKey, before, matchId) {
  const order = before.counsel.plan.find(step => !step.grave &&
    ["move", "recruit", "build", "research", "upgrade_city", "found_city"].includes(step.action));
  assert.ok(order, "no opening order for the live reason check");
  const why = `Scouting report for ${matchId}`;
  const { view } = await call(apiKey, "POST", `/api/act/${order.action}`, {
    ...order.params, why, strict: true, moveNumber: before.moveNumber, round: before.round,
  });
  assert.ok(!view.error && advanced(before, view), `agent order failed: ${view.error}`);
  for (let i = 0; i < 6; i++) {
    const { view: world } = await call(null, "GET", `/api/world/${matchId}`);
    assert.equal(world.phase, "playing");
    const found = world.events.find(event => event.seat === before.you.seat && event.why === why && event.signature);
    if (found) {
      log({ matchId, seq: found.seq, signature: found.signature, why });
      return view;
    }
    await new Promise(resolve => setTimeout(resolve, 2_000));
  }
  throw new Error(`no live event carried the agent's reason: ${why}`);
}

const { apiKey, view, matchId } = await join();
log({ matchId, phase: view.phase, round: view.round });
let current = await checkOwnReason(apiKey, view, matchId);
for (let i = 0; i < 3; i++) {
  assert.equal(current.phase, "playing", `match ended before round check ${i + 1}`);
  current = await playRound(apiKey, current);
}
log({ matchId, round: current.round, phase: current.phase, roundsChecked: 3 });
