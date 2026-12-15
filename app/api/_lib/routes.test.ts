import assert from "node:assert/strict";
import { Readable } from "node:stream";
import type { ServerResponse } from "node:http";
import { test } from "node:test";
import { Keypair, VersionedTransaction } from "@solana/web3.js";
import * as wasm from "../../wasm/node/oathlands.js";
import idl from "../../idl/realms.json" with { type: "json" };
import matches from "../matches.ts";
import seats from "../seats.ts";
import replay from "../replay/[matchId].ts";
import { clientErrorReply, handler, pathParam, type Request } from "./http.ts";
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
});

test("2/4: a join to a match that does not exist says so, and refused joins cost no seat budget", async () => {
  globalThis.fetch = async (_url, init) => {
    const call = JSON.parse(String(init?.body));
    return Response.json(result(call, { context: { slot: 30 }, value: null }));
  };
  const missing = matchAddress(Buffer.alloc(16, 5)).text;
  for (let i = 0; i < 300; i++) {
    const reply = await request(seats, "POST", "/api/seats", { world: missing });
    assert.equal(reply.status, 404);
    if (i === 0) {
      assert.deepEqual(JSON.parse(reply.body), {
        error: "No match has that id. Leave world empty to start a new match.",
        next: "Call POST /api/seats with world left empty.",
      });
    }
  }
});

/** Every RPC answers from `rpc`; a seat send is refused with HTTP `sendStatus` unless that is 200. */
function seatRpc(sendStatus: number, accounts: () => unknown = () => null) {
  const sends: string[] = [];
  globalThis.fetch = async (_url, init) => {
    const call = JSON.parse(String(init?.body));
    switch (call.method) {
      case "getBalance": return Response.json(result(call, { context: { slot: 1 }, value: 50e9 }));
      case "getProgramAccounts": return Response.json(result(call, []));
      case "getLatestBlockhash": return Response.json(result(call, { context: { slot: 1 }, value: { blockhash: payer.publicKey.toBase58(), lastValidBlockHeight: 100 } }));
      case "sendTransaction":
        sends.push(call.params[0]);
        return new Response("refused", { status: sendStatus });
      case "getSignatureStatuses": return Response.json(result(call, { context: { slot: 30 }, value: [null] }));
      case "getTransaction": return Response.json(result(call, null));
      case "getAccountInfo": return Response.json(result(call, { context: { slot: 30 }, value: accounts() }));
      default: throw new Error(`unexpected RPC ${call.method}`);
    }
  };
  return sends;
}

test("2: a seat that was never submitted hands out no key; an uncertain one keeps it", async () => {
  const quiet = process.stderr.write;
  process.stderr.write = (() => true) as typeof process.stderr.write;
  try {
    const refused = seatRpc(429);
    const reply = await request(seats, "POST", "/api/seats", { callsign: "Byte" });
    assert.equal(reply.status, 503);
    const payload = JSON.parse(reply.body);
    assert.equal(payload.apiKey, undefined);
    assert.equal(payload.error, "No seat was created. Call POST /api/seats again.");
    assert.equal(payload.next, "Call POST /api/seats again.");
    assert.equal(reply.headers.get("Retry-After"), String(payload.retryAfterSeconds));
    assert.ok(refused.length >= 2, "429s are retried before giving up");
    await new Promise(resolve => setTimeout(resolve, 1_050));
    seatRpc(503);
    const unknown = await request(seats, "POST", "/api/seats", { callsign: "Byte" });
    assert.equal(unknown.status, 503);
    const uncertain = JSON.parse(unknown.body);
    assert.deepEqual(verifyKey(secret, uncertain.apiKey)?.matchId, decodeMatchId(uncertain.matchId));
    assert.match(uncertain.error, /Seat unconfirmed.*Call GET \/api\/state/);
    assert.equal(uncertain.next, "Call GET /api/state with this apiKey.");
    assert.ok(uncertain.retryAfterSeconds > 0);
  } finally {
    process.stderr.write = quiet;
  }
});

test("3: an empty, placeholder or malformed world opens a new match; option errors name the call to repeat", async () => {
  const quiet = process.stderr.write;
  process.stderr.write = (() => true) as typeof process.stderr.write;
  try {
    for (const world of ["", "{{world}}", " default ", 42, "4xssuFyM4tecRM59tZv4Gy!"]) {
      const sends = seatRpc(429);
      const reply = await request(seats, "POST", "/api/seats", { callsign: "Byte", world });
      assert.equal(reply.status, 503, `${world}: ${reply.body}`);
      const tx = VersionedTransaction.deserialize(Buffer.from(sends[0], "base64"));
      assert.equal(tx.message.compiledInstructions.length, 4, `${world}: create, join and memo after the compute budget`);
      await new Promise(resolve => setTimeout(resolve, 1_050));
    }
    const bad = await request(seats, "POST", "/api/seats", { seats: "2.5" });
    assert.equal(bad.status, 200);
    assert.deepEqual(JSON.parse(bad.body), {
      error: "The seats option must be a whole number. Call POST /api/seats with corrected options.",
      next: "Call POST /api/seats with corrected options.",
    });
  } finally {
    process.stderr.write = quiet;
  }
});

test("6/8: failed replies say what to repeat and when; a failed match list is a 503 that is not kept", async () => {
  const thrown = handler("POST", async () => { throw new Error("rpc down"); });
  const quiet = process.stderr.write;
  process.stderr.write = (() => true) as typeof process.stderr.write;
  try {
    for (const [url, next] of [["/api/act/wait", "Call GET /api/state."], ["/api/seats", "Call POST /api/seats again."]]) {
      const reply = await request(thrown, "POST", url, {});
      assert.equal(reply.status, 503);
      const body = JSON.parse(reply.body);
      assert.equal(body.next, next);
      assert.match(body.error, /Wait 5 seconds/);
      assert.equal(body.retryAfterSeconds, 5);
      assert.equal(reply.headers.get("Retry-After"), "5");
    }
    // Past the 15 s the seat tests' listing is shared for.
    const real = Date.now;
    Date.now = () => real() + 20_000;
    let listings = 0;
    globalThis.fetch = async (_url, init) => {
      const call = JSON.parse(String(init?.body));
      assert.equal(call.method, "getProgramAccounts");
      // The read retries a 5xx twice before giving up.
      if (++listings <= 3) return new Response("down", { status: 500 });
      return Response.json(result(call, []));
    };
    const down = await request(matches, "GET", "/api/matches");
    assert.equal(down.status, 503);
    assert.equal(JSON.parse(down.body).next, "Repeat this GET.");
    const up = await request(matches, "GET", "/api/matches");
    assert.equal(up.status, 200, up.body);
    assert.deepEqual(JSON.parse(up.body), []);
    Date.now = real;
  } finally {
    process.stderr.write = quiet;
  }
});

test("8: a trailing slash names the same action; an oversized header is refused in JSON", () => {
  const req = (url: string) => ({ url, headers: {} }) as unknown as Request;
  assert.equal(pathParam(req("/api/act/wait/"), "action", "/api/act/"), "wait");
  assert.equal(pathParam(req("/api/act/wait"), "action", "/api/act/"), "wait");
  assert.throws(() => pathParam(req("/api/act/wa%20it"), "action", "/api/act/"), /Use POST \/api\/act\/<action>/);
  let written = "";
  clientErrorReply(Object.assign(new Error("overflow"), { code: "HPE_HEADER_OVERFLOW" }),
    { writable: true, end(data: string) { written = data; }, destroy() {} });
  const [head, body] = written.split("\r\n\r\n");
  assert.match(head, /^HTTP\/1\.1 431 /);
  assert.match(head, /Content-Type: application\/json/);
  assert.match(JSON.parse(body).error, /headers are too large/);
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
