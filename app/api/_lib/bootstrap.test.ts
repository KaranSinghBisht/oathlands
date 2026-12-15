// Notes for events from before a spectator instance first saw the match (relay-infra, the why round).
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { Keypair } from "@solana/web3.js";
import idl from "../../idl/realms.json" with { type: "json" };
import * as wasm from "../../wasm/node/oathlands.js";

process.env.PROGRAM_ID = idl.address;
process.env.SOLANA_RPC_URL = "http://rpc.test";
process.env.RELAY_FEE_PAYER = JSON.stringify([...Keypair.generate().secretKey]);
const { lobbyOptions } = await import("./input.ts");
const { memoText, step } = await import("./memo.ts");
const { matchAddress, Phase } = await import("./program.ts");
const { worldView } = await import("./views.ts");

type Order = Record<string, Record<string, number | boolean>>;
type Log = Parameters<typeof memoText>[1];
type Entry = { signature: string; slot: number; memo: string; time: number };
const T0 = BigInt(Math.floor(Date.now() / 1_000)) - 5_000n;
const SEED = Buffer.alloc(32, 7);

/** A whole match as its transactions' memos, from creation; each slot's parent is the slot before it. */
function history(rounds: number) {
  let state: Buffer = Buffer.alloc(0);
  let slot = 101;
  const entries: Entry[] = [];
  const land = (steps: Log, time: bigint) => {
    const memo = memoText(slot, steps);
    state = Buffer.from(wasm.replayApply(state, memo, time, SEED));
    entries.push({ signature: `sig-${slot}`, slot, memo, time: Number(time) });
    slot += 2;
  };
  const cfg = lobbyOptions({ seats: "2", agents: "1", length: "skirmish" });
  land([step.create(cfg, Keypair.generate().publicKey), step.join(Keypair.generate().publicKey, "Scout")], T0);
  land([step.pick(0, 1)], T0 + 1n);
  land([step.start()], T0 + 2n);
  while (wasm.phase(state) === Phase.Generating) land([step.generate(32, SEED)], T0 + 3n);
  for (let round = 0; round < rounds && wasm.phase(state) === Phase.Playing; round++) {
    const t = T0 + 10n + 300n * BigInt(round);
    const mine = JSON.parse(wasm.botTurn(state, 0, t)) as Order[];
    land(mine.map((order, i) => step.order(0, false, order, `round ${round + 1} step ${i}`)), t);
    land((JSON.parse(wasm.botTurn(state, 1, t)) as Order[]).map(order => step.order(1, true, order, null)), t);
    land([step.advance()], t + 300n);
  }
  return { entries, state, slot };
}

/** The RPC the replay log reads: the account, the signature history and the parent blocks' times. */
function rpcFor(entries: Entry[], state: Buffer, slot: number) {
  const timeOfParent = new Map(entries.map(entry => [entry.slot - 1, entry.time]));
  const blocks = entries.flatMap(entry => [entry.slot - 1, entry.slot]);
  const result = (id: unknown, value: unknown) => ({ jsonrpc: "2.0", id, result: value });
  const answer = (call: { id: unknown; method: string; params: unknown[] }) => {
    switch (call.method) {
      case "getAccountInfo": return result(call.id, { context: { slot }, value: { executable: false, owner: idl.address,
        lamports: 1, rentEpoch: 0, data: [Buffer.concat([Buffer.from(idl.accounts[0].discriminator), state]).toString("base64"), "base64"] } });
      case "getSignaturesForAddress": return result(call.id, [...entries].reverse().map(entry => ({ signature: entry.signature,
        slot: entry.slot, err: null, memo: `[${Buffer.byteLength(entry.memo)}] ${entry.memo}`, blockTime: entry.time })));
      case "getBlocks": {
        const [from, to] = call.params as number[];
        return result(call.id, blocks.filter(block => block >= from && block <= to));
      }
      case "getBlockTime": return result(call.id, timeOfParent.get(call.params[0] as number) ?? null);
      default: throw new Error(`unexpected RPC ${call.method}`);
    }
  };
  globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    const body = JSON.parse(String(init?.body));
    return Response.json(Array.isArray(body) ? body.map(answer) : answer(body));
  }) as typeof fetch;
}

test("why round: a spectator that first sees the match after the agent acted gets the reason a poll later", async () => {
  const { entries, state, slot } = history(2);
  rpcFor(entries, state, slot + 4);
  const match = matchAddress(Buffer.alloc(16, 61));
  const seq = (world: { events: { seq: number; why: string | null; signature: string | null }[] }, why: string) =>
    world.events.find(event => event.why === why);
  await worldView(match, Date.now() + 9_000);
  let world = await worldView(match, Date.now() + 9_000);
  for (let i = 0; i < 5 && !seq(world, "round 2 step 0"); i++) {
    await sleep(800);
    world = await worldView(match, Date.now() + 9_000);
  }
  const event = seq(world, "round 2 step 0");
  assert.ok(event, "the agent's latest reason appears without a page watching from the start");
  assert.match(event.signature ?? "", /^sig-/);
  assert.ok(world.recentSignatures.length > 0);
});

test("why round: a finished match opened fresh carries its reasons on the one poll its page makes", async () => {
  const { entries, state, slot } = history(14);
  assert.equal(wasm.phase(state), Phase.Finished);
  rpcFor(entries, state, slot + 4);
  const started = Date.now();
  const world = await worldView(matchAddress(Buffer.alloc(16, 62)), Date.now() + 9_000);
  assert.ok(Date.now() - started < 2_500, "the wait is short and fixed");
  assert.equal(world.phase, "finished");
  const noted = world.events.filter(event => event.signature);
  assert.ok(noted.length > 0 && noted.some(event => event.why?.startsWith("round ")));
});
