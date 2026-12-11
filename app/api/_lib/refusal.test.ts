import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair, VersionedTransaction } from "@solana/web3.js";
import idl from "../../idl/realms.json" with { type: "json" };
import * as wasm from "../../wasm/node/oathlands.js";

process.env.PROGRAM_ID ??= "Hv4RYJm87qQbCvKkXm4CeJMbCwzfnoL6ebF6MmJ9nu3Z";
process.env.SOLANA_RPC_URL = "http://rpc.test";
const payer = Keypair.generate();
process.env.RELAY_FEE_PAYER = JSON.stringify([...payer.secretKey]);

const { act, agentView } = await import("./agent.ts");
const { chooseStep, phrase } = await import("./fallback.ts");
const { setLogSink } = await import("./log.ts");
const { ix, matchAddress } = await import("./program.ts");
const { localMetrics } = await import("./rpc.ts");

type Rpc = { method: string; params: unknown[] };
const calls: Rpc[] = [];
const hash = Keypair.generate().publicKey.toBase58();
const disc = Buffer.from(idl.accounts[0].discriminator);
let submissionUnavailable = false;
let failConfirmation = false;
let failRead = false;
let accountState: Buffer = Buffer.alloc(0);

function account(slot: number) {
  const data = Buffer.concat([disc, accountState]);
  return {
    context: { slot },
    value: {
      executable: false,
      owner: process.env.PROGRAM_ID,
      lamports: 1,
      data: [data.toString("base64"), "base64"],
      rentEpoch: 0,
    },
  };
}

function applySubmitted(wire: unknown) {
  const { message } = VersionedTransaction.deserialize(Buffer.from(String(wire), "base64"));
  const ixs = message.compiledInstructions;
  const memo = Buffer.from(ixs.at(-1)!.data).toString();
  const steps = JSON.parse(wasm.memoDecode(memo)).steps;
  assert.equal(ixs.length, steps.length + 2, "one on-chain instruction per memo step");
  const expected = wasm.moveCounter(accountState, 0);
  for (const [i, { order }] of steps.entries()) {
    const instruction = ixs[i + 1];
    const authority = message.staticAccountKeys[instruction.accountKeyIndexes[1]];
    assert.equal(wasm.signerSeat(accountState, authority.toBytes()), 0);
    const actual = ix.order(matchAddress(Buffer.alloc(16, 4)), authority, order.order, order.why, expected + i, null);
    assert.deepEqual(Buffer.from(instruction.data), actual.data, "the signed order and move guard match the replay");
  }
  accountState = Buffer.from(wasm.replayApply(accountState, memo, now(), new Uint8Array()));
  return hash;
}

globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
  const call = JSON.parse(String(init?.body)) as Rpc & { id: string };
  calls.push(call);
  if (submissionUnavailable && call.method === "sendTransaction") {
    applySubmitted(call.params[0]);
    return new Response("gateway unavailable", { status: 503 });
  }
  if (failConfirmation && call.method === "getSignatureStatuses") throw new Error("status unavailable");
  if (failRead && call.method === "getAccountInfo") throw new Error("snapshot unavailable");
  let result: unknown;
  switch (call.method) {
    case "getLatestBlockhash": result = { context: { slot: 1 }, value: { blockhash: hash, lastValidBlockHeight: 1_000 } }; break;
    case "sendTransaction": result = applySubmitted(call.params[0]); break;
    case "getSignatureStatuses":
      result = { context: { slot: 30 }, value: [{ slot: 30, confirmations: 10, err: null, confirmationStatus: "confirmed" }] };
      break;
    case "getAccountInfo": result = account(30); break;
    default: throw new Error(`unexpected RPC ${call.method}`);
  }
  return Response.json({ jsonrpc: "2.0", id: call.id, result });
}) as typeof fetch;

const now = () => BigInt(Math.floor(Date.now() / 1_000));

function silence(state: Uint8Array) {
  const copy = Buffer.alloc(state.length);
  copy.set(state);
  copy.fill(0, 48, 80);
  return copy;
}

function playingMatch() {
  const agent = Keypair.generate();
  let state = wasm.simNew(
    JSON.stringify({ seats: 3, agents: 1, length: "skirmish" }),
    payer.publicKey.toBytes(),
    now(),
  );
  state = wasm.simJoin(state, agent.publicKey.toBytes(), "Byte Scout", now());
  state = wasm.simPickRealm(state, 0, 3);
  state = wasm.simStart(state, new Uint8Array(32).fill(9), now());
  const match = matchAddress(Buffer.alloc(16, 4));
  const snapshot: { state: Buffer; slot: number } = {
    state: silence(state),
    slot: 7,
  };
  return {
    match,
    authority: agent,
    snapshot,
    seat: 0,
  };
}

function orderOf(
  state: Buffer,
  action: string,
  params: Record<string, unknown>,
) {
  const parsed = JSON.parse(
    wasm.parseAction(state, 0, action, JSON.stringify(params)),
  ) as { order?: unknown; error?: string };
  if (!parsed.order) throw new Error(parsed.error ?? "no order");
  return JSON.stringify(parsed.order);
}

function apply(state: Buffer, action: string, params: Record<string, unknown>) {
  return silence(
    Buffer.from(wasm.simApply(state, 0, orderOf(state, action, params), now())),
  );
}

async function counted<T>(work: () => Promise<T>) {
  calls.length = 0;
  const metrics = { calls: 0, submitted: 0, rateLimited: 0 };
  const result = await localMetrics.run(metrics, work);
  return {
    result,
    calls: metrics.calls,
    sent: calls.filter((call) => call.method === "sendTransaction").length,
  };
}

function payload(result: { payload: object }) {
  return result.payload as {
    error?: string | null;
    carriedOut?: { action: string }[];
    you: { turnEnded: boolean };
  };
}

test("a refused order is answered by the advisers' next step", async () => {
  const lines: string[] = [];
  const restore = setLogSink((line) => lines.push(line));
  try {
    const ctx = playingMatch();
    const view = agentView(ctx.match, ctx.snapshot, 0);
    const choice = chooseStep("move", { army: "40", to: "A1" }, view);
    assert.ok(typeof choice === "object");
    assert.notEqual(choice.action, "end_turn");
    accountState = ctx.snapshot.state;
    const refused = JSON.parse(
      wasm.parseAction(
        ctx.snapshot.state,
        0,
        "move",
        JSON.stringify({ army: "40", to: "A1" }),
      ),
    ) as { error?: string };
    const { result, sent } = await counted(() =>
      act(ctx, "move", { army: "40", to: "A1" }, Date.now() + 3_600),
    );
    const body = payload(result);
    assert.equal(result.payload.moveNumber, 1);
    assert.equal(sent, 1);
    assert.match(body.error ?? "", /^Refused: /);
    assert.match(body.error ?? "", /Your advisers acted instead:/);
    assert.match(
      body.error ?? "",
      /Do not send the refused action again this round/,
    );
    assert.match(body.error ?? "", new RegExp(refused.error ?? "missing"));
    assert.equal(body.carriedOut?.[0]?.action, choice.action);
    assert.equal(JSON.parse(lines.at(-1) ?? "{}").instead, phrase(choice));
  } finally {
    setLogSink(restore);
  }
});

function exhaust(state: Buffer) {
  let current = state;
  for (let i = 0; i < 12; i++) {
    const view = agentView(
      matchAddress(Buffer.alloc(16, 4)),
      { state: current, slot: 7 },
      0,
    );
    const choice = chooseStep("move", { army: "40", to: "A1" }, view);
    if (choice === "end" || choice === "hold") return current;
    current = apply(current, choice.action, choice.params);
  }
  throw new Error("the plan did not run out");
}

test("a refused action with nothing left ends the turn", async () => {
  const ctx = playingMatch();
  ctx.snapshot.state = exhaust(ctx.snapshot.state);
  const view = agentView(ctx.match, ctx.snapshot, 0);
  const plan = (
    view.counsel as { plan: { action?: string; grave?: boolean }[] }
  ).plan;
  assert.ok(
    plan.every(
      (step) =>
        step.grave || step.action === "end_turn" || step.action === "wait",
    ),
  );
  assert.equal(chooseStep("move", { army: "40", to: "A1" }, view), "end");
  accountState = ctx.snapshot.state;
  const { result, sent } = await counted(() =>
    act(ctx, "move", { army: "40", to: "A1" }, Date.now() + 9_000),
  );
  const body = payload(result);
  assert.equal(sent, 1);
  assert.equal(body.you.turnEnded, true);
  assert.equal(body.carriedOut?.[0]?.action, "end_turn");
  assert.match(body.error ?? "", /ended your turn/);
});

test("a refused call after the turn has ended holds like wait", async () => {
  const ctx = playingMatch();
  ctx.snapshot.state = apply(ctx.snapshot.state, "end_turn", {});
  accountState = ctx.snapshot.state;
  const started = Date.now();
  const {
    result,
    calls: rpcCalls,
    sent,
  } = await counted(() =>
    act(ctx, "research", { track: "coin" }, Date.now() + 9_000),
  );
  const body = payload(result);
  assert.equal(sent, 0);
  assert.equal(rpcCalls > 0, true);
  assert.ok(Date.now() - started > 800, "the call returned without holding");
  assert.match(body.error ?? "", /waited for the next round/);
  assert.match(body.error ?? "", /Call wait/);
  assert.equal(body.carriedOut?.[0]?.action, "wait");
});

test("strict keeps the plain refusal", async () => {
  const ctx = playingMatch();
  const plain = await counted(() =>
    act(
      ctx,
      "move",
      { army: "40", to: "A1", strict: true },
      Date.now() + 9_000,
    ),
  );
  const yes = await counted(() =>
    act(
      ctx,
      "move",
      { army: "40", to: "A1", strict: "yes" },
      Date.now() + 9_000,
    ),
  );
  for (const run of [plain, yes]) {
    assert.equal(run.calls, 0);
    assert.equal(run.sent, 0);
    const body = payload(run.result);
    assert.equal(body.carriedOut, undefined);
    assert.doesNotMatch(body.error ?? "", /Refused:|advisers/);
  }
  assert.equal(payload(plain.result).error, payload(yes.result).error);
});

test("a stale move number does not fall back", async () => {
  const ctx = playingMatch();
  const {
    result,
    calls: rpcCalls,
    sent,
  } = await counted(() =>
    act(
      ctx,
      "move",
      { army: "0", to: "A1", moveNumber: "99" },
      Date.now() + 9_000,
    ),
  );
  const body = payload(result);
  assert.equal(rpcCalls, 0);
  assert.equal(sent, 0);
  assert.equal(
    body.error,
    "That move number is stale. Call GET /api/state and choose a fresh action.",
  );
  assert.equal(body.you.turnEnded, false);
  assert.equal(body.carriedOut, undefined);
});

test("too little time left returns the plain refusal", async () => {
  const ctx = playingMatch();
  const { result, calls: rpcCalls } = await counted(() =>
    act(ctx, "move", { army: "40", to: "A1" }, Date.now() + 500),
  );
  const body = payload(result);
  assert.match(body.error ?? "", /Call follow_counsel now\. Do not send this action again this round\.$/);
  assert.equal(rpcCalls, 0);
  assert.doesNotMatch(body.error ?? "", /Refused:|advisers/);
  assert.equal(body.carriedOut, undefined);
});

test("a track the realm cannot pay for says how much lore it still needs", () => {
  const ctx = playingMatch();
  const view = agentView(ctx.match, ctx.snapshot, 0);
  const lore = (view.you as { stock: { lore: number } }).stock.lore;
  const research = (
    view.council as {
      research: {
        affordable: boolean;
        cost: number;
        cannotAfford?: string;
      }[];
    }
  ).research;
  const short = research.filter(
    (tech) => tech.affordable === false && tech.cost > lore,
  );
  assert.ok(short.length > 0);
  for (const tech of short)
    assert.equal(tech.cannotAfford, `need ${tech.cost - lore} more lore`);
  for (const tech of research) {
    if (tech.affordable !== false || tech.cost <= lore)
      assert.equal(tech.cannotAfford, undefined);
  }
});

test("end_turn spends at most one routine order in the same confirmed transaction", async () => {
  for (const [hold, budget, moves] of [[false, 6_000, 2], [true, 6_000, 1], [false, 3_600, 1]] as const) {
    const ctx = playingMatch();
    accountState = ctx.snapshot.state;
    const { result, sent } = await counted(() => act(ctx, "end_turn", { hold, round: 1, moveNumber: 0 }, Date.now() + budget));
    assert.equal(sent, 1);
    assert.equal(result.payload.error, null);
    assert.equal(result.payload.you?.turnEnded, true);
    assert.equal(result.payload.moveNumber, moves);
    assert.equal(payload(result).carriedOut?.length ?? 0, moves - 1);
  }
});

test("an ambiguous adviser submission or a missed post-confirm read never sends a second order", async () => {
  for (const confirmed of [false, true]) {
    const ctx = playingMatch();
    accountState = ctx.snapshot.state;
    failConfirmation = !confirmed;
    failRead = confirmed;
    try {
      const { result, sent } = await counted(() => act(ctx, "move", { army: 40 }, Date.now() + 4_500));
      assert.equal(sent, 1);
      assert.equal(payload(result).carriedOut?.length ?? 0, confirmed ? 1 : 0);
      assert.match(result.payload.error ?? "", /Call GET \/api\/state/);
      assert.doesNotMatch(result.payload.error ?? "", /try again|retry/i);
    } finally {
      failConfirmation = failRead = false;
    }
  }
});

test("stale inputs take precedence over a bad order or automatic spending", async () => {
  const ctx = playingMatch();
  for (const action of ["move", "end_turn", "follow_counsel"]) {
    for (const params of [{ round: 99 }, { moveNumber: 99 }]) {
      const { calls, result } = await counted(() => act(ctx, action, params, Date.now() + 5_000));
      assert.equal(calls, 0);
      assert.match(result.payload.error ?? "", /Call GET \/api\/state and choose a fresh action/);
    }
  }
});

test("a lost submission response checks its signature without transmitting the order again", async () => {
  const ctx = playingMatch();
  accountState = ctx.snapshot.state;
  submissionUnavailable = true;
  try {
    const { result, sent } = await counted(() => act(ctx, "end_turn", { hold: true }, Date.now() + 6_000));
    assert.equal(sent, 1);
    assert.equal(result.payload.you?.turnEnded, true);
  } finally {
    submissionUnavailable = false;
  }
});
