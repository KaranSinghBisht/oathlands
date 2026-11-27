import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { feePayer } from "../app/api/_lib/config.ts";
import { rpc } from "../app/api/_lib/rpc.ts";

const env = fileURLToPath(new URL("../.env", import.meta.url));
if (existsSync(env)) loadEnvFile(env);
if (process.env.RELAY_FEE_PAYER_KEYPAIR) {
  process.env.RELAY_FEE_PAYER_KEYPAIR = resolve(fileURLToPath(new URL("../", import.meta.url)), process.env.RELAY_FEE_PAYER_KEYPAIR);
}

const base = process.env.RELAY_BASE_URL ?? "http://127.0.0.1:8788";
const callsign = "Byte Relay Scout";
const terminal = new Set(["victory", "defeat", "eliminated"]);
const log = value => process.stdout.write(JSON.stringify(value) + "\n");
const deadline = () => Date.now() + 9_000;

async function walletBalance(wallet) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rpc(deadline(), conn => conn.getBalance(wallet));
    } catch {
      if (attempt >= 4) throw new Error("Could not measure the devnet fee-payer balance.");
      await sleep(2_500 * (attempt + 1));
    }
  }
}

function client() {
  const measurements = [];
  let apiKey;
  async function call(method, path, body = undefined) {
    const headers = {};
    if (apiKey) headers.authorization = `Bearer ${apiKey}`;
    if (body) headers["content-type"] = "application/json";
    const started = performance.now();
    const response = await fetch(base + path, {
      method, headers, signal: AbortSignal.timeout(12_000),
      body: body ? JSON.stringify(body) : undefined,
    });
    const raw = await response.text();
    const ms = performance.now() - started;
    const rpcCalls = Number(response.headers.get("x-oathlands-local-rpc") ?? 0);
    const transactions = Number(response.headers.get("x-oathlands-local-transactions") ?? 0);
    const throttled = Number(response.headers.get("x-oathlands-local-rpc-429") ?? 0);
    const step = path.replace(/^\/api\/(act\/)?/, "").split("/")[0];
    measurements.push({ ms, bytes: Buffer.byteLength(raw), step, rpcCalls, transactions, throttled });
    assert.equal(response.status, 200, `${path} returned HTTP ${response.status}`);
    assert.match(response.headers.get("content-type"), /^application\/json/);
    assert.ok(ms < 12_000, `${path} took ${ms} ms`);
    assert.ok(Buffer.byteLength(raw) < 64_000, `${path} exceeded the byte limit`);
    const result = JSON.parse(raw);
    if (path === "/api/seats") apiKey = result.apiKey;
    return result;
  }
  return { call, measurements };
}

function roster(view) {
  assert.ok(view.realms.some(realm => realm.isYou && realm.callsign === callsign));
  assert.equal(view.you.callsign, callsign);
}

function unchanged(before, after) {
  assert.equal(after.moveNumber, before.moveNumber);
  assert.deepEqual(after.you.stock, before.you.stock);
}

async function action(call, before, name, params = {}, { reject = false } = {}) {
  const after = await call("POST", `/api/act/${name}`, { ...params, moveNumber: String(before.moveNumber) });
  roster(after);
  if (reject) {
    assert.equal(typeof after.error, "string");
    unchanged(before, after);
  } else if (!after.error) {
    assert.equal(after.moveNumber, before.moveNumber + (name === "pick_realm" ? 0 : 1), name);
  } else {
    assert.equal(after.moveNumber, before.moveNumber, `${name}: ${after.error}`);
  }
  return after;
}

function order(view, turnOrder) {
  const builds = view.cities.flatMap(city => city.canBuild);
  const build = builds.find(({ what }) => ["farm", "lumber_camp", "academy"].includes(what));
  if (turnOrder === 0 && build) return ["build", { tile: build.tile, what: build.what }];
  const move = view.armies.flatMap(army => army.moves.map(destination => ({ army: army.id, ...destination })))
    .find(option => ["explore", "pillage", "ruin"].includes(option.kind) || option.preview?.result === "win");
  if (move) return ["move", { army: String(move.army), to: move.to, share: "all" }];
  const city = view.cities.find(city => city.canRecruit.length);
  if (city) return ["recruit", { city: String(city.id), unit: city.canRecruit[0].unit, count: "1" }];
  if (builds.length) return ["build", { tile: builds[0].tile, what: builds[0].what }];
  return null;
}

async function playRound(call, initial) {
  let view = initial;
  const offer = view.offers.find(offer => offer.to === view.you.realm);
  if (offer) view = await action(call, view, "answer_treaty", { realm: offer.from, answer: "accept" });
  const research = view.council.research.find(tech => tech.affordable);
  if (research && !view.you.councilUsed) view = await action(call, view, "research", { track: research.track });
  let lastMove;
  for (let i = 0; i < initial.you.ordersLeft && view.you.ordersLeft && view.round === initial.round; i++) {
    const next = order(view, i);
    if (!next) break;
    lastMove = { view, next };
    view = await action(call, view, next[0], { ...next[1], why: "Following the options on the map." });
    if (view.error) break;
  }
  if (lastMove && initial.round === 1 && !view.error && view.round === initial.round) {
    const [name, params] = lastMove.next;
    const repeated = await call("POST", `/api/act/${name}`, {
      ...params, moveNumber: String(lastMove.view.moveNumber),
    });
    assert.match(repeated.error, /stale/);
    unchanged(view, repeated);
  }
  if (view.round !== initial.round || view.phase !== "playing" || terminal.has(view.you.status)) return view;
  return action(call, view, "end_turn");
}

async function playAgent({ call }) {
  const lobby = await call("POST", "/api/seats", { callsign, seats: "4", agents: "1", bots: "true", length: "skirmish" });
  assert.equal(lobby.error, null, lobby.error);
  assert.equal(lobby.phase, "lobby");
  assert.equal(typeof lobby.apiKey, "string");
  roster(lobby);
  let view = await action(call, lobby, "pick_realm", { realm: "Halloway" });
  assert.equal(view.error, null, view.error);
  for (let i = 0; i < 20 && view.phase !== "playing"; i++) {
    view = await call("POST", "/api/act/wait");
    assert.equal(view.moveNumber, 0);
  }
  assert.equal(view.phase, "playing", JSON.stringify({ phase: view.phase, error: view.error }));
  const first = await call("GET", "/api/state");
  const second = await call("GET", "/api/state");
  unchanged(first, second);
  view = await action(call, second, "move", { army: "0", to: "Z99", share: "all" }, { reject: true });

  const rounds = new Set();
  for (let i = 0; i < 90 && view.phase !== "finished"; i++) {
    view = await call("GET", "/api/state");
    roster(view);
    const round = view.round;
    if (view.phase === "playing" && !terminal.has(view.you.status) && !rounds.has(round)) {
      rounds.add(round);
      view = await playRound(call, view);
    }
    if (view.phase !== "finished" && view.round === round) {
      const previous = view.moveNumber;
      view = await call("POST", "/api/act/wait");
      assert.equal(view.moveNumber, previous);
    }
  }
  assert.equal(view.phase, "finished", "Match did not finish");
  assert.ok(terminal.has(view.you.status), "Agent did not reach a final state");
  const final = await call("GET", "/api/state");
  assert.equal(final.you.status, view.you.status);
  roster(final);
  unchanged(view, final);
  const later = await call("GET", "/api/state");
  assert.deepEqual(later, final);
  const rejected = await call("POST", "/api/act/end_turn", { moveNumber: String(later.moveNumber) });
  assert.match(rejected.error, /match is over/i);
  unchanged(later, rejected);
  return { matchId: final.matchId, roundsPlayed: rounds.size, standings: standings(final), status: final.you.status };
}

// An agent that only follows its advisers: each step it makes counsel.plan[0], with the reason as its `why`.
async function playCounsel({ call }) {
  let view = await call("POST", "/api/seats", { callsign, seats: "4", agents: "1", bots: "true", length: "skirmish" });
  assert.equal(view.error, null, view.error);
  const made = {};
  const refusals = [];
  const rounds = new Set();
  for (let i = 0; i < 400 && view.phase !== "finished" && !terminal.has(view.you.status); i++) {
    roster(view);
    if (view.phase === "playing") rounds.add(view.round);
    const next = view.counsel.plan[0];
    if (!next || next.action === "wait") {
      view = await call("POST", "/api/act/wait");
      continue;
    }
    const body = { ...next.params, moveNumber: String(view.moveNumber) };
    if (next.action !== "pick_realm" && next.action !== "end_turn" && next.action !== "trade") body.why = next.because;
    const after = await call("POST", `/api/act/${next.action}`, body);
    made[next.action] = (made[next.action] ?? 0) + 1;
    if (after.error) refusals.push({ round: view.round, action: next.action, params: next.params, error: after.error });
    view = after;
  }
  assert.equal(view.phase, "finished", "Match did not finish");
  assert.deepEqual(refusals, [], "an action from counsel.plan was refused");
  const final = await call("GET", "/api/state");
  return { matchId: final.matchId, roundsPlayed: rounds.size, made, refusals: refusals.length, standings: standings(final), status: final.you.status };
}

async function playDemo({ call }) {
  const started = performance.now();
  const { matchId, error } = await call("POST", "/api/demo");
  assert.ok(matchId, error);
  log({ test: "playDemo", matchId });
  let signed = 0;
  let view;
  for (let i = 0; i < 150; i++) {
    const tick = performance.now();
    view = await call("GET", `/api/world/${matchId}`);
    signed = Math.max(signed, view.events.filter(event => event.signature).length);
    if (view.phase === "finished" && signed > 0) break;
    await sleep(Math.max(0, 2_000 - (performance.now() - tick)));
  }
  assert.equal(view?.phase, "finished");
  assert.ok(signed > 0, "No events carried signatures");
  return {
    matchId, secondsToFinish: Math.round((performance.now() - started) / 100) / 10,
    roundsPlayed: view.round, maxSignedEvents: signed, standings: standings(view),
  };
}

function standings(view) {
  return [...view.realms].sort((a, b) => a.rank - b.rank)
    .map(({ rank, callsign, realm, renown }) => ({ rank, callsign, realm, renown }));
}

function metrics(values) {
  const ms = values.map(v => v.ms).sort((a, b) => a - b);
  const steps = {};
  for (const value of values) {
    const row = steps[value.step] ??= { calls: 0, rpc: 0, maxRpc: 0 };
    row.calls++;
    row.rpc += value.rpcCalls;
    row.maxRpc = Math.max(row.maxRpc, value.rpcCalls);
  }
  return {
    calls: values.length, p50Ms: Math.round(ms[Math.ceil(ms.length * 0.5) - 1]),
    p95Ms: Math.round(ms[Math.ceil(ms.length * 0.95) - 1]), maxMs: Math.round(ms.at(-1)),
    largestBytes: Math.max(...values.map(v => v.bytes)),
    rpcRateLimited: values.reduce((sum, value) => sum + value.throttled, 0),
    transactionsSent: values.reduce((sum, value) => sum + value.transactions, 0), steps,
  };
}

const modes = { "--demo": playDemo, "--counsel": playCounsel };
const test = modes[process.argv[2]] ?? playAgent;
assert.ok(process.argv.length === 2 || process.argv[2] in modes, "Usage: node scripts/play-devnet.mjs [--demo | --counsel]");
const wallet = feePayer().publicKey;
const before = await walletBalance(wallet);
const started = performance.now();
const relay = client();
try {
  const result = await test(relay);
  log({ test: test.name, ...result, ...metrics(relay.measurements) });
} catch (error) {
  if (relay.measurements.length) log({ test: test.name, ...metrics(relay.measurements) });
  throw error;
} finally {
  const wallSeconds = Math.round((performance.now() - started) / 100) / 10;
  const after = await walletBalance(wallet).catch(() => null);
  log({ test: test.name, wallSeconds, solSpent: after === null ? null : (before - after) / 1e9 });
  if (after === null && !process.exitCode) process.exitCode = 1;
}
