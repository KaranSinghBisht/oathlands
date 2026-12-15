// The plan sender never carries a plan into another round, the bundle's resend path, the signature deciding after
// a possibly accepted copy, and keepAlive (relay-infra review round, findings 1, 2 and 7).
import assert from "node:assert/strict";
import { test } from "node:test";
import { VersionedTransaction, type Keypair } from "@solana/web3.js";
import * as wasm from "../../wasm/node/oathlands.js";
import {
  chain, failed, httpStatus, land, methods, now, playingMatch, readyLobby, refusal, rpcError, startOnly, type Call,
} from "./chain.fixture.ts";

const { crank, sendByOf, sendPlan } = await import("./crank.ts");
const { keepAlive } = await import("./http.ts");
const { payerPaused } = await import("./outcomes.ts");
const { matchHeader, ix } = await import("./program.ts");
const { NotSubmitted, send, Unconfirmed } = await import("./solana.ts");

type Order = Record<string, Record<string, number | boolean>>;
const END: Order = { endTurn: {} };
const ROUND_OVER = "this round's 300 seconds are up; end_turn or wait for the next round";
const stateOf = (match: { address: { toBase58(): string } }) => chain.states.get(match.address.toBase58())!;

/** The routine orders the planner would give `seat` at `at`, then the turn ending. */
function planAt(state: Buffer, seat: number, at: bigint) {
  const orders = (JSON.parse(wasm.botTurn(state, seat, at)) as Order[]).filter(order => !("endTurn" in order));
  return [...orders, END].map(order => ({ order, why: null as string | null }));
}

/** The orders each sent transaction carried, from its replay memo. */
function sentOrders() {
  return methods("sendTransaction").map(call => {
    const tx = VersionedTransaction.deserialize(Buffer.from(String(call.params[0]), "base64"));
    const memo = Buffer.from(tx.message.compiledInstructions.at(-1)!.data).toString();
    return (JSON.parse(wasm.memoDecode(memo)).steps as { order: { order: Order } }[]).map(entry => entry.order.order);
  });
}

function agentTurn(fixture: ReturnType<typeof playingMatch>, signer: Keypair | undefined, seat = 0) {
  const { match, snapshot } = fixture;
  const pending = signer
    ? (state: Buffer) => !wasm.checkOrder(state, seat, JSON.stringify(END), BigInt(Math.floor(Date.now() / 1_000)))
    : (state: Buffer) => wasm.pendingBots(state).includes(seat);
  return { match, seat, round: matchHeader(snapshot.state).round, deadline: Date.now() + 8_000, signer,
    state: snapshot.state, pending };
}

test("review 4: a bundle whose reply was lost is resent as the same bytes and lands once", async () => {
  let first = true;
  const fixture = playingMatch(10n, call => {
    if (call.method !== "sendTransaction" || !first) return undefined;
    first = false;
    land(String(call.params[0]));
    return httpStatus(503);
  });
  const steps = planAt(fixture.snapshot.state, 0, now());
  assert.ok(steps.length >= 2, "routine steps and the turn ending");
  const before = wasm.moveCounter(fixture.snapshot.state, 0);
  const result = await sendPlan(agentTurn(fixture, fixture.agent), steps, before);
  const wires = methods("sendTransaction").map(call => String(call.params[0]));
  assert.ok(wires.length >= 2 && new Set(wires).size === 1, "every attempt carried the same signed bytes");
  assert.deepEqual(result.landed, steps);
  assert.equal(result.halt, undefined);
  assert.equal(wasm.moveCounter(stateOf(fixture.match), 0), before + steps.length, "the plan landed once");
});

test("review 1/2: a plan whose resume finds the next round sends nothing more", async () => {
  let sends = 0;
  const fixture = playingMatch(290n, call => {
    if (call.method !== "sendTransaction" || sends++) return undefined;
    // The chain refuses the bundle at the clock while the crank's advance lands before the resume read.
    chain.states.set(fixture.match.address.toBase58(), Buffer.from(wasm.simAdvance(stateOf(fixture.match), now() + 20n)));
    return refusal(call, 1, ROUND_OVER);
  });
  const steps = planAt(fixture.snapshot.state, 0, now());
  const result = await sendPlan(agentTurn(fixture, fixture.agent), steps, wasm.moveCounter(fixture.snapshot.state, 0));
  assert.equal(methods("sendTransaction").length, 1);
  assert.equal(result.halt, "round-moved");
  assert.deepEqual(result.landed, []);
  assert.equal(matchHeader(result.latest!.state).round, 2);
  assert.ok(result.seenSlot !== null && result.seenSlot >= result.latest!.slot);
  assert.equal(wasm.checkOrder(stateOf(fixture.match), 0, JSON.stringify(END), now()), "", "round 2's turn is still open");
});

test("review 1: once the chain says the round's time is up, only the turn ending is sent", async () => {
  let sends = 0;
  const fixture = playingMatch(100n, call => call.method === "sendTransaction" && !sends++ ? refusal(call, 1, ROUND_OVER) : undefined);
  const steps = planAt(fixture.snapshot.state, 0, now());
  assert.ok(steps.length >= 3, "at least two routine steps");
  const result = await sendPlan(agentTurn(fixture, fixture.agent), steps, wasm.moveCounter(fixture.snapshot.state, 0));
  assert.deepEqual(sentOrders().at(-1), [END]);
  assert.deepEqual(result.landed, [steps.at(-1)]);
  assert.equal(result.skipped.length, steps.length - 1);
  assert.equal(result.halt, undefined);
});

test("review 1: after the round clock a plan sends only its turn ending, for agents and house bots", async () => {
  for (const seat of [0, 1]) {
    const fixture = playingMatch(301n);
    const steps = planAt(fixture.snapshot.state, seat, now() - 301n);
    assert.ok(steps.length >= 2);
    const result = await sendPlan(agentTurn(fixture, seat ? undefined : fixture.agent, seat), steps,
      wasm.moveCounter(fixture.snapshot.state, seat));
    assert.deepEqual(sentOrders(), [[END]], `seat ${seat}`);
    assert.ok(result.skipped.every(entry => /seconds are up/.test(entry.reason)));
    assert.deepEqual(result.landed, [steps.at(-1)]);
  }
});

test("review 1: with stopAtClock nothing is sent once the round's time is up, by the chain's clock or ours", async () => {
  let sends = 0;
  const ahead = playingMatch(100n, call => call.method === "sendTransaction" && !sends++ ? refusal(call, 1, ROUND_OVER) : undefined);
  const steps = planAt(ahead.snapshot.state, 0, now());
  const chainSays = await sendPlan({ ...agentTurn(ahead, ahead.agent), stopAtClock: true }, steps,
    wasm.moveCounter(ahead.snapshot.state, 0));
  assert.equal(methods("sendTransaction").length, 1, "the refused bundle only");
  assert.equal(chainSays.halt, "turn-over");
  assert.deepEqual(chainSays.landed, []);
  assert.ok(chainSays.latest, "the resume read is reported");
  const late = playingMatch(301n);
  const oursSays = await sendPlan({ ...agentTurn(late, late.agent), stopAtClock: true },
    planAt(late.snapshot.state, 0, now() - 301n), wasm.moveCounter(late.snapshot.state, 0));
  assert.equal(methods("sendTransaction").length, 0);
  assert.equal(oursSays.halt, "turn-over");
  const endOnly = await sendPlan({ ...agentTurn(late, late.agent), stopAtClock: true }, [{ order: END, why: null }],
    wasm.moveCounter(late.snapshot.state, 0));
  assert.equal(methods("sendTransaction").length, 0, "not even a lone turn ending");
  assert.equal(endOnly.halt, "turn-over");
});

const feeRefusal = (call: Call) => rpcError(call, "Transaction simulation failed: insufficient funds for fee");

test("review 7: after a copy that may have reached a node, a later refusal does not decide the outcome", async () => {
  const lines: string[] = [];
  const write = process.stderr.write;
  process.stderr.write = ((line: string) => lines.push(line) > 0) as unknown as typeof process.stderr.write;
  try {
    let sends = 0;
    const landed = readyLobby(call => call.method !== "sendTransaction" ? undefined
      : sends++ ? feeRefusal(call) : (land(String(call.params[0])), httpStatus(503)));
    assert.ok((await send([ix.advance(landed.match)], 200_000, Date.now() + 4_000)).slot > 10, "the first copy landed");
    sends = 0;
    const lost = readyLobby(call => call.method !== "sendTransaction" ? undefined : sends++ ? feeRefusal(call) : httpStatus(503));
    const error = await failed(send([ix.advance(lost.match)], 200_000, Date.now() + 3_000));
    assert.ok(error instanceof Unconfirmed, String(error));
  } finally {
    process.stderr.write = write;
  }
  assert.equal(payerPaused(), false);
  assert.equal(lines.filter(line => line.includes('"alert":"operator"')).length, 0);
});

test("review 4: keepAlive and the crank register their work with the platform's request context", async () => {
  const key = Symbol.for("@vercel/request-context");
  const registered: Promise<unknown>[] = [];
  const holder = globalThis as Record<symbol, unknown>;
  holder[key] = { get: () => ({ waitUntil: (work: Promise<unknown>) => registered.push(work) }) };
  try {
    keepAlive(Promise.reject(new Error("handled")));
    assert.equal(registered.length, 1);
    await registered[0];
    const { match, snapshot } = readyLobby(startOnly);
    await crank(match, snapshot, Date.now() + 50);
    assert.equal(registered.length, 2, "the shared crank outlives the reply");
    await registered[1];
  } finally {
    delete holder[key];
  }
  keepAlive(Promise.resolve());
});

test("review-2 M6: a resume never reads behind the plan's last landing; a lagging node stops the plan", async () => {
  let sends = 0;
  const fixture = playingMatch(10n, call => {
    if (call.method !== "sendTransaction") return undefined;
    if (++sends === 1) return rpcError(call, "Transaction simulation failed: Error processing Instruction 1: Computational budget exceeded");
    if (sends === 2) chain.lag = 1; // the head lands; reads now come from a node one slot behind it
    return undefined;
  });
  const steps = planAt(fixture.snapshot.state, 0, now());
  assert.ok(steps.length >= 3);
  const quiet = process.stderr.write;
  process.stderr.write = (() => true) as typeof process.stderr.write;
  const result = await sendPlan(agentTurn(fixture, fixture.agent), steps, wasm.moveCounter(fixture.snapshot.state, 0))
    .finally(() => { process.stderr.write = quiet; });
  assert.equal(methods("sendTransaction").length, 2, "the whole bundle, then its head; the tail was never sent");
  assert.equal(result.halt, "not-sent");
  assert.ok(result.landed.length > 0 && result.landed.length < steps.length);
  assert.equal(result.latest, undefined, "no snapshot older than the landing was used");
  assert.equal(result.seenSlot, result.slot);
});

// Last: its 429 leaves a 5-second shared cooldown behind.
test("review-2 N2: a turn ending gets no attempt after its send-by time, even with a 429 cooldown pending", async () => {
  let sends = 0;
  const fixture = playingMatch(294n, call => {
    if (call.method !== "sendTransaction") return undefined;
    if (++sends === 1) return new Response("Too many requests", { status: 429, headers: { "retry-after": "5" } });
    chain.states.set(fixture.match.address.toBase58(), Buffer.from(wasm.simAdvance(stateOf(fixture.match), now() + 10n)));
    return undefined;
  });
  const sendBy = sendByOf(fixture.snapshot.state);
  assert.ok(sendBy > Date.now() && sendBy - Date.now() <= 1_000, "294 s into the round: one second left");
  const result = await sendPlan({ ...agentTurn(fixture, fixture.agent), sendBy }, [{ order: END, why: null }],
    wasm.moveCounter(fixture.snapshot.state, 0));
  assert.equal(sends, 1, "the retry would have come after the cooldown, past the send-by time");
  assert.equal(result.halt, "turn-over");
  assert.ok(result.stopped instanceof NotSubmitted && result.stopped.problem === "send-by", String(result.stopped));
  assert.equal(matchHeader(stateOf(fixture.match)).round, 1);
  // A copy that may already have reached a node is decided by its signature, not by the send-by time.
  const lost = playingMatch(10n, call => call.method !== "sendTransaction" ? undefined : (land(String(call.params[0])), httpStatus(503)));
  const receipt = await send([ix.advance(lost.match)], 200_000, Date.now() + 8_000, undefined, Date.now() + 5_200);
  assert.ok(receipt.slot > 10);
});
