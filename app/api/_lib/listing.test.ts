import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair } from "@solana/web3.js";
import * as wasm from "../../wasm/node/oathlands.js";

process.env.PROGRAM_ID ??= "Hv4RYJm87qQbCvKkXm4CeJMbCwzfnoL6ebF6MmJ9nu3Z";
process.env.SOLANA_RPC_URL = "http://rpc.test";
process.env.RELAY_FEE_PAYER = JSON.stringify([...Keypair.generate().secretKey]);

const { HttpError } = await import("./http.ts");
const { checkCreateLimits, checkCreateRate, openMatchCap, releaseAttempt } = await import("./limits.ts");
const { joinRefusal } = await import("../seats.ts");
const { recentMatches } = await import("./matches.ts");

const payer = Keypair.generate();
const now = () => BigInt(Math.floor(Date.now() / 1_000));
const request = (ip: string) => ({ headers: {}, socket: { remoteAddress: ip } }) as never;

/** A fresh lobby with the opener joined (one agent seat taken). */
function lobby(agents: number, seats = 4) {
  let state = wasm.simNew(JSON.stringify({ seats, agents, length: "skirmish" }), payer.publicKey.toBytes(), now());
  state = wasm.simJoin(state, payer.publicKey.toBytes(), "Opener", now());
  return state;
}

const isHttp = (status: number, text?: RegExp) => (e: unknown) =>
  e instanceof HttpError && e.status === status && (!text || text.test(e.message));

test("4: one shared caller may take 240 seats an hour; refused calls give theirs back; the refusal says when", () => {
  const ip = request("10.0.0.20");
  const attempts = [];
  for (let i = 0; i < 240; i++) attempts.push(checkCreateRate(ip, "seats"));
  assert.throws(() => checkCreateRate(ip, "seats"), isHttp(429, /Call POST \/api\/seats again in about 60 minutes/));
  try {
    checkCreateRate(ip, "seats");
  } catch (error) {
    assert.ok(error instanceof HttpError);
    assert.deepEqual(error.recovery, { next: "Call POST /api/seats again.", retryAfter: 3_600 });
  }
  releaseAttempt(attempts[0]);
  attempts[0] = checkCreateRate(ip, "seats");
  for (const attempt of attempts) releaseAttempt(attempt);
  const demo = request("10.0.0.21");
  for (let i = 0; i < 6; i++) checkCreateRate(demo, "demo");
  assert.throws(() => checkCreateRate(demo, "demo"), isHttp(429));
});

function header(phase: number, touchedAt: bigint) {
  const data = Buffer.alloc(208);
  Buffer.from([235, 36, 243, 39, 81, 16, 144, 87]).copy(data);
  data.writeBigInt64LE(touchedAt, 8);
  data[8 + 183] = 1;
  data[8 + 184] = phase;
  return { pubkey: Keypair.generate().publicKey.toBase58(), account: { data: [data.toString("base64"), "base64"],
    executable: false, lamports: 1, owner: process.env.PROGRAM_ID, rentEpoch: 0, space: data.length } };
}

test("4: open means touched in the last 30 minutes; of two creates racing at the cap one passes", async () => {
  assert.equal(openMatchCap(), 120);
  const open = [...Array(118)].map((_, i) => header(2, now() - 60n - BigInt(i)));
  const idle = [header(1, now() - 31n * 60n), header(2, now() - 3n * 3_600n), header(3, now() - 60n)];
  // The least recently touched open match leaves the window in about 28 minutes.
  open.push(header(0, now() - 2n * 60n));
  globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    const call = JSON.parse(String(init?.body));
    const result = call.method === "getBalance" ? { context: { slot: 1 }, value: 5e9 } : [...open, ...idle];
    return Response.json({ jsonrpc: "2.0", id: call.id, result });
  }) as typeof fetch;
  const deadline = Date.now() + 5_000;
  const [first, second] = await Promise.allSettled([
    checkCreateLimits(request("10.0.0.30"), "seats", deadline),
    checkCreateLimits(request("10.0.0.30"), "seats", deadline),
  ]);
  assert.equal(first.status, "fulfilled", "119 listed plus this one is the cap of 120");
  assert.equal(second.status, "rejected");
  const refusal = (second as PromiseRejectedResult).reason;
  assert.ok(isHttp(503, /already runs 120 open matches.*idle for 30 minutes; the next is due in about 28 minutes/)(refusal));
  assert.equal(refusal.recovery.next, "Call POST /api/seats again.");
  assert.ok(refusal.recovery.retryAfter > 27 * 60 && refusal.recovery.retryAfter <= 28 * 60);
  // A create that turned out not to be sent gives its place back.
  if (first.status === "fulfilled") first.value.release();
  const again = await checkCreateLimits(request("10.0.0.30"), "seats", Date.now() + 5_000);
  again.created();
  await assert.rejects(checkCreateLimits(request("10.0.0.30"), "seats", Date.now() + 5_000), isHttp(503));
});

test("fix 2: a refused join is a sentence that says to open a new match", () => {
  const full = lobby(1);
  const fullSentence = joinRefusal(wasm.joinError(full, "Another", now()));
  assert.match(fullSentence, /agent seats/);
  assert.match(fullSentence, /Open a new match by leaving world empty/);

  let started = lobby(1);
  started = wasm.simPickRealm(started, 0, 3);
  started = wasm.simStart(started, new Uint8Array(32).fill(9), now());
  const startedSentence = joinRefusal(wasm.joinError(started, "Another", now()));
  assert.match(startedSentence, /already started/);
  assert.match(startedSentence, /Open a new match by leaving world empty/);
});

test("fix 3: seating is open only in a lobby with a free agent seat", () => {
  let state = lobby(2);
  assert.equal(JSON.parse(wasm.agentView(state, 0, now(), "m1")).seating, "open");
  state = wasm.simJoin(state, new Uint8Array(32).fill(3), "Second", now());
  assert.equal(JSON.parse(wasm.agentView(state, 0, now(), "m1")).seating, "closed");
});

test("fix 6: a taken realm is named and a duplicate callsign is refused", () => {
  let state = lobby(2);
  state = wasm.simJoin(state, new Uint8Array(32).fill(3), "Second", now());
  state = wasm.simPickRealm(state, 0, 0);
  assert.equal(wasm.pickRealmError(state, 1, 0), "Aurevane is already taken");
  assert.equal(wasm.pickRealmError(state, 1, 1), "");
  const duplicate = wasm.joinError(lobby(2), "Opener", now());
  assert.match(duplicate, /already seated/);
  assert.match(joinRefusal(duplicate), /already seated/);
});

test("review-3 M3: the match list takes at most 2 signature listings a window", async () => {
  let listings = 0;
  globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    const call = JSON.parse(String(init?.body));
    if (call.method === "getSignaturesForAddress") listings++;
    const result = call.method === "getProgramAccounts" ? [...Array(6)].map(() => header(2, now() - 60n)) : [];
    return Response.json({ jsonrpc: "2.0", id: call.id, result });
  }) as typeof fetch;
  await recentMatches(Date.now() + 5_000);
  assert.equal(listings, 2, "six unknown matches, two looked up; the rest on a later read");
});
