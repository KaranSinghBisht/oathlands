import assert from "node:assert/strict";
import { Readable } from "node:stream";
import type { ServerResponse } from "node:http";
import { test } from "node:test";
import { Keypair } from "@solana/web3.js";
import * as wasm from "../../wasm/node/oathlands.js";
import idl from "../../idl/realms.json" with { type: "json" };
import seats from "../seats.ts";
import replay from "../replay/[matchId].ts";
import { handler, type Request } from "./http.ts";
import { decodeMatchId, verifyKey } from "./keys.ts";
import { lobbyOptions } from "./input.ts";
import { memoText, step } from "./memo.ts";
import { matchAddress } from "./program.ts";
import { replayEntries, stateHash, type LogEntry } from "./replay.ts";

const payer = Keypair.generate();
const secret = Buffer.alloc(32, 8);
process.env.PROGRAM_ID = idl.address;
process.env.SOLANA_RPC_URL = "http://rpc.test";
process.env.RELAY_FEE_PAYER = JSON.stringify([...payer.secretKey]);
process.env.RELAY_SECRET = secret.toString("hex");

async function request(route: ReturnType<typeof handler>, method: string, url: string, data?: object) {
  const stream = Readable.from(data ? [Buffer.from(JSON.stringify(data))] : []);
  const req = Object.assign(stream, { method, url, headers: {}, socket: { remoteAddress: "127.0.0.1" } });
  const headers = new Map<string, string>();
  let body = "";
  const res = { statusCode: 0, setHeader(key: string, value: string) { headers.set(key, value); },
    end(text?: string) { body = text ?? ""; } };
  await route(req as unknown as Request, res as unknown as ServerResponse);
  return { status: res.statusCode, headers, body };
}

test("OPTIONS runs no route and HEAD preserves GET status and headers with an empty body", async () => {
  for (const method of ["GET", "POST"] as const) {
    let calls = 0;
    const route = handler(method, async () => { calls++; return { payload: { ok: true }, cache: "public, max-age=2" }; });
    const options = await request(route, "OPTIONS", "/");
    assert.equal(calls, 0);
    assert.equal(options.status, 204);
    assert.equal(options.body, "");
    assert.equal(options.headers.get("Access-Control-Allow-Origin"), "*");
    assert.equal(options.headers.get("Access-Control-Allow-Methods"), method === "GET" ? "GET, HEAD, OPTIONS" : "POST, OPTIONS");
    assert.equal(options.headers.get("Access-Control-Allow-Headers"), "Authorization, Content-Type");
    const head = await request(route, "HEAD", "/");
    assert.equal(head.status, method === "GET" ? 200 : 405);
    assert.equal(head.body, "");
    if (method === "GET") {
      const get = await request(route, "GET", "/");
      assert.equal(head.headers.get("Cache-Control"), get.headers.get("Cache-Control"));
      assert.ok(get.body);
    }
  }
});

type Call = { method: string; params: unknown[]; id: string | number };

function account(state: Uint8Array) {
  return { context: { slot: 30 }, value: { executable: false, owner: idl.address, lamports: 1,
    data: [Buffer.concat([Buffer.from(idl.accounts[0].discriminator), state]).toString("base64"), "base64"], rentEpoch: 0 } };
}

const result = (call: Call, value: unknown) => ({ id: call.id, jsonrpc: "2.0", result: value });

function admissionRpc() {
  const sig = payer.publicKey.toBase58();
  let submissions = 0;
  const counts = new Map<string, number>();
  const lobby = wasm.simNew(JSON.stringify({ seats: 2, agents: 2 }), payer.publicKey.toBytes(), 1n);
  function respond(call: Call) {
    counts.set(call.method, (counts.get(call.method) ?? 0) + 1);
    switch (call.method) {
      case "getBalance":
      case "getProgramAccounts": throw new Error("optional safeguard RPC unavailable");
      case "getAccountInfo":
        if ((call.params[1] as { minContextSlot?: number }).minContextSlot) throw new Error("post-confirm read unavailable");
        return account(lobby);
      case "getLatestBlockhash": return { context: { slot: 1 }, value: { blockhash: sig, lastValidBlockHeight: 100 } };
      case "sendTransaction": submissions++; return sig;
      case "getSignatureStatuses": return { context: { slot: 30 }, value: [
        { slot: 30, confirmations: 10, err: null, confirmationStatus: "confirmed" }] };
      default: throw new Error(`unexpected RPC ${call.method}`);
    }
  }
  globalThis.fetch = async (_url, init) => {
    const call = JSON.parse(String(init?.body));
    return Response.json(result(call, respond(call)));
  };
  return { counts, submissions: () => submissions };
}

test("confirmed creates and joins retain usable credentials when the post-confirm read fails", async () => {
  const fixture = admissionRpc();
  const existing = matchAddress(Buffer.alloc(16, 4)).text;
  for (const world of ["", existing]) {
    const reply = await request(seats, "POST", "/api/seats", { callsign: "Player", world });
    assert.equal(reply.status, 200, reply.body);
    const payload = JSON.parse(reply.body);
    assert.match(payload.notice, /Call GET \/api\/state/);
    assert.equal(payload.error, null);
    assert.deepEqual(verifyKey(secret, payload.apiKey)?.matchId, decodeMatchId(payload.matchId));
    if (world) assert.equal(payload.matchId, world);
  }
  assert.equal(fixture.submissions(), 2);
  assert.equal(fixture.counts.get("getBalance"), 1);
  assert.equal(fixture.counts.get("getProgramAccounts"), 1);
  // The two successes above used two admission slots. Refused joins also cost the relay an account read.
  globalThis.fetch = async (_url, init) => {
    const call = JSON.parse(String(init?.body));
    return Response.json(result(call, { context: { slot: 30 }, value: null }));
  };
  for (let i = 2; i < 60; i++) assert.equal((await request(seats, "POST", "/api/seats", { world: existing })).status, 404);
  assert.equal((await request(seats, "POST", "/api/seats", { world: existing })).status, 429);
  assert.equal((await request(seats, "POST", "/api/seats", {})).status, 429);
});

test("an ambiguous seat admission preserves the key for a later state check", async () => {
  globalThis.fetch = async (_url, init) => {
    const call = JSON.parse(String(init?.body));
    if (call.method === "getAccountInfo") return Response.json(result(call, { context: { slot: 30 }, value: null }));
    throw new Error("confirmation unavailable");
  };
  // A new hourly window has a fresh admission budget.
  const original = Date.now;
  const stamp = original() + 3_601_000;
  Date.now = () => stamp;
  try {
    const reply = await request(seats, "POST", "/api/seats", {});
    const payload = JSON.parse(reply.body);
    assert.equal(reply.status, 503);
    assert.deepEqual(verifyKey(secret, payload.apiKey)?.matchId, decodeMatchId(payload.matchId));
    assert.match(payload.error, /Seat unconfirmed.*Call GET \/api\/state/);
  } finally {
    Date.now = original;
  }
});

test("cold replay survives a slow first read and resolves sparse parent clocks in one range", async () => {
  const cfg = lobbyOptions({});
  const memo = memoText(0, [step.create(cfg, payer.publicKey)]);
  const join = memoText(0, [step.join(payer.publicKey, "Scout")]);
  const entries = [
    { memo, slot: 8_000, time: 100, signature: "s1", blockTime: 105 },
    { memo: join, slot: 9_000, time: 205, signature: "s2", blockTime: 209 },
  ];
  const state = replayEntries(entries, null)!;
  const ranges: unknown[][] = [];
  let batches = 0;
  globalThis.fetch = async (_url, init) => {
    const call = JSON.parse(String(init?.body));
    if (Array.isArray(call)) {
      if (++batches === 1) throw new DOMException("cold clock connection", "TimeoutError");
      return Response.json(call.map(row => result(row, row.params[0] === 7_900 ? 100 : 205)));
    }
    if (call.method === "getAccountInfo") {
      if (batches === 0) await new Promise(resolve => setTimeout(resolve, 2_150));
      init?.signal?.throwIfAborted();
      return Response.json(result(call, account(state)));
    }
    if (call.method === "getSignaturesForAddress") return Response.json(result(call,
      [...entries].reverse().map(row => ({ ...row, err: null }))));
    assert.equal(call.method, "getBlocks");
    ranges.push(call.params);
    const [start, end] = call.params;
    return Response.json(result(call, [7_900, 8_000, 8_900, 9_000].filter(slot => slot >= start && slot <= end)));
  };
  const path = `/api/replay/${matchAddress(Buffer.alloc(16, 9)).text}`;
  const reply = await request(replay, "GET", path);
  assert.equal(reply.status, 200, reply.body);
  const log = JSON.parse(reply.body);
  assert.deepEqual(log.entries.map((e: LogEntry) => e.time), [100, 205]);
  assert.equal(stateHash(replayEntries(log.entries, log.seed)!), log.stateHash);
  assert.equal(ranges.length, 1);
  assert.equal(batches, 2);
});
