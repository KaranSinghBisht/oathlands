// Plays a 12-round match on devnet through a relay (RELAY_BASE_URL, default the local dev relay) with one scripted
// agent and house bots, then rebuilds it from GET /api/replay/<matchId> with the Node build of the engine:
// - every log entry must replay without a refusal;
// - every event the program published (read back from each transaction's logs) must equal the event the replay
//   produced at that step, including the agent's reason;
// - the round start and lobby times the account held while the match was played (read once per round) must equal
//   the replay's at the same point;
// - the replayed final state must be byte-identical to the match account.
// Usage: node scripts/check-chain-replay.mjs [--seats 4..8] [--match <matchId>]   (--match skips the play)
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import * as wasm from "../app/wasm/node/oathlands.js";
import { feePayer } from "../app/api/_lib/config.ts";
import { decodeMatchId } from "../app/api/_lib/keys.ts";
import { decodeEvents, matchAddress, readMatch } from "../app/api/_lib/program.ts";
import { rpc } from "../app/api/_lib/rpc.ts";

const env = fileURLToPath(new URL("../.env", import.meta.url));
if (existsSync(env)) loadEnvFile(env);
if (process.env.RELAY_FEE_PAYER_KEYPAIR) {
  process.env.RELAY_FEE_PAYER_KEYPAIR = resolve(fileURLToPath(new URL("../", import.meta.url)), process.env.RELAY_FEE_PAYER_KEYPAIR);
}

const base = process.env.RELAY_BASE_URL ?? "http://127.0.0.1:8788";
const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const seats = Number(arg("--seats") ?? 4);
const log = value => process.stdout.write(JSON.stringify(value) + "\n");
const deadline = () => Date.now() + 9_000;
const terminal = new Set(["victory", "defeat", "eliminated"]);
const CHRONICLE = 7_120 - 4 - 128 * 12;
const REASONS = [
  "Following the options on the map.",
  "Scouting the far valley before the Reavers do — the owl sees first 🦉",
  "界".repeat(46) + "xx",
  "Grain first; walls when the iron comes.",
];

let apiKey;
let submitted = 0;
const observed = new Map();

async function observe(matchId) {
  const snapshot = await readMatch(matchAddress(decodeMatchId(matchId)), deadline()).catch(() => null);
  if (!snapshot) return;
  const header = snapshot.state;
  observed.set(`${header[184]}:${header[194]}`, { roundStartedAt: header.readBigInt64LE(0), lastJoinAt: header.readBigInt64LE(8) });
}
async function call(method, path, body) {
  const headers = { accept: "application/json" };
  if (apiKey) headers.authorization = `Bearer ${apiKey}`;
  if (body) headers["content-type"] = "application/json";
  const response = await fetch(base + path, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
  submitted += Number(response.headers.get("x-oathlands-local-transactions") ?? 0);
  assert.equal(response.status, 200, `${path} returned HTTP ${response.status}`);
  const result = await response.json();
  if (result.apiKey) apiKey = result.apiKey;
  return result;
}

function nextOrder(view, i) {
  const builds = view.cities.flatMap(city => city.canBuild);
  if (i === 0 && builds.length) return ["build", { tile: builds[0].tile, what: builds[0].what }];
  const move = view.armies.flatMap(army => army.moves.map(to => ({ army: army.id, ...to })))
    .find(option => ["explore", "pillage", "ruin"].includes(option.kind) || option.preview?.result === "win");
  if (move) return ["move", { army: String(move.army), to: move.to, share: "all" }];
  const city = view.cities.find(c => c.canRecruit.length);
  if (city) return ["recruit", { city: String(city.id), unit: city.canRecruit[0].unit, count: "1" }];
  return null;
}

async function act(view, name, params, why) {
  return call("POST", `/api/act/${name}`, { ...params, moveNumber: String(view.moveNumber), ...(why ? { why } : {}) });
}

async function playRound(initial, reasons) {
  let view = initial;
  const research = view.council.research.find(tech => tech.affordable);
  if (research && !view.you.councilUsed) view = await act(view, "research", { track: research.track }, REASONS[reasons++ % 4]);
  for (let i = 0; i < 3 && view.you.ordersLeft && view.round === initial.round && !view.error; i++) {
    const next = nextOrder(view, i);
    if (!next) break;
    view = await act(view, next[0], next[1], REASONS[reasons++ % 4]);
  }
  if (view.round === initial.round && view.phase === "playing" && !terminal.has(view.you.status)) {
    view = await act(view, "end_turn", {});
  }
  return { view, reasons };
}

async function play() {
  const lobby = await call("POST", "/api/seats", { callsign: "Replay Scout", seats: String(seats), agents: "1", bots: "true", length: "skirmish" });
  assert.equal(lobby.error, null, lobby.error);
  log({ step: "created", matchId: lobby.matchId, seats });
  await observe(lobby.matchId);
  let view = await act(lobby, "pick_realm", { realm: "Halloway" });
  for (let i = 0; i < 25 && view.phase !== "playing"; i++) view = await call("POST", "/api/act/wait");
  assert.equal(view.phase, "playing");
  const rounds = new Set();
  let reasons = 0;
  for (let i = 0; i < 150 && view.phase !== "finished"; i++) {
    view = await call("GET", "/api/state");
    if (view.phase === "playing" && !terminal.has(view.you.status) && !rounds.has(view.round)) {
      rounds.add(view.round);
      await observe(view.matchId);
      ({ view, reasons } = await playRound(view, reasons));
    }
    if (view.phase !== "finished") view = await call("POST", "/api/act/wait");
  }
  assert.equal(view.phase, "finished", "the match did not finish");
  await observe(view.matchId);
  log({ step: "finished", matchId: view.matchId, round: view.round, status: view.you.status, reasonsSent: reasons });
  return view.matchId;
}

function chronicleEvent(state, seq) {
  const at = CHRONICLE + ((seq - 1) % 128) * 12;
  const view = Buffer.from(state.buffer, state.byteOffset + at, 12);
  return { seq: view.readUInt32LE(0), round: view[4], seat: view[5], kind: view[6], other: view[7], tile: view.readUInt16LE(8), a: view.readUInt16LE(10) };
}

function replay(entries, seed) {
  let state = new Uint8Array();
  const steps = [];
  const seen = new Map();
  const started = performance.now();
  for (const [index, entry] of entries.entries()) {
    assert.notEqual(entry.time, null, `entry ${index} has no block time`);
    const decoded = JSON.parse(wasm.memoDecode(entry.memo));
    assert.equal(decoded.error, undefined, `entry ${index}: ${decoded.error}`);
    const done = decoded.steps.map((step, i) => {
      let result;
      try {
        result = wasm.replayStep(state, entry.memo, i, BigInt(entry.time), seed);
      } catch (error) {
        assert.fail(`entry ${index} (${entry.signature}) step ${i} was refused: ${error.message}`);
      }
      state = result.state;
      const out = { kind: Object.keys(step)[0], why: step.order?.why ?? null, seq: result.seq, event: result.seq ? chronicleEvent(state, result.seq) : null };
      result.free();
      return out;
    });
    steps.push(done);
    const header = Buffer.from(state.buffer, state.byteOffset, 200);
    seen.set(`${header[184]}:${header[194]}`, { roundStartedAt: header.readBigInt64LE(0), lastJoinAt: header.readBigInt64LE(8) });
  }
  return { state, steps, seen, ms: Math.round(performance.now() - started) };
}

/** One at a time: the public RPC rate-limits getTransaction per call, batched or not. */
async function transactions(signatures) {
  const url = process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com";
  const found = new Map();
  for (const signature of signatures) {
    for (let attempt = 0; !found.has(signature); attempt++) {
      assert.ok(attempt < 15, `transaction ${signature} could not be read`);
      const body = { jsonrpc: "2.0", id: 1, method: "getTransaction", params: [signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0, encoding: "json" }] };
      const reply = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
        .then(response => response.json()).catch(() => null);
      if (reply?.result) found.set(signature, reply.result);
      else await sleep(Math.min(8_000, 1_000 * 2 ** Math.min(attempt, 3)));
    }
    await sleep(300);
  }
  return found;
}

function compareEvents(entries, steps, txs) {
  let compared = 0;
  let reasons = 0;
  for (const [index, entry] of entries.entries()) {
    const tx = txs.get(entry.signature);
    assert.ok(tx, `transaction ${entry.signature} could not be read`);
    assert.equal(tx.meta.err, null);
    assert.equal(tx.blockTime, entry.blockTime, "the log's block time is the transaction's");
    const published = decodeEvents(tx.meta.logMessages ?? []);
    assert.equal(published.length, steps[index].length, `entry ${index}: one event per instruction`);
    for (const [i, step] of steps[index].entries()) {
      const event = published[i];
      if (step.kind === "generate") continue;
      if (!step.seq) {
        assert.equal(event.seq, 0, `entry ${index} step ${i}: lifecycle event`);
        continue;
      }
      const chain = { seq: event.seq, round: event.round, seat: event.seat, kind: event.kind, other: event.other, tile: event.tile, a: event.a };
      assert.deepEqual(step.event, chain, `entry ${index} (${entry.signature}) step ${i}`);
      assert.equal(event.why ?? null, step.why, `entry ${index} step ${i}: reason`);
      if (step.why) reasons++;
      compared++;
    }
  }
  return { compared, reasons };
}

async function fetchLog(matchId) {
  const started = performance.now();
  const response = await fetch(`${base}/api/replay/${matchId}`, { signal: AbortSignal.timeout(20_000) });
  const raw = await response.text();
  assert.equal(response.status, 200, raw);
  return {
    log: JSON.parse(raw), ms: Math.round(performance.now() - started), bytes: Buffer.byteLength(raw),
    rpcCalls: Number(response.headers.get("x-oathlands-local-rpc") ?? 0), cache: response.headers.get("cache-control"),
  };
}

const wallet = feePayer().publicKey;
const before = await rpc(deadline(), conn => conn.getBalance(wallet));
const started = performance.now();
const matchId = arg("--match") ?? await play();
const playSeconds = Math.round((performance.now() - started) / 1000);
await sleep(2_000);
const cold = await fetchLog(matchId);
const warm = await fetchLog(matchId);
const { log: replayLog } = cold;
assert.ok(replayLog.entries.length > 0, "the match has no replay log");
assert.equal(replayLog.unlogged, 0, "every successful transaction carries a log memo");
const seed = replayLog.seed ? Buffer.from(replayLog.seed, "hex") : new Uint8Array();
const { state, steps, seen, ms } = replay(replayLog.entries, seed);
for (const [key, value] of observed) assert.deepEqual(seen.get(key), value, `header times at phase:round ${key}`);
const account = await readMatch(matchAddress(decodeMatchId(matchId)), deadline());
assert.ok(account, "the match account is missing");
assert.equal(Buffer.compare(Buffer.from(state), account.state), 0, "the replayed state differs from the account");
const { createHash } = await import("node:crypto");
assert.equal(createHash("sha256").update(state).digest("hex"), replayLog.stateHash);
const txs = await transactions(replayLog.entries.map(entry => entry.signature));
const events = compareEvents(replayLog.entries, steps, txs);
const after = await rpc(deadline(), conn => conn.getBalance(wallet)).catch(() => null);
log({
  result: "byte-identical", matchId, seats, playSeconds, entries: replayLog.entries.length, failedSkipped: replayLog.failed,
  steps: steps.flat().length, headerTimesCompared: observed.size,
  clockDiffersFromBlockTime: replayLog.entries.filter(entry => entry.time !== entry.blockTime).length, eventsCompared: events.compared, reasonsCompared: events.reasons, txsSubmittedByRelay: submitted,
  replayMs: ms, coldFetch: { ms: cold.ms, bytes: cold.bytes, rpcCalls: cold.rpcCalls, cache: cold.cache },
  warmFetch: { ms: warm.ms, rpcCalls: warm.rpcCalls }, solSpent: after === null ? null : (before - after) / 1e9,
});
