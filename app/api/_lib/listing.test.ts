import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair } from "@solana/web3.js";
import * as wasm from "../../wasm/node/oathlands.js";

process.env.PROGRAM_ID ??= "Hv4RYJm87qQbCvKkXm4CeJMbCwzfnoL6ebF6MmJ9nu3Z";
process.env.SOLANA_RPC_URL = "http://rpc.test";
process.env.RELAY_FEE_PAYER = JSON.stringify([...Keypair.generate().secretKey]);

const { HttpError } = await import("./http.ts");
const { checkCreateRate } = await import("./limits.ts");
const { joinRefusal } = await import("../seats.ts");

const payer = Keypair.generate();
const now = () => BigInt(Math.floor(Date.now() / 1_000));
const request = (ip: string) => ({ headers: {}, socket: { remoteAddress: ip } }) as never;

/** A fresh lobby with the opener joined (one agent seat taken). */
function lobby(agents: number, seats = 4) {
  let state = wasm.simNew(JSON.stringify({ seats, agents, length: "skirmish" }), payer.publicKey.toBytes(), now());
  state = wasm.simJoin(state, payer.publicKey.toBytes(), "Opener", now());
  return state;
}

test("fix 4: one shared caller may open 60 matches and 6 demos an hour", () => {
  const ip = request("10.0.0.20");
  for (let i = 0; i < 60; i++) checkCreateRate(ip, "seats");
  assert.throws(() => checkCreateRate(ip, "seats"), (e: unknown) => e instanceof HttpError && e.status === 429);
  const demo = request("10.0.0.21");
  for (let i = 0; i < 6; i++) checkCreateRate(demo, "demo");
  assert.throws(() => checkCreateRate(demo, "demo"), (e: unknown) => e instanceof HttpError && e.status === 429);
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
