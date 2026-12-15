import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ComputeBudgetProgram, Keypair, TransactionMessage, VersionedTransaction, type TransactionInstruction,
} from "@solana/web3.js";
import * as wasm from "../../wasm/node/oathlands.js";
import { lobbyOptions } from "./input.ts";
import { logMemo, memosOf, memoText, step } from "./memo.ts";
import { ix, matchAddress, type Order } from "./program.ts";
import { orderLog, replayEntries, stateHash } from "./replay.ts";

process.env.PROGRAM_ID ??= "Hv4RYJm87qQbCvKkXm4CeJMbCwzfnoL6ebF6MmJ9nu3Z";
const payer = Keypair.generate();
const agent = Keypair.generate();
const match = () => matchAddress(Buffer.alloc(16, 7));

function wireSize(instructions: TransactionInstruction[], units: number) {
  const message = new TransactionMessage({
    payerKey: payer.publicKey, recentBlockhash: Keypair.generate().publicKey.toBase58(),
    instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units }), ...instructions],
  }).compileToLegacyMessage();
  return new VersionedTransaction(message).serialize().length;
}

test("memos are read from the RPC's joined memo field", () => {
  assert.deepEqual(memosOf("[22] oath1:spike-v1_AZaz09-; [29] v2 memo; with [5] tricky text"),
    ["oath1:spike-v1_AZaz09-", "v2 memo; with [5] tricky text"]);
  assert.deepEqual(memosOf("[11] generate:69"), ["generate:69"]);
  assert.deepEqual(memosOf("[6] héllo; [8] oath1:AB"), ["héllo", "oath1:AB"]);
  assert.deepEqual(memosOf("[99] cut short oath1:QUJD"), ["oath1:QUJD"]);
  assert.deepEqual(memosOf(null), []);
  assert.deepEqual(memosOf(""), []);
});

test("the log is put in block order and skips failed and unlogged transactions", () => {
  const row = (signature: string, slot: number, transactionIndex: number, memo: string | null, err: object | null = null) =>
    ({ signature, slot, transactionIndex, memo, err, blockTime: 1_000 + slot });
  const rows = [
    row("d", 12, 1, "[8] oath1:AQ"), row("c", 12, 0, "[8] oath1:Ag"), row("x", 11, 4, "[8] oath1:Aw", { InstructionError: [1, "Custom"] }),
    row("b", 11, 3, null), row("a", 10, 9, "[11] generate:3; [8] oath1:BA"),
  ];
  const { entries, unlogged, failed } = orderLog(rows);
  assert.deepEqual(entries.map(e => e.signature), ["a", "c", "d"]);
  assert.deepEqual(entries.map(e => e.memo), ["oath1:BA", "oath1:Ag", "oath1:AQ"]);
  assert.equal(entries[0].blockTime, 1_010);
  assert.equal(entries[0].time, null, "the clock comes from the parent block, filled in later");
  assert.equal(unlogged, 1);
  assert.equal(failed, 1);
});

test("an agent order with the longest reason and its full memo fits one transaction", () => {
  const why = "界".repeat(46) + "xx";
  assert.equal(Buffer.byteLength(why), 140);
  const order: Order = { sendTribute: { realmSeat: 7, resource: 4, amount: 65_535 } };
  const memo = logMemo("order", 0xffff_ffff, [step.order(7, false, order, why)]);
  const size = wireSize([ix.order(match(), agent.publicKey, order, why, 0xffff_ffff, null), memo], 650_000);
  assert.ok(memo.data.toString().startsWith("oath1:"));
  assert.ok(size + 64 <= 1_232, `two signatures make ${size + 64} bytes`);
});

test("a full stewarded bot turn with its memo fits one transaction", () => {
  const orders: Order[] = Array.from({ length: 11 }, (_, i) => ({ move: { army: i, to: 280, half: true } }));
  orders.push({ endTurn: {} });
  const instructions = orders.map((order, i) => ix.order(match(), payer.publicKey, order, null, 1_000 + i, 3));
  const memo = logMemo("bot", 1_000, orders.map(order => step.order(3, true, order, null)));
  assert.ok(memo.data.length < 100, `${memo.data.length}`);
  assert.ok(wireSize([...instructions, memo], 1_400_000) <= 1_232);
});

test("a log memo that cannot be encoded falls back to the revision memo", () => {
  const memo = logMemo("generate", 3, [step.generate(32, new Uint8Array(5))]);
  assert.equal(memo.data.toString(), "generate:3");
});

test("a lobby log replays to the state the engine builds, at the clock each transaction saw", () => {
  // The relay's default length (skirmish) differs from the engine's simulation default (standard).
  const cfg = lobbyOptions({ seats: "4", agents: "1", length: "standard" });
  const callsign = "Byte Relay Scout";
  const t = 1_795_000_000;
  const entries = [
    { signature: "a", slot: 5, time: t, blockTime: t + 1, memo: memoText(0, [step.create(cfg, payer.publicKey), step.join(agent.publicKey, callsign)]) },
    { signature: "b", slot: 9, time: t + 4, blockTime: t + 4, memo: memoText(9, [step.pick(0, 2)]) },
  ];
  let state = wasm.simNew(JSON.stringify({ seats: 4, agents: 1 }), payer.publicKey.toBytes(), BigInt(t));
  state = wasm.simJoin(state, agent.publicKey.toBytes(), callsign, BigInt(t));
  state = wasm.simPickRealm(state, 0, 2);
  assert.equal(stateHash(replayEntries(entries, null)!), stateHash(state));
  const atBlockTime = entries.map(entry => ({ ...entry, time: entry.blockTime }));
  assert.notEqual(stateHash(replayEntries(atBlockTime, null)!), stateHash(state), "the join stores its clock");
  assert.equal(replayEntries(entries.slice(1), null), null);
  assert.equal(replayEntries([{ ...entries[0], time: null }], null), null);
});
