// Event reasons from replay memos instead of transaction bodies (relay-infra, the devnet "why" round).
import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair } from "@solana/web3.js";
import idl from "../../idl/realms.json" with { type: "json" };
import * as wasm from "../../wasm/node/oathlands.js";

process.env.PROGRAM_ID = idl.address;
const { memoText, step } = await import("./memo.ts");
const { join, visibleEvents } = await import("./notes.ts");
type Row = import("./notes.ts").Row;
type Order = Record<string, Record<string, number | boolean>>;
type Log = Parameters<typeof memoText>[1];

const T0 = BigInt(Math.floor(Date.now() / 1_000)) - 1_000n;
const PRODUCES: Record<string, string[]> = { move: ["moved", "battle_won", "battle_lost", "pillaged", "city_captured"],
  recruit: ["recruited"], build: ["built"], foundCity: ["city_founded"], upgradeCity: ["city_upgraded"],
  research: ["researched"], advanceAge: ["age_advanced"], trade: ["traded"] };

function started(seed: number) {
  let state = wasm.simNew(JSON.stringify({ seats: 2, agents: 1, length: "skirmish" }), Keypair.generate().publicKey.toBytes(), T0 - 5n);
  state = wasm.simJoin(state, Keypair.generate().publicKey.toBytes(), "Scout", T0 - 5n);
  return Buffer.from(wasm.simStart(wasm.simPickRealm(state, 0, 1), new Uint8Array(32).fill(seed), T0));
}

const kindOf = (line: string | undefined) => line ? JSON.parse(line)[0] as string : undefined;
const stepsOf = (row: Row) => (JSON.parse(wasm.memoDecode(row.memo!.replace(/^\[\d+\] /, ""))) as
  { steps: { order: { order: Order } }[] }).steps;

/** A chain made of memos: each transaction lands at a slot and a time; `rows` is what the listing would return. */
function chain(base: Buffer) {
  let state = base;
  let slot = 100;
  const rows: Row[] = [];
  const land = (steps: Log, time: bigint, options: { err?: boolean; sameSlot?: boolean } = {}) => {
    const memo = memoText(slot, steps);
    if (!options.sameSlot) slot++;
    if (!options.err) state = Buffer.from(wasm.replayApply(state, memo, time, new Uint8Array()));
    const row = { signature: `sig-${rows.length}`, slot, err: options.err ? { InstructionError: [1, "x"] } : null,
      memo: `[${Buffer.byteLength(memo)}] ${memo}`, blockTime: Number(time) };
    rows.push(row);
    return row;
  };
  return { land, rows, state: () => state, slot: () => slot };
}

/**
 * Rounds of play as the relay logs them: the agent's plan in one memo (a reason on every step but the second), the
 * house bot's plan in the same slot, then the round's advance. With seed 8 the agent's round-3 move takes a ruin.
 */
function play(seed: number, rounds: number) {
  const base = started(seed);
  const c = chain(base);
  const bundles: Row[] = [];
  for (let round = 0; round < rounds; round++) {
    const t = T0 + 300n * BigInt(round) + 1n;
    const mine = JSON.parse(wasm.botTurn(c.state(), 0, t)) as Order[];
    bundles.push(c.land(mine.map((order, i) => step.order(0, false, order, i === 1 ? null : `r${round + 1}s${i}`)), t));
    const theirs = JSON.parse(wasm.botTurn(c.state(), 1, t)) as Order[];
    c.land(theirs.map(order => step.order(1, true, order, null)), t, { sameSlot: true });
    c.land([step.advance()], t + 300n);
  }
  return { base, c, bundles };
}

test("why round: memos place each reason on the event its order produced, and on nothing else", () => {
  const { base, c, bundles } = play(8, 3);
  // A failed copy of an order changed nothing and must lend nothing.
  const failed = c.land([step.order(0, false, { move: { army: 0, to: 9, half: false } }, "a failed reason")], T0 + 901n,
    { err: true });
  const target = { state: c.state(), slot: c.slot() };
  const events = visibleEvents(target.state);
  for (const rows of [[...c.rows].reverse(), c.rows]) {
    const result = join({ state: base, slot: 100 }, target, rows);
    assert.equal(result.kind, "joined", "the listing's order within a slot is only a hint");
    if (result.kind !== "joined") return;
    const of = (row: Row) => [...result.notes].filter(([, note]) => note.signature === row.signature)
      .map(([seq, note]) => [kindOf(events.get(seq)), note.why]);
    assert.deepEqual(of(bundles[0]).filter(([kind]) => kind === "built").map(([, why]) => why), ["r1s0", null],
      "two builds in one memo and one round, in order; the second step has no reason");
    const third = of(bundles[2]);
    assert.ok(third.some(([kind, why]) => kind === "ruin_taken" && why === null), "the ruin shares only the signature");
    assert.ok(third.some(([kind, why]) => kind === "moved" && typeof why === "string"));
    assert.equal(of(failed).length, 0, "a failed transaction: no notes");
    const reasons = [...result.notes.values()].map(note => note.why).filter(Boolean);
    assert.equal(new Set(reasons).size, reasons.length, "each reason on one event");
    for (const [seq, note] of result.notes) {
      if (!note.why) continue;
      const [, round, index] = /^r(\d+)s(\d+)$/.exec(note.why)!.map(Number);
      const action = Object.keys(stepsOf(bundles[round - 1])[index].order.order)[0];
      const kind = kindOf(events.get(seq))!;
      assert.ok(PRODUCES[action]?.includes(kind), `${note.why}: a ${action} order's reason on a ${kind} event`);
    }
  }
});

test("why round: a stretch the rows cannot reach waits, and rows that cannot reproduce it attach nothing", () => {
  const base = started(3);
  const c = chain(base);
  const builds = (JSON.parse(wasm.botTurn(base, 0, T0 + 1n)) as Order[]).filter(order => "build" in order);
  c.land([step.order(0, false, builds[0], "first")], T0 + 1n);
  const second = c.land([step.order(0, false, builds[1], "second")], T0 + 2n);
  const target = { state: c.state(), slot: c.slot() };
  const without = c.rows.filter(row => row !== second);
  assert.equal(join({ state: base, slot: 100 }, target, without).kind, "missing");
  // A memo that says something else happened at that slot must not lend its reason to the real event.
  const forged = { ...second, signature: "forged", memo: memoText(1, [step.order(0, false, builds[0], "wrong reason")]) };
  assert.notEqual(join({ state: base, slot: 100 }, target, [...without, forged]).kind, "joined");
  assert.equal(join({ state: base, slot: 100 }, target, c.rows).kind, "joined");
});
