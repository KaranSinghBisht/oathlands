import assert from "node:assert/strict";

const base = process.env.RELAY_BASE_URL ?? "http://127.0.0.1:8788";
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) {
  throw new Error("This check only talks to a relay on 127.0.0.1.");
}

const log = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

async function call(apiKey, path, body) {
  const headers = {};
  if (apiKey) headers.authorization = `Bearer ${apiKey}`;
  if (body) headers["content-type"] = "application/json";
  const started = Date.now();
  let response, view;
  try {
    response = await fetch(`${base}${path}`, {
      method: "POST", redirect: "error", headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    view = await response.json();
  } catch (error) {
    const reason = response ? `HTTP ${response.status} returned invalid JSON` : error.message;
    log({ path, elapsed: Date.now() - started, error: reason });
    throw new Error(`${path} ${reason}`);
  }
  log({ path, elapsed: Date.now() - started, matchId: view.matchId, phase: view.phase, round: view.round,
    move: view.moveNumber, turnEnded: view.you?.turnEnded, action: view.carriedOut?.[0]?.action,
    error: view.error, next: view.next });
  if (response.status !== 200) throw new Error(`${path} HTTP ${response.status}: ${view.error ?? response.statusText}`);
  assert.ok(typeof view.next === "string" && view.next.trim(), `${path} missing next`);
  return view;
}

async function join() {
  const lobby = await call(null, "/api/seats", {
    callsign: "Idle Turn Check", seats: "4", agents: "1", bots: "true", length: "skirmish", map: "small",
  });
  if (lobby.error) throw new Error(lobby.error);
  const { apiKey } = lobby;
  assert.ok(apiKey, "no seat key");
  let view = await call(apiKey, "/api/act/pick_realm", { realm: "Halloway" });
  for (let i = 0; i < 20 && !view.error && view.phase !== "playing"; i++) {
    view = await call(apiKey, "/api/act/wait");
  }
  // A lobby wait that arrives just as the first turn opens is a free reply with no error.
  if (view.error) throw new Error(view.error);
  assert.equal(view.phase, "playing", `lobby did not start: ${view.phase}`);
  return { apiKey, view };
}

/**
 * On an open turn a lone `wait` alternates: a free reply (no error, nothing done), then the advisers' one step.
 * `follow_counsel` takes a step on every call. `freeBefore`: whether the last call at this position was free
 * (null when unknown, as for the first call after the lobby, whose last wait may already have been a free one).
 */
function checkStep(action, before, after, freeBefore) {
  const detail = `${action} round ${before.round}, move ${before.moveNumber} -> ${after.moveNumber}: ${after.error ?? "no error"}`;
  const acted = after.carriedOut !== undefined;
  if (action === "wait" && freeBefore === true) assert.ok(acted, `a second wait in a row did not act: ${detail}`);
  if (action === "wait" && freeBefore === false) assert.ok(!acted, `the advisers acted on a first wait: ${detail}`);
  if (action !== "wait") assert.ok(acted, `follow_counsel took no step: ${detail}`);
  if (!acted) {
    assert.equal(after.error, null, detail);
    assert.equal(after.moveNumber, before.moveNumber, `the free wait cost something: ${detail}`);
    return true;
  }
  if (action === "wait") assert.match(after.error ?? "", /^Refused:/, detail);
  else assert.ok(!after.error, detail);
  assert.equal(after.carriedOut?.length, 1, detail);
  const step = after.carriedOut[0]?.action;
  assert.ok(typeof step === "string" && step.length && step !== "wait", detail);
  assert.ok(after.moveNumber > before.moveNumber || after.you.turnEnded || after.round > before.round,
    `realm did not advance: ${detail}`);
  return false;
}

async function playRound(apiKey, view, round) {
  assert.equal(view.phase, "playing");
  assert.equal(view.round, round);
  assert.equal(view.you.turnEnded, false, `missed the open turn in round ${round}`);
  const action = round < 3 ? "wait" : "follow_counsel";
  const started = Date.now();
  let current = view;
  let took = 0;
  let freeBefore = round === 1 ? null : false;
  while (current.round === round && current.phase === "playing") {
    const before = current;
    current = await call(apiKey, `/api/act/${action}`);
    if (!before.you.turnEnded) freeBefore = checkStep(action, before, current, freeBefore);
    else if (current.error) throw new Error(current.error);
    took = Date.now() - started;
    assert.ok(took < 60_000, `round ${round} took ${took}ms`);
  }
  assert.equal(current.round, round + 1, `round ${round} did not advance`);
  return { view: current, took };
}

const { apiKey, view } = await join();
let current = view;
const roundMs = [];
for (let round = 1; round <= 3; round++) {
  const result = await playRound(apiKey, current, round);
  roundMs.push(result.took);
  current = result.view;
}
log({ matchId: current.matchId, phase: current.phase, round: current.round, roundsChecked: roundMs.length, roundMs });
