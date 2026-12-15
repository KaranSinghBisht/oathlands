// Submission outcomes, the crank's own deadline and the fee payer (relay-infra fix round, points 1, 5 and 7).
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { Keypair } from "@solana/web3.js";
import * as wasm from "../../wasm/node/oathlands.js";
import {
  chain, failed, httpStatus, land, methods, now, payer, readyLobby, rpcError, startOnly, type Call,
} from "./chain.fixture.ts";

const { crank, crankDue } = await import("./crank.ts");
const { ix, matchAddress, readMatch } = await import("./program.ts");
const { rpc } = await import("./rpc.ts");
const { worldView } = await import("./views.ts");
const { NotSubmitted, PayerFailure, send, submitFailure, Unconfirmed } = await import("./solana.ts");

const advance = (match: ReturnType<typeof matchAddress>) => [ix.advance(match)];

test("5: a blockhash that arrives after its caller gave up is kept for the next send", async () => {
  const { match } = readyLobby(undefined, 1_000);
  const error = await failed(send(advance(match), 200_000, Date.now() + 1_300));
  assert.ok(error instanceof NotSubmitted, String(error));
  assert.equal(submitFailure(error), "not-submitted", "no blockhash, so nothing was sent");
  await sleep(900);
  Object.assign(chain, { calls: [], latency: 0 });
  await send(advance(match), 200_000, Date.now() + 3_000);
  assert.equal(methods("getLatestBlockhash").length, 0, "the late blockhash was cached");
});

test("1: a rate-limited submission is resent with the same bytes and confirms", async () => {
  let limited = 2;
  const { match } = readyLobby(call => call.method === "sendTransaction" && limited-- > 0 ? httpStatus(429) : undefined);
  assert.ok((await send(advance(match), 200_000, Date.now() + 6_000)).slot > 10);
  assert.equal(chain.wires.length, 1, "two 429s, then one accepted send");
  assert.equal(methods("sendTransaction").length, 3);
  assert.equal(new Set(methods("sendTransaction").map(call => String(call.params[0]))).size, 1, "the same signed bytes");
  await sleep(1_050); // the shared 429 cooldown
});

test("1: when every attempt is refused before a node takes it, the outcome is not submitted", async () => {
  const { match } = readyLobby(call => call.method === "sendTransaction" ? httpStatus(429) : undefined);
  const started = Date.now();
  const error = await failed(send(advance(match), 200_000, Date.now() + 3_000));
  assert.ok(error instanceof NotSubmitted, String(error));
  assert.ok(Date.now() - started < 3_000);
  assert.ok(methods("sendTransaction").length >= 2, "retried inside the deadline");
  assert.equal(methods("getSignatureStatuses").length, 0, "nothing to confirm");
  await sleep(1_050);
});

test("1: a send that may have reached a node confirms if it landed and is unknown if not", async () => {
  let lost = readyLobby(call => call.method === "sendTransaction" ? (land(String(call.params[0])), httpStatus(503)) : undefined);
  assert.ok((await send(advance(lost.match), 200_000, Date.now() + 4_000)).slot > 10, "a lost reply to a landed send");
  lost = readyLobby(call => call.method === "sendTransaction" ? httpStatus(503) : undefined);
  const error = await failed(send(advance(lost.match), 200_000, Date.now() + 3_000));
  assert.ok(error instanceof Unconfirmed, String(error));
  assert.equal(submitFailure(error), "unknown");
  let first = true;
  lost = readyLobby(call => {
    if (call.method !== "sendTransaction") return undefined;
    if (!first) return rpcError(call, "Transaction simulation failed: This transaction has already been processed");
    first = false;
    land(String(call.params[0]));
    return httpStatus(504);
  });
  assert.ok((await send(advance(lost.match), 200_000, Date.now() + 4_000)).slot > 10, "an already processed copy is accepted");
});

test("5: a caller stops waiting without cancelling the crank, and the next caller sees its work", async () => {
  const { match, snapshot } = readyLobby(startOnly, 400);
  assert.equal(crankDue(snapshot), true);
  const started = Date.now();
  const first = await crank(match, snapshot, Date.now() + 500);
  assert.ok(Date.now() - started < 700, "the caller's own wait bounds the reply");
  assert.equal(first, snapshot);
  const later = await crank(match, snapshot, Date.now() + 6_000);
  assert.notEqual(wasm.phase(later.state), 0, "the start went on after the first caller left");
});

test("5/codex-33: of two cranks in one tick, the ready lobby starts beside an unready one", async () => {
  const { match, snapshot } = readyLobby(startOnly);
  let unready = wasm.simNew(JSON.stringify({ seats: 2, agents: 2, length: "skirmish" }), payer.publicKey.toBytes(), now());
  unready = wasm.simJoin(unready, Keypair.generate().publicKey.toBytes(), "Scout", now());
  const early = { state: Buffer.from(unready), slot: snapshot.slot - 1 };
  assert.equal(crankDue(early), false);
  const [a, b] = await Promise.all([crank(match, early, Date.now() + 5_000), crank(match, snapshot, Date.now() + 5_000)]);
  assert.equal(a, early, "nothing was due for the unready lobby");
  assert.notEqual(wasm.phase(b.state), 0);
});

test("codex-10: a world view served from the cache during an outage says how old it is", async () => {
  let lobby = wasm.simNew(JSON.stringify({ seats: 2, agents: 2, length: "skirmish" }), payer.publicKey.toBytes(), now());
  lobby = wasm.simJoin(lobby, Keypair.generate().publicKey.toBytes(), "Scout", now());
  const match = matchAddress(Buffer.alloc(16, 90));
  chain.states.set(match.address.toBase58(), Buffer.from(lobby));
  Object.assign(chain, { latency: 0, calls: [], wires: [], fault: undefined });
  const write = process.stderr.write;
  process.stderr.write = (() => true) as typeof process.stderr.write;
  try {
    const live = await worldView(match, Date.now() + 5_000);
    assert.ok(typeof live.snapshotAgeMs === "number" && live.snapshotAgeMs < 750, String(live.snapshotAgeMs));
    await sleep(800);
    chain.fault = call => call.method === "getAccountInfo" ? httpStatus(503) : undefined;
    const stale = await worldView(match, Date.now() + 5_000);
    assert.ok(typeof stale.snapshotAgeMs === "number" && stale.snapshotAgeMs >= 800, String(stale.snapshotAgeMs));
  } finally {
    process.stderr.write = write;
    chain.fault = undefined;
  }
});

test("7: an empty fee payer is one operator alert and a 503 that says to wait", async () => {
  const fee = (call: Call) => call.method === "sendTransaction" ? rpcError(call, "Transaction simulation failed: insufficient funds for fee") : undefined;
  const { match } = readyLobby(fee);
  const lines: string[] = [];
  const write = process.stderr.write;
  process.stderr.write = ((line: string) => lines.push(line) > 0) as unknown as typeof process.stderr.write;
  try {
    for (let i = 0; i < 2; i++) {
      const error = await failed(send(advance(match), 200_000, Date.now() + 2_000));
      assert.ok(error instanceof PayerFailure, String(error));
      assert.equal(submitFailure(error), "payer");
      assert.equal(error.status, 503);
      assert.match(error.message, /cannot pay for moves right now\. Wait 30 seconds and call GET \/api\/state\./);
      assert.deepEqual(error.recovery, { next: "Call GET /api/state.", retryAfter: 30 });
    }
  } finally {
    process.stderr.write = write;
  }
  const alerts = lines.map(line => JSON.parse(line)).filter(line => line.alert === "operator");
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].operation, "fee-payer-unfunded");
});

// Last: the crank stays paused for 30 s after this.
test("7: the crank stops and says so while the fee payer cannot pay; spectators still get the board", async () => {
  const { match, snapshot } = readyLobby(call => call.method === "sendTransaction"
    ? rpcError(call, "Transaction simulation failed: Attempt to debit an account but found no record of a prior credit.") : undefined);
  await assert.rejects(crank(match, snapshot, Date.now() + 2_000), PayerFailure);
  chain.calls = [];
  await assert.rejects(crank(match, snapshot, Date.now() + 2_000), PayerFailure);
  assert.equal(chain.calls.length, 0, "no RPC while paused");
  const write = process.stderr.write;
  process.stderr.write = (() => true) as typeof process.stderr.write;
  try {
    const world = await worldView(match, Date.now() + 5_000);
    assert.equal(world.phase, "lobby");
  } finally {
    process.stderr.write = write;
  }
});

test("review-3: confirmation reads the transaction only when the status cannot answer", async () => {
  let first = true;
  const { match } = readyLobby(call => {
    if (call.method !== "getSignatureStatuses" || !first) return undefined;
    first = false;
    return Response.json({ jsonrpc: "2.0", id: call.id, result: { context: { slot: chain.slot },
      value: [{ slot: chain.slot, confirmations: 0, err: null, confirmationStatus: "processed" }] } });
  });
  assert.ok((await send(advance(match), 200_000, Date.now() + 6_000)).slot > 10);
  assert.equal(methods("getTransaction").length, 0, "a processed status needs no transaction read");
});

// Last: it leaves cooldowns behind.
test("review-3 M1: a 429 for one method cools only that method; a plain 429 still cools every call", async () => {
  const perMethod = { jsonrpc: "2.0", id: null, error: { code: 429, message: "Too many requests for a specific RPC call" } };
  const { match } = readyLobby(call => call.method === "getTransaction"
    ? Response.json(perMethod, { status: 429, headers: { "retry-after": "10" } }) : undefined);
  await failed(rpc(Date.now() + 1_500, conn => conn.getTransaction("1".repeat(64), { maxSupportedTransactionVersion: 0 })));
  let started = Date.now();
  await readMatch(match, Date.now() + 3_000);
  assert.ok(Date.now() - started < 300, `another method waited ${Date.now() - started} ms`);
  chain.fault = call => call.method === "getSignatureStatuses"
    ? new Response("busy", { status: 429, headers: { "retry-after": "1" } }) : undefined;
  await failed(rpc(Date.now() + 1_500, conn => conn.getSignatureStatuses(["1".repeat(64)])));
  started = Date.now();
  await readMatch(match, Date.now() + 3_000);
  assert.ok(Date.now() - started >= 500, "a plain 429 still holds the instance back");
});
