import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair } from "@solana/web3.js";
import idl from "../../idl/realms.json" with { type: "json" };
import * as wasm from "../../wasm/node/oathlands.js";
import { memoText, step } from "./memo.ts";
import { matchAddress } from "./program.ts";
import { worldView } from "./views.ts";

process.env.PROGRAM_ID = idl.address;
process.env.SOLANA_RPC_URL = "http://rpc.test";
const agent = Keypair.generate();
const now = BigInt(Math.floor(Date.now() / 1_000));
const WHY = "finish coin track to unlock markets and trade for timber";
const captured = "AF3YOYwoQpfOq19jrk3JFDe98DEeitTRNAAAAAMACgL//wEAATgAAABmaW5pc2ggY29pbiB0cmFjayB0byB1bmxvY2sgbWFya2V0cyBhbmQgdHJhZGUgZm9yIHRpbWJlcg==";

function playing() {
  let state = wasm.simNew(JSON.stringify({ seats: 2, agents: 2, bots: false }), agent.publicKey.toBytes(), now);
  state = wasm.simJoin(state, agent.publicKey.toBytes(), "Scout", now);
  state = wasm.simJoin(state, Keypair.generate().publicKey.toBytes(), "Rival", now);
  state = wasm.simPickRealm(wasm.simPickRealm(state, 0, 0), 1, 1);
  state = wasm.simStart(state, new Uint8Array(32).fill(1), now);
  const first = JSON.parse(wasm.agentView(state, 0, now, "test")).counsel.plan[0];
  const { order } = JSON.parse(wasm.parseAction(state, 0, first.action, JSON.stringify(first.params)));
  return wasm.simApply(state, 0, JSON.stringify(order), now);
}

function tx(signature: string, log: Buffer | null) {
  const id = idl.address;
  return { slot: 30, transaction: { signatures: [signature], message: {
    header: { numRequiredSignatures: 1, numReadonlySignedAccounts: 0, numReadonlyUnsignedAccounts: 0 },
    accountKeys: [id], recentBlockhash: id, instructions: [],
  } }, meta: { err: null, fee: 1, preBalances: [2], postBalances: [1],
    logMessages: log ? [`Program ${id} invoke [1]`, `Program data: ${log.toString("base64")}`, `Program ${id} success`] : [],
  } };
}

type Call = { id: string; method: string; params: [string, { until?: string }] };

function archive(state: Uint8Array, id: Buffer) {
  const calls: string[] = [];
  const cursors: (string | undefined)[] = [];
  const bytes = Buffer.from(captured, "base64");
  const seq = wasm.eventSeq(state);
  id.copy(bytes, 8);
  bytes.writeUInt32LE(seq, 24);
  const data = Buffer.concat([Buffer.from(idl.accounts[0].discriminator), state]);
  function reply(call: Call) {
    let result: unknown;
    if (call.method === "getAccountInfo") {
      result = { context: { slot: 30 }, value: { executable: false, owner: idl.address, lamports: 1,
        data: [data.toString("base64"), "base64"], rentEpoch: 0 } };
    } else if (call.method === "getSignaturesForAddress") {
      const until = call.params[1].until;
      cursors.push(until);
      const memo = memoText(0, [step.order(0, false, { research: { track: 2 } }, WHY)]);
      const window = until ? ["new"] : ["bot1", "bot2", "bot3", "bot4", "agent"];
      result = window.map(signature => ({ signature, slot: 30, err: null, memo: signature === "agent" ? memo : null }));
    } else {
      const signature = call.params[0];
      calls.push(signature);
      result = tx(signature, signature === "agent" ? bytes : null);
    }
    return { id: call.id, jsonrpc: "2.0", result };
  }
  return { reply, calls, cursors, seq };
}

test("concurrent live polls show the agent's logged why and only fetch new transactions afterwards", async () => {
  const state = playing();
  const match = matchAddress(Buffer.alloc(16, 82));
  const fixture = archive(state, match.id);
  globalThis.fetch = async (_url, init) => {
    const input = JSON.parse(String(init?.body));
    return Response.json(Array.isArray(input) ? input.map(fixture.reply).reverse() : fixture.reply(input));
  };
  const polls = await Promise.all([worldView(match, Date.now() + 9_000), worldView(match, Date.now() + 9_000)]);
  for (const world of polls) {
    assert.equal(world.phase, "playing");
    const event = world.events.find(row => row.seq === fixture.seq);
    assert.equal(event?.signature, "agent");
    assert.equal(event?.why, WHY);
  }
  assert.deepEqual(fixture.calls, ["agent", "bot1", "bot2", "bot3"]);
  await worldView(match, Date.now() + 9_000);
  await new Promise(resolve => setTimeout(resolve, 1_550));
  const next = await worldView(match, Date.now() + 9_000);
  assert.equal(next.events.find(row => row.seq === fixture.seq)?.why, WHY);
  assert.deepEqual(fixture.calls, ["agent", "bot1", "bot2", "bot3", "bot4", "new"]);
  assert.deepEqual(fixture.cursors, [undefined, "bot1"]);
});

test("a slow archive or archive failure still returns a playing world within its own budget", async () => {
  const state = playing();
  for (const slow of [true, false]) {
    const match = matchAddress(Buffer.alloc(16, slow ? 83 : 84));
    const fixture = archive(state, match.id);
    globalThis.fetch = async (_url, init) => {
      const call = JSON.parse(String(init?.body));
      if (Array.isArray(call)) {
        if (slow) await new Promise(resolve => setTimeout(resolve, 1_700));
        throw new Error("archive unavailable");
      }
      return Response.json(fixture.reply(call));
    };
    const started = Date.now();
    const world = await worldView(match, started + 9_000);
    assert.ok(Date.now() - started < 1_400);
    assert.equal(world.phase, "playing");
    assert.ok(world.events.some(row => row.seq === fixture.seq && row.why === null));
  }
});

test("a throttled archive does not put the next spectator account read into cooldown", async () => {
  const state = playing();
  let accounts = 0;
  globalThis.fetch = async (_url, init) => {
    const call = JSON.parse(String(init?.body));
    if (call.method === "getSignaturesForAddress") return new Response("busy", { status: 429, headers: { "retry-after": "5" } });
    accounts++;
    return Response.json(archive(state, Buffer.alloc(16)).reply(call));
  };
  for (const byte of [85, 86]) {
    const world = await worldView(matchAddress(Buffer.alloc(16, byte)), Date.now() + 2_000);
    assert.equal(world.phase, "playing");
  }
  assert.equal(accounts, 2);
});
