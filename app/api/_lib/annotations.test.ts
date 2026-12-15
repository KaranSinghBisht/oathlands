import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { Keypair } from "@solana/web3.js";
import idl from "../../idl/realms.json" with { type: "json" };
import * as wasm from "../../wasm/node/oathlands.js";

process.env.PROGRAM_ID = idl.address;
process.env.SOLANA_RPC_URL = "http://rpc.test";
process.env.RELAY_FEE_PAYER = JSON.stringify([...Keypair.generate().secretKey]);
const { memoText, step } = await import("./memo.ts");
const { matchAddress } = await import("./program.ts");
const { worldView } = await import("./views.ts");

const agent = Keypair.generate();
const now = BigInt(Math.floor(Date.now() / 1_000));
const WHY = "finish coin track to unlock markets and trade for timber";
type Order = Record<string, Record<string, number | boolean>>;
type Call = { id: string; method: string; params: [string, { until?: string; limit?: number }] };

/** Two agents, no bots: nothing for the crank to do, so the only RPC traffic is the view's own. */
function playing() {
  let state = wasm.simNew(JSON.stringify({ seats: 2, agents: 2, bots: false }), agent.publicKey.toBytes(), now);
  state = wasm.simJoin(state, agent.publicKey.toBytes(), "Scout", now);
  state = wasm.simJoin(state, Keypair.generate().publicKey.toBytes(), "Rival", now);
  state = wasm.simPickRealm(wasm.simPickRealm(state, 0, 0), 1, 1);
  return Buffer.from(wasm.simStart(state, new Uint8Array(32).fill(1), now));
}

type Listing = (call: Call) => Response | Promise<Response>;

/** The match account at each poll, and the signature listing, as a public RPC answers them. */
function archive(states: { state: Buffer; slot: number }[], rows: object[] | Listing) {
  const calls: string[] = [];
  const cursors: (string | undefined)[] = [];
  let read = 0;
  async function reply(call: Call): Promise<Response> {
    assert.ok(!call.method.startsWith("getTransaction"), "no transaction bodies are read");
    // The listing that follows new events, not the one-time history read for earlier events (bootstrap.test.ts).
    const forward = call.method === "getSignaturesForAddress" && (call.params[1].limit ?? 0) < 1_000;
    calls.push(forward ? "listing" : call.method);
    if (call.method === "getSignaturesForAddress") {
      cursors.push(call.params[1].until);
      return typeof rows === "function" ? rows(call) : Response.json({ id: call.id, jsonrpc: "2.0", result: rows });
    }
    if (call.method !== "getAccountInfo") return Response.json({ id: call.id, jsonrpc: "2.0", error: { code: -32000, message: "no" } });
    const { state, slot } = states[Math.min(read++, states.length - 1)];
    const data = Buffer.concat([Buffer.from(idl.accounts[0].discriminator), state]).toString("base64");
    return Response.json({ id: call.id, jsonrpc: "2.0", result: { context: { slot }, value: { executable: false,
      owner: idl.address, lamports: 1, data: [data, "base64"], rentEpoch: 0 } } });
  }
  globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => reply(JSON.parse(String(init?.body)))) as typeof fetch;
  return { calls, cursors, listings: () => calls.filter(method => method === "listing").length };
}

test("the agent's reason comes from its transaction's memo: one listing, no transaction bodies", async () => {
  const base = playing();
  const plan = JSON.parse(wasm.botTurn(base, 0, now)) as Order[];
  const memo = memoText(0, [step.order(0, false, plan[0], WHY)]);
  const after = Buffer.from(wasm.replayApply(base, memo, now, new Uint8Array()));
  const row = { signature: "agent", slot: 35, err: null, memo: `[${memo.length}] ${memo}`, blockTime: Number(now) };
  const fixture = archive([{ state: base, slot: 30 }, { state: after, slot: 40 }], [row]);
  const match = matchAddress(Buffer.alloc(16, 82));
  const first = await worldView(match, Date.now() + 9_000);
  assert.ok(first.events.every(event => event.why === null), "events before the first view have no reason");
  await sleep(800); // past the view's 750 ms snapshot cache
  const polls = await Promise.all([worldView(match, Date.now() + 9_000), worldView(match, Date.now() + 9_000)]);
  for (const world of polls) {
    const event = world.events.find(entry => entry.seq === wasm.eventSeq(after));
    assert.equal(event?.signature, "agent");
    assert.equal(event?.why, WHY);
  }
  assert.equal(fixture.listings(), 1, "concurrent polls share one listing");
  await sleep(800);
  await worldView(match, Date.now() + 9_000);
  assert.equal(fixture.listings(), 1, "no new events, no listing");
});

test("a match with new events lists at most once per 2 s however many spectators poll it", async () => {
  const base = playing();
  // Each poll sees one more event, and the listing never explains it: the worst case for the listing budget.
  const states = [{ state: base, slot: 30 }];
  let state = base;
  for (const order of (JSON.parse(wasm.botTurn(base, 0, now)) as Order[]).filter(entry => !("endTurn" in entry))) {
    state = Buffer.from(wasm.simApply(state, 0, JSON.stringify(order), now));
    states.push({ state, slot: 30 + states.length });
  }
  const fixture = archive(states, []);
  const match = matchAddress(Buffer.alloc(16, 83));
  const started = Date.now();
  while (Date.now() - started < 4_500) {
    await Promise.all([1, 2, 3].map(() => worldView(match, Date.now() + 9_000)));
    await sleep(800);
  }
  assert.ok(fixture.listings() >= 1 && fixture.listings() <= 3, `${fixture.listings()} listings in 4.5 s`);
});

test("a slow or throttled listing leaves the reason for later and keeps the view within its budget", async () => {
  const base = playing();
  const plan = JSON.parse(wasm.botTurn(base, 0, now)) as Order[];
  const memo = memoText(0, [step.order(0, false, plan[0], WHY)]);
  const after = Buffer.from(wasm.replayApply(base, memo, now, new Uint8Array()));
  for (const [byte, answer] of [[84, "slow"], [85, "throttled"]] as const) {
    archive([{ state: base, slot: 30 }, { state: after, slot: 40 }], async () => {
      if (answer === "slow") await sleep(1_700);
      return new Response("busy", { status: 429, headers: { "retry-after": "10" } });
    });
    const match = matchAddress(Buffer.alloc(16, byte));
    await worldView(match, Date.now() + 9_000);
    await sleep(800);
    const started = Date.now();
    const world = await worldView(match, started + 9_000);
    assert.ok(Date.now() - started < 1_400, answer);
    assert.equal(world.phase, "playing");
    assert.ok(world.events.every(event => event.why === null));
  }
});

test("review-3 M4: a stretch with more events than the chronicle keeps is given up at once, without listings", async () => {
  let state = wasm.simNew(JSON.stringify({ seats: 8, agents: 1 }), agent.publicKey.toBytes(), now);
  state = wasm.simJoin(state, agent.publicKey.toBytes(), "Scout", now);
  const base = Buffer.from(wasm.simStart(wasm.simPickRealm(state, 0, 0), new Uint8Array(32).fill(3), now));
  let later = base;
  for (let round = 0; wasm.eventSeq(later) - wasm.eventSeq(base) <= 140; round++) {
    const t = now + 300n * BigInt(round) + 1n;
    for (let seat = 0; seat < 8; seat++) {
      for (const order of JSON.parse(wasm.botTurn(later, seat, t)) as Order[]) {
        later = Buffer.from(wasm.simApply(later, seat, JSON.stringify(order), t));
      }
    }
    later = Buffer.from(wasm.simAdvance(later, t + 300n));
  }
  const fixture = archive([{ state: base, slot: 30 }, { state: later, slot: 40 }], []);
  const match = matchAddress(Buffer.alloc(16, 86));
  for (let poll = 0; poll < 3; poll++) {
    await worldView(match, Date.now() + 9_000);
    await sleep(800);
  }
  assert.equal(fixture.listings(), 0);
});
