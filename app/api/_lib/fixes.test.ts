import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair, LAMPORTS_PER_SOL } from "@solana/web3.js";
import * as wasm from "../../wasm/node/oathlands.js";

process.env.PROGRAM_ID ??= "Hv4RYJm87qQbCvKkXm4CeJMbCwzfnoL6ebF6MmJ9nu3Z";
process.env.SOLANA_RPC_URL = "http://rpc.test";
const payer = Keypair.generate();
process.env.RELAY_FEE_PAYER = JSON.stringify([...payer.secretKey]);

const { act, agentView } = await import("./agent.ts");
const { crank } = await import("./crank.ts");
const { HttpError, parseBody } = await import("./http.ts");
const { actionParams, cleanCallsign, lobbyOptions, RuleError, staleMove, staleRound } =
  await import("./input.ts");
const { STEWARD } = await import("./agent-view.ts");
const { checkCreateLimits, checkCreateRate, openCount } =
  await import("./limits.ts");
const { setLogSink } = await import("./log.ts");
const { ix, matchAddress } = await import("./program.ts");
const { localMetrics } = await import("./rpc.ts");
const { rulesOf } = await import("./replay.ts");
const { memoText, step } = await import("./memo.ts");

type Rpc = { method: string; params: unknown[] };
let answer: (call: Rpc) => unknown = () => {
  throw new Error("unexpected RPC call");
};
globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
  const call = JSON.parse(String(init?.body)) as Rpc & { id: string };
  return new Response(
    JSON.stringify({ jsonrpc: "2.0", id: call.id, result: answer(call) }),
    {
      headers: { "content-type": "application/json" },
    },
  );
}) as typeof fetch;

/** Runs `work` and counts the RPC calls it made. */
async function counted<T>(work: () => Promise<T>) {
  const metrics = { calls: 0, submitted: 0, rateLimited: 0 };
  const result = await localMetrics.run(metrics, work);
  return { result, calls: metrics.calls };
}

const request = (ip: string) =>
  ({ headers: {}, socket: { remoteAddress: ip } }) as never;
const now = () => BigInt(Math.floor(Date.now() / 1_000));

function playingMatch(round: number) {
  const agent = Keypair.generate();
  let state = wasm.simNew(
    JSON.stringify({ seats: 3, agents: 1, length: "skirmish" }),
    payer.publicKey.toBytes(),
    now(),
  );
  state = wasm.simJoin(state, agent.publicKey.toBytes(), "Byte Scout", now());
  state = wasm.simPickRealm(state, 0, 3);
  state = wasm.simStart(state, new Uint8Array(32).fill(9), now());
  for (let r = 1; r < round; r++)
    state = wasm.simAdvance(state, now() + 300n * BigInt(r));
  const match = matchAddress(Buffer.alloc(16, round));
  // No creator: the crank every reply runs first has no house bots to play, so these tests make no RPC call.
  const snapshot = { state: Buffer.from(state).fill(0, 48, 80), slot: 7 };
  return { match, authority: agent, snapshot, seat: 0 };
}

const lobbyCases: [
    Record<string, unknown>,
    Partial<ReturnType<typeof lobbyOptions>>,
  ][] = [
    [{ mode: "teams of 3" }, { team_size: 3, seats_total: 6 }],
    [{ mode: "teams of 4" }, { team_size: 4, seats_total: 8 }],
    [{ mode: "teams of 2", seats: 5 }, { seats_total: 6 }],
    [{ mode: "teams of 2", seats: 3 }, { seats_total: 4 }],
    [{ bots: false }, { seats_total: 4, agents_required: 4, bots_fill: false }],
    [
      { bots: false, agents: 1 },
      { bots_fill: true, agents_required: 1 },
    ],
    [
      { bots: false, agents: 3, seats: 6 },
      { seats_total: 3, agents_required: 3, bots_fill: false },
    ],
    [
      { agents: 8, seats: 2 },
      { seats_total: 2, agents_required: 2 },
    ],
    [
      { map: "small", seats: 8 },
      { map_size: 1, seats_total: 8 },
    ],
    [
      { mode: "teams of 2", bots: false, agents: 5, seats: 8 },
      { seats_total: 4, agents_required: 4, bots_fill: false },
    ],
  ];

test("C1: any lobby the form allows becomes one the rules can play", () => {
  for (const [input, expected] of lobbyCases) {
    const cfg = lobbyOptions(input);
    for (const [key, value] of Object.entries(expected))
      assert.equal(cfg[key as keyof typeof cfg], value, JSON.stringify(input));
    const state = wasm.simNew(
      JSON.stringify({
        mode: cfg.mode ? "banners" : "crown",
        teamSize: cfg.team_size,
        seats: cfg.seats_total,
        agents: cfg.agents_required,
        bots: cfg.bots_fill,
        map:
          cfg.map_size === 255
            ? "auto"
            : ["small", "standard", "large"][cfg.map_size],
        rounds: cfg.rounds_total,
      }),
      payer.publicKey.toBytes(),
      0n,
    );
    assert.ok(state.length > 0, `the engine accepts ${JSON.stringify(input)}`);
  }
  assert.throws(() => lobbyOptions({ map: "huge" }), RuleError);
  assert.equal(
    lobbyOptions({ seats: "{{seats}}", length: "{{length}}" }).seats_total,
    4,
    "unfilled placeholders are defaults",
  );
});

test("C3/P1: action parameters accept numbers and booleans and skip nulls and unfilled placeholders", () => {
  assert.deepEqual(
    {
      ...actionParams({
        count: 2,
        share: "half",
        rounds: null,
        why: "x",
        round: "3",
        realm: "{{realm}}",
        army: true,
      }),
    },
    { count: "2", share: "half", army: "true" },
  );
  assert.throws(
    () => actionParams({ army: { id: 1 } }),
    /army parameter must be a short piece of text/,
  );
  assert.throws(() => actionParams({ to: "x".repeat(129) }), RuleError);
  assert.throws(() => actionParams({ count: Number.NaN }), RuleError);
});

test("C4: any non-empty body is read as JSON, whatever its content type", () => {
  assert.deepEqual(parseBody(Buffer.from('{"why":"x"}')), { why: "x" });
  assert.deepEqual(parseBody(Buffer.from("  ")), {});
  assert.deepEqual(parseBody(Buffer.from("null")), {});
  for (const bad of ["[1]", "3", "{not json", '"text"']) {
    assert.throws(
      () => parseBody(Buffer.from(bad)),
      (error: unknown) => error instanceof HttpError && error.status === 400,
      bad,
    );
  }
  assert.throws(() => parseBody(Buffer.from([0xff, 0xfe])), /UTF-8/);
});

test("callsigns keep every printable character and stop at 24 bytes on a character boundary", () => {
  assert.equal(cleanCallsign("byte · kestrel ✨"), "byte · kestrel ✨");
  assert.equal(Buffer.byteLength(cleanCallsign("界".repeat(10))), 24);
  assert.equal(cleanCallsign("x".repeat(22) + "🦉"), "x".repeat(22));
  assert.equal(cleanCallsign("\n\t"), "Wanderer");
  assert.equal(cleanCallsign("{{callsign}}"), "Wanderer");
  const callsign = cleanCallsign("byte · kestrel ✨");
  assert.ok(
    wasm.simJoin(
      wasm.simNew("{}", payer.publicKey.toBytes(), 0n),
      new Uint8Array(32).fill(4),
      callsign,
      0n,
    ).length,
  );
});

test("12: an end_turn meant for an earlier round is refused without a transaction, and guards are read leniently", async () => {
  const lines: string[] = [];
  const restore = setLogSink((line) => lines.push(line));
  try {
    const ctx = playingMatch(2);
    const { result, calls } = await counted(() =>
      act(ctx, "end_turn", { round: "1" }, Date.now() + 9_000),
    );
    assert.equal(calls, 0, "no RPC call, so no transaction");
    assert.equal(
      (result.payload as { error: string }).error,
      "It is round 2, not round 1. Nothing was done.",
    );
    assert.equal(result.payload.you?.turnEnded, false);
    for (const absent of ["{{round}}", "two", true, {}, [2], null, "", 2, "Round 2", "2.0", " 2 "])
      assert.equal(staleRound(absent, 2), null, JSON.stringify(absent));
    assert.equal(staleRound("Round 1", 2), 1);
    assert.equal(staleRound(1.5, 2), 1);
    assert.equal(staleRound(-1, 1), -1, "a negative round is never the current one");
    assert.equal(staleMove("move #3", 3), null);
    assert.equal(staleMove("4294967296", 3), 4294967296);
    const logged = JSON.parse(lines.at(-1)!);
    assert.deepEqual(logged, {
      service: "oathlands-relay",
      event: "action-refused",
      matchId: ctx.match.text,
      seat: 0,
      action: "end_turn",
      round: 2,
      refusal: "It is round 2, not round 1. Nothing was done.",
    });
  } finally {
    setLogSink(restore);
  }
});

test("23: every refused action leaves one log line without keys", async () => {
  const lines: string[] = [];
  const restore = setLogSink((line) => lines.push(line));
  try {
    const ctx = playingMatch(1);
    const { calls } = await counted(async () => {
      await act(ctx, "fly", {}, Date.now() + 9_000);
      await act(
        ctx,
        "move",
        { army: "40", to: "A1", strict: true },
        Date.now() + 9_000,
      );
    });
    assert.equal(calls, 0);
    assert.equal(lines.length, 2);
    const [unknown, bad] = lines.map((line) => JSON.parse(line));
    assert.match(unknown.refusal, /^This action is unknown;.* Nothing was done\. If your next call also does nothing/);
    assert.equal(bad.action, "move");
    assert.match(bad.refusal, /^You have no army 40; armies\[\] lists your army ids\. Nothing was done\.$/);
    for (const line of lines)
      assert.ok(
        !line.includes(ctx.authority.publicKey.toBase58()) &&
          !line.includes("apiKey"),
      );
  } finally {
    setLogSink(restore);
  }
});

test("an abdicated agent's key is told plainly that it no longer gives orders", async () => {
  const ctx = playingMatch(1);
  const seat = 200;
  ctx.snapshot.state[seat + 58] = 2;
  ctx.snapshot.state[seat + 59] = 2;
  for (const action of ["research", "wait", "follow_counsel", "end_turn"]) {
    const { result, calls } = await counted(() => act(ctx, action, {}, Date.now() + 9_000));
    assert.equal(calls, 0);
    assert.equal(result.payload.error, STEWARD);
    assert.equal(result.payload.next, STEWARD);
    assert.equal(result.payload.you?.status, "defeat");
  }
});

test("C6: the relay leaves a lobby alone until the agents pick or 90 seconds pass", async () => {
  const agent = Keypair.generate();
  let state = wasm.simNew(
    JSON.stringify({ seats: 4, agents: 1 }),
    payer.publicKey.toBytes(),
    now(),
  );
  state = wasm.simJoin(state, agent.publicKey.toBytes(), "Byte", now());
  assert.equal(
    wasm.canStart(state, now() + 30n),
    true,
    "the program would already start it",
  );
  assert.equal(wasm.lobbyReady(state, now() + 30n), false);
  assert.equal(wasm.lobbyReady(state, now() + 90n), true);
  const view = agentView(
    matchAddress(Buffer.alloc(16, 1)),
    { state: Buffer.from(state), slot: 1 },
    0,
  );
  assert.ok((view.lobby as { startsInSeconds: number }).startsInSeconds >= 89);
  const snapshot = { state: Buffer.from(state), slot: 3 };
  const { result, calls } = await counted(() =>
    crank(matchAddress(Buffer.alloc(16, 2)), snapshot, Date.now() + 5_000),
  );
  assert.equal(calls, 0, "no start transaction");
  assert.equal(result, snapshot);
  assert.equal(wasm.lobbyReady(wasm.simPickRealm(state, 0, 1), now()), true);
});

function header(phase: number, touchedAt: bigint) {
  const data = Buffer.alloc(208);
  Buffer.from([235, 36, 243, 39, 81, 16, 144, 87]).copy(data);
  data.writeBigInt64LE(touchedAt, 8);
  data[8 + 183] = 1;
  data[8 + 184] = phase;
  return data;
}

function listing(rows: Buffer[]) {
  return rows.map((data) => ({
    pubkey: Keypair.generate().publicKey.toBase58(),
    account: {
      data: [data.toString("base64"), "base64"],
      executable: false,
      lamports: 1,
      owner: process.env.PROGRAM_ID,
      rentEpoch: 0,
      space: data.length,
    },
  }));
}

test("C5: matches are created only above the balance floor, under the open-match cap and the per-IP rate", async () => {
  // The cap is 120 by default; 24 here keeps the listing small. Open means unfinished and touched in 30 minutes.
  const cap = process.env.RELAY_MAX_OPEN_MATCHES;
  process.env.RELAY_MAX_OPEN_MATCHES = "24";
  try {
    let balance = 0.5 * LAMPORTS_PER_SOL;
    const open = [...Array(23)].map(() => header(2, now() - 60n));
    const old = [header(2, now() - 31n * 60n), header(3, now() - 60n)];
    answer = (call) =>
      call.method === "getBalance"
        ? { context: { slot: 1 }, value: balance }
        : listing([...open, ...old]);
    await assert.rejects(
      checkCreateLimits(request("10.0.0.1"), "seats", Date.now() + 5_000),
      (error: unknown) =>
        error instanceof HttpError &&
        error.status === 503 &&
        /below 1 SOL/.test(error.message),
    );
    balance = 5 * LAMPORTS_PER_SOL;
    (await checkCreateLimits(request("10.0.0.1"), "seats", Date.now() + 5_000)).created();
    await assert.rejects(
      checkCreateLimits(request("10.0.0.2"), "seats", Date.now() + 5_000),
      (error: unknown) =>
        error instanceof HttpError &&
        error.status === 503 &&
        /already runs 24 open matches/.test(error.message),
      "23 open in the listing, stale and finished ones left out, plus the one just created",
    );
    assert.equal(
      openCount(0, Date.now() + 1),
      0,
      "a newer listing already includes it",
    );
  } finally {
    if (cap === undefined) delete process.env.RELAY_MAX_OPEN_MATCHES;
    else process.env.RELAY_MAX_OPEN_MATCHES = cap;
  }
  for (let i = 0; i < 6; i++) checkCreateRate(request("10.0.0.9"), "demo");
  assert.throws(
    () => checkCreateRate(request("10.0.0.9"), "demo"),
    (error: unknown) => error instanceof HttpError && error.status === 429,
  );
  checkCreateRate(request("10.0.0.10"), "demo");
});

test("26: create memos carry the rules version, and a log from earlier rules is named as such", () => {
  const create = memoText(0, [step.create(lobbyOptions({}), payer.publicKey)]);
  assert.equal(wasm.memoRulesVersion(create), wasm.rulesVersion());
  const entry = (memo: string) => ({
    signature: "s",
    slot: 1,
    time: 1,
    blockTime: 1,
    memo,
  });
  assert.deepEqual(rulesOf([entry(create)]), {
    rulesVersion: wasm.rulesVersion(),
    notice: null,
  });
  const old = JSON.parse(wasm.memoDecode(create));
  delete old.steps[0].create.rulesVersion;
  const v1 = wasm.memoEncode(JSON.stringify(old));
  const { rulesVersion, notice } = rulesOf([entry(v1)]);
  assert.equal(rulesVersion, 1);
  assert.match(notice ?? "", /played under earlier rules.*cannot be replayed/);
  assert.deepEqual(rulesOf([entry(memoText(1, [step.start()]))]), {
    rulesVersion: null,
    notice: null,
  });
  assert.ok(
    ix.create(matchAddress(Buffer.alloc(16, 3)), lobbyOptions({})).data.length >
      0,
  );
});

test("agent refusals name the required track and the other realm", async () => {
  const ctx = playingMatch(1);
  const view = agentView(ctx.match, ctx.snapshot, 0);
  const capital = (view.cities as { tile: string }[])[0];
  const walls = await act(ctx, "build", { what: "walls", tile: capital.tile, strict: true }, Date.now() + 9_000);
  assert.match(walls.payload.error ?? "", /^Requires crown level 2 \(council\.research/);
  const rival = view.realms!.find(row => row.seat === 2)!;
  const war = await act(ctx, "declare_war", { realm: rival.realm, strict: true }, Date.now() + 9_000);
  assert.ok(war.payload.error?.includes(`yet to meet ${rival.realm}`), war.payload.error ?? "");
});
