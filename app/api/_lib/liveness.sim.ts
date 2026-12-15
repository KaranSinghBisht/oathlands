/**
 * Test harness for liveness.test.ts: the real rules (app/wasm/node) against a simulated chain that applies each
 * signed transaction's replay memo, checks the signer and move guard, refuses what the program would refuse and can
 * inject RPC faults or slow confirmation. A virtual clock (node:test mock timers) runs the relay's confirmation delays,
 * holds and the 5-minute round clock in milliseconds. Bots are played by the relay's own crank, as in production.
 * Importing this module sets the relay's environment and enables the clock, so import it before any relay module.
 */
import { syncBuiltinESMExports } from "node:module";
import { mock } from "node:test";
import { BorshCoder, type Idl } from "@coral-xyz/anchor";
import { Keypair, PublicKey, VersionedTransaction, type MessageCompiledInstruction } from "@solana/web3.js";
import bs58 from "bs58";
import idl from "../../idl/realms.json" with { type: "json" };
import wasm from "../../wasm/node/oathlands.js";
import type { Context, Outcome } from "./agent-view.ts";
import type { Params } from "./http.ts";
import type { Order } from "./program.ts";

mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_767_000_000_000 });
syncBuiltinESMExports();
process.env.PROGRAM_ID ??= "Hv4RYJm87qQbCvKkXm4CeJMbCwzfnoL6ebF6MmJ9nu3Z";
process.env.SOLANA_RPC_URL = "http://rpc.test";
export const key = (n: number) => Keypair.fromSeed(Uint8Array.from({ length: 32 }, (_, i) => (i * 7 + n) & 255));
export const payer = key(1);
process.env.RELAY_FEE_PAYER = JSON.stringify([...payer.secretKey]);

export const { act } = await import("./agent.ts");
export const { decisionsRaised, getState, nextCall } = await import("./agent-view.ts");
export const { crank } = await import("./crank.ts");
export const { phrase } = await import("./fallback.ts");
export const { actionParams } = await import("./input.ts");
export const { setLogSink } = await import("./log.ts");
export const { ix, matchAddress } = await import("./program.ts");
const { resetStrikes } = await import("./strikes.ts");

export type Rand = { (): number; int(n: number): number; pick<T>(items: readonly T[]): T; chance(p: number): boolean };
export function rng(seed: number): Rand {
  let a = seed >>> 0;
  const next = (() => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  }) as Rand;
  next.int = n => Math.floor(next() * n);
  next.pick = items => items[next.int(items.length)];
  next.chance = p => next() < p;
  return next;
}

export type Fault = "none" | "lost" | "noStatus" | "noRead" | "dropped";
export type OrderStep = { seat: number; steward: boolean; order: Order };
/** `round`: the round of the state the transaction applied to, once it landed. */
export type Sub = { sig: string; agent: boolean; orders: OrderStep[]; picks: number[]; landed: boolean; refusal?: string;
  fault: Fault; round?: number };
export type Refusal = { code: number; name: string; index: number; sentence?: string };
export type Reply = { result: unknown } | { error: object } | { status: number };
export type Landing = { keys: PublicKey[]; program: MessageCompiledInstruction[]; memo: string; steps: Record<string, OrderStep>[] };
export type Pending = Landing & { sig: string; sub: Sub; due: number };

export const MATCH = matchAddress(Buffer.alloc(16, 4));
export const AGENT = key(2);
export const RIVAL = key(3);
export const HASH = key(4).publicKey.toBase58();
export const coder = new BorshCoder(idl as Idl);
export const chain = {
  state: Buffer.alloc(0) as Buffer, slot: 100, sent: new Set<string>(), landed: new Map<string, number>(),
  subs: [] as Sub[], fault: "none" as Fault, faultSig: "", problems: [] as string[], largest: 0,
  latency: 0, pending: [] as Pending[], failed: new Map<string, { slot: number; err: object }>(),
  /** Another caller (the stream page) advancing a ready round every 2 s while a call is in flight. */
  outsider: false, outsiderAt: 0,
  bySig: new Map<string, Sub[]>(), rpc: 0,
};
export const nowSec = () => BigInt(Math.floor(Date.now() / 1_000));

export function refusalReply(r: Refusal): Reply {
  const logs = ["Program log: Instruction: Order", ...(r.sentence ? [`Program log: ${r.sentence}`] : []),
    `Program log: AnchorError occurred. Error Code: ${r.name}. Error Number: ${r.code}. Error Message: ${r.name}.`];
  return { error: { code: -32002, message: `Transaction simulation failed: Error processing Instruction ${r.index}: ` +
    `custom program error: 0x${r.code.toString(16)}`,
  data: { err: { InstructionError: [r.index, { Custom: r.code }] }, logs, accounts: null, unitsConsumed: 0 } } };
}

/** The program's signer and move guards, and a check that the signed order is the one the replay memo records. */
export function orderGuard(state: Buffer, step: OrderStep, inst: MessageCompiledInstruction, keys: PublicKey[], index: number): Refusal | null {
  const decoded = coder.instruction.decode(Buffer.from(inst.data));
  const args = decoded?.data as { expected_move: number; steward_seat: number | null; why: string | null } | undefined;
  const authority = keys[inst.accountKeyIndexes[1]];
  if (decoded?.name !== "order" || !args) return { code: 6060, name: "InvalidMatchData", index };
  const signer = step.steward ? authority.equals(payer.publicKey) && args.steward_seat === step.seat
    : args.steward_seat === null && wasm.signerSeat(state, authority.toBytes()) === step.seat;
  if (!signer) return { code: 6061, name: "SeatSignerRequired", index };
  if (args.expected_move !== wasm.moveCounter(state, step.seat)) return { code: 6063, name: "StaleMove", index };
  const signed = ix.order(MATCH, authority, step.order, args.why, args.expected_move, args.steward_seat).data;
  if (!signed.equals(Buffer.from(inst.data))) chain.problems.push("a signed order differs from its replay memo");
  return null;
}

export function land({ keys, program, memo, steps }: Landing): Buffer | Refusal {
  if (program.length !== steps.length) chain.problems.push("instruction and replay memo step counts differ");
  let state = chain.state;
  for (const [i, inst] of program.entries()) {
    const refusal = steps[i]?.order ? orderGuard(state, steps[i].order, inst, keys, i + 1) : null;
    if (refusal) return refusal;
    try {
      const seed = steps[i] && "start" in steps[i] ? new Uint8Array(32).fill(9) : new Uint8Array();
      const applied = wasm.replayStep(state, memo, i, nowSec(), seed);
      state = Buffer.from(applied.state);
      applied.free();
    } catch (error) {
      return { code: 6059, name: "Stock", index: i + 1, sentence: error instanceof Error ? error.message : String(error) };
    }
  }
  return state;
}

export function submitTx(wire: string): Reply {
  const bytes = Buffer.from(wire, "base64");
  const tx = VersionedTransaction.deserialize(bytes);
  if (tx.signatures.length > 1) chain.largest = Math.max(chain.largest, bytes.length);
  const sig = bs58.encode(tx.signatures[0]);
  // An identical resend (after a lost response or a dropped submission) has the same signature and the cluster
  // deduplicates it, so it can land only once: that is safe, and the relay's sender does it on purpose.
  chain.sent.add(sig);
  const ixs = tx.message.compiledInstructions;
  const memo = Buffer.from(ixs.at(-1)!.data).toString();
  const decoded = JSON.parse(wasm.memoDecode(memo)) as { steps?: Record<string, OrderStep>[] };
  if (!decoded.steps) chain.problems.push("a transaction without a replay memo");
  const steps = (decoded.steps ?? []) as (Record<string, OrderStep> & { pick?: { realm: number } })[];
  const sub: Sub = { sig, agent: tx.signatures.length > 1, orders: steps.flatMap(s => s.order ? [s.order] : []),
    picks: steps.flatMap(s => s.pick ? [s.pick.realm] : []), landed: false, fault: "none" };
  chain.subs.push(sub);
  if (sub.agent && chain.fault !== "none" && !chain.faultSig) [chain.faultSig, sub.fault] = [sig, chain.fault];
  if (sub.fault === "dropped") return { result: sig };
  // The cluster deduplicates a signature it already holds: the copy shares the original's fate.
  const copies = chain.bySig.get(sig);
  if (copies && (chain.pending.some(p => p.sig === sig) || chain.landed.has(sig))) {
    copies.push(sub);
    sub.landed = chain.landed.has(sig);
    return { result: sig };
  }
  chain.bySig.set(sig, [sub]);
  const landing: Landing = { keys: tx.message.staticAccountKeys, program: ixs.slice(1, -1), memo, steps };
  const preflight = land(landing);
  if (!Buffer.isBuffer(preflight)) {
    sub.refusal = preflight.sentence ?? preflight.name;
    return refusalReply(preflight);
  }
  if (chain.latency) chain.pending.push({ ...landing, sig, sub, due: Date.now() + chain.latency });
  else commit(sig, sub, preflight);
  return sub.fault === "lost" ? { status: 503 } : { result: sig };
}

export function commit(sig: string, sub: Sub, state: Buffer) {
  const landedIn = chain.state[194];
  chain.state = state;
  chain.landed.set(sig, ++chain.slot);
  for (const copy of chain.bySig.get(sig) ?? [sub]) Object.assign(copy, { landed: true, round: landedIn });
}

/** Slow confirmation: a transaction that passed preflight lands later, against whatever the state is by then. */
export function settlePending() {
  while (chain.pending.length && chain.pending[0].due <= Date.now()) {
    const next = chain.pending.shift()!;
    const outcome = land(next);
    if (Buffer.isBuffer(outcome)) commit(next.sig, next.sub, outcome);
    else {
      next.sub.refusal = `landed with an error: ${outcome.sentence ?? outcome.name}`;
      chain.failed.set(next.sig, { slot: ++chain.slot, err: { InstructionError: [outcome.index, { Custom: outcome.code }] } });
    }
  }
}

export function account(): Reply {
  if (chain.fault === "noRead" && chain.landed.has(chain.faultSig)) throw new TypeError("fetch failed");
  const data = Buffer.concat([Buffer.from(idl.accounts[0].discriminator), chain.state]);
  return { result: { context: { slot: chain.slot }, value: { executable: false, owner: process.env.PROGRAM_ID,
    lamports: 1, data: [data.toString("base64"), "base64"], rentEpoch: 0 } } };
}

export function statuses(sigs: string[]): Reply {
  if (chain.fault === "noStatus" && sigs.includes(chain.faultSig)) throw new TypeError("fetch failed");
  const status = (sig: string) => {
    const failed = chain.failed.get(sig);
    if (failed) return { slot: failed.slot, confirmations: 10, err: failed.err, confirmationStatus: "confirmed" };
    return chain.landed.has(sig) ? { slot: chain.landed.get(sig), confirmations: 10, err: null, confirmationStatus: "confirmed" } : null;
  };
  return { result: { context: { slot: chain.slot }, value: sigs.map(status) } };
}

export function answer(call: { method: string; params: unknown[] }): Reply {
  chain.rpc++;
  settlePending();
  switch (call.method) {
    case "getLatestBlockhash":
      return { result: { context: { slot: chain.slot }, value: { blockhash: HASH, lastValidBlockHeight: 1e9 } } };
    case "sendTransaction": return submitTx(String(call.params[0]));
    case "getSignatureStatuses": return statuses(call.params[0] as string[]);
    case "getAccountInfo": return account();
    case "getTransaction": return { result: null };
    case "simulateTransaction":
      return { result: { context: { slot: chain.slot }, value: { err: null, logs: [], accounts: null, unitsConsumed: 0 } } };
    default:
      chain.problems.push(`unexpected RPC ${call.method}`);
      throw new Error(`unexpected RPC ${call.method}`);
  }
}

// A plain object instead of a Response keeps body reads off stream macrotasks, so virtual time stays exact.
globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
  const call = JSON.parse(String(init?.body)) as { id: string; method: string; params: unknown[] };
  const reply = answer(call);
  const status = "status" in reply ? reply.status : 200;
  const text = status === 200 ? JSON.stringify({ jsonrpc: "2.0", id: call.id, ...reply }) : "gateway unavailable";
  return { ok: status === 200, status, statusText: status === 200 ? "OK" : "Service Unavailable",
    headers: new Headers(), text: async () => text, json: async () => JSON.parse(text) };
}) as unknown as typeof fetch;

export const TICK = 50;
export const flush = () => new Promise(resolve => setImmediate(resolve));

/** The outsider's crank: a round whose clock has run out advances, as another caller's crank would make it. */
function outsiderCrank() {
  if (!chain.outsider || Date.now() < chain.outsiderAt) return;
  chain.outsiderAt = Date.now() + 2_000;
  if (wasm.phase(chain.state) === 2 && wasm.roundReady(chain.state, nowSec())) {
    chain.state = Buffer.from(wasm.simAdvance(chain.state, nowSec()));
    chain.slot++;
  }
}

export async function pump<T>(work: Promise<T>): Promise<{ value?: T; error?: unknown }> {
  let settled: { value?: T; error?: unknown } | undefined;
  work.then(value => { settled = { value }; }, error => { settled = { error }; });
  for (let i = 0; !settled; i++) {
    await flush();
    if (settled) break;
    if (i > 40_000) return { error: new Error("no reply within 2,000 virtual seconds") };
    mock.timers.tick(TICK);
    settlePending();
    outsiderCrank();
  }
  return settled;
}

export async function drain(until: number, settleAll = true, step = TICK) {
  while (Date.now() < until || (settleAll && chain.pending.length)) {
    await flush();
    mock.timers.tick(step);
    settlePending();
  }
  await flush();
}

/** The agent's own thinking time between calls, after background work has drained. */
export const idle = (ms: number) => drain(Date.now() + ms, true, 250);

export type View = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type Call = { action: string; body: Params; budget?: number; fault?: Fault; latency?: number; overlap?: boolean;
  outsider?: boolean };
export type Done = {
  call: Call; before: Buffer; atReturn: Buffer; after: Buffer; outcome?: Outcome; thrown?: unknown;
  subs: Sub[]; problems: string[]; reports: string[]; took: number; budget: number;
};

export const viewOf = (state: Buffer, seat = 0): View => JSON.parse(wasm.agentView(state, seat, nowSec(), MATCH.text));
export const round = (state: Buffer) => state[194];

export async function run(c: Call): Promise<Done> {
  Object.assign(chain, { subs: [], problems: [], fault: c.fault ?? "none", faultSig: "", latency: c.latency ?? 0, rpc: 0,
    outsider: !!c.outsider, outsiderAt: Date.now() });
  const before = chain.state;
  const ctx: Context = { match: MATCH, authority: AGENT, snapshot: { state: before, slot: chain.slot }, seat: 0 };
  const budget = c.budget ?? 9_000;
  const started = Date.now();
  const reports: string[] = [];
  const restoreLog = setLogSink(() => {});
  const write = process.stderr.write;
  process.stderr.write = ((chunk: string | Uint8Array) => reports.push(String(chunk)) > 0) as typeof write;
  try {
    const body = JSON.parse(JSON.stringify(c.body)) as Params;
    const { value, error } = await pump(act(ctx, c.action, body, started + budget));
    const took = Date.now() - started;
    const atReturn = chain.state;
    // A reply that made no RPC call left no background work behind.
    if (chain.rpc || chain.pending.length) await drain(started + budget + 100, !c.overlap);
    return { call: c, before, atReturn, after: chain.state, outcome: value, thrown: error,
      subs: chain.subs, problems: chain.problems, reports, took, budget };
  } finally {
    process.stderr.write = write;
    setLogSink(restoreLog);
    Object.assign(chain, { fault: "none", latency: 0, outsider: false });
  }
}

/** The spectator page polls GET /api/world every 2 s, and each poll cranks the match. */
export async function spectate(seconds: number) {
  for (let left = seconds; left > 0; left -= 2) {
    const snapshot = { state: chain.state, slot: chain.slot };
    const until = Date.now() + 2_950;
    await pump(crank(MATCH, snapshot, until));
    await idle(2_000);
  }
}

export type Cand = { action: string; params: Record<string, string> };
export const END = JSON.stringify({ endTurn: {} });

export function candidates(v: View, r: Rand): Cand[] {
  const out: Cand[] = [];
  for (const s of v.counsel?.plan ?? []) {
    if (!s.grave && s.action !== "wait" && s.action !== "end_turn") out.push({ action: s.action, params: s.params ?? {} });
  }
  for (const c of v.cities ?? []) {
    for (const b of c.canBuild ?? []) out.push({ action: "build", params: { tile: b.tile, what: b.what } });
    for (const u of c.canRecruit ?? []) {
      out.push({ action: "recruit", params: { city: String(c.id), unit: u.unit, count: String(1 + r.int(Math.max(1, u.max))) } });
    }
    // `canUpgrade` is listed whenever a next level exists; only `ready` means it can be taken now.
    if (c.canUpgrade?.ready) out.push({ action: "upgrade_city", params: { city: String(c.id) } });
  }
  for (const a of v.armies ?? []) {
    for (const m of a.moves ?? []) out.push({ action: "move", params: { army: String(a.id), to: m.to, share: r.pick(["all", "half"]) } });
    if (a.canFoundCity) out.push({ action: "found_city", params: { army: String(a.id) } });
  }
  for (const t of v.council?.research ?? []) if (t.affordable) out.push({ action: "research", params: { track: t.track } });
  if (v.council?.nextAge?.ready) out.push({ action: "advance_age", params: {} });
  for (const o of v.realms ?? []) {
    if (o.isYou || !o.met) continue;
    out.push({ action: "propose_treaty", params: { realm: o.realm, kind: r.pick(["truce", "alliance"]), rounds: "3" } });
    out.push({ action: "send_tribute", params: { realm: o.realm, resource: "gold", amount: "1" } });
    if (r.chance(0.3)) out.push({ action: "declare_war", params: { realm: o.realm } });
  }
  for (const o of v.offers ?? []) out.push({ action: "answer_treaty", params: { realm: o.from, answer: r.pick(["accept", "refuse"]) } });
  return out;
}

export const firstOf = (v: View, action: string) => candidates(v, rng(3)).find(c => c.action === action)?.params ?? {};

export function playOne(state: Buffer, seat: number, t: bigint, r: Rand): Buffer {
  const options = candidates(JSON.parse(wasm.agentView(state, seat, t, MATCH.text)), r);
  for (let tries = 0; tries < 8 && options.length; tries++) {
    const [choice] = options.splice(r.int(options.length), 1);
    const parsed = JSON.parse(wasm.parseAction(state, seat, choice.action, JSON.stringify(choice.params)));
    if (!parsed.order || wasm.checkOrder(state, seat, JSON.stringify(parsed.order), t)) continue;
    return Buffer.from(wasm.simApply(state, seat, JSON.stringify(parsed.order), t));
  }
  return state;
}

export const endSeat = (s: Buffer, seat: number, t: bigint) =>
  wasm.checkOrder(s, seat, END, t) ? s : Buffer.from(wasm.simApply(s, seat, END, t));

export function playBots(s: Buffer, t: bigint): Buffer {
  const start = round(s);
  for (const seat of [...wasm.pendingBots(s)]) {
    for (const order of JSON.parse(wasm.botTurn(s, seat, t)) as object[]) {
      if (round(s) !== start) return s;
      const text = JSON.stringify(order);
      if (!wasm.checkOrder(s, seat, text, t)) s = Buffer.from(wasm.simApply(s, seat, text, t));
    }
  }
  return s;
}

export type Shape = { seats: number; agents: number; realm: number; length: string; rounds: number; partial: number;
  ended: boolean; into: number; bots: boolean; rivalEnded: boolean };
export type Scenario = { seed: number; state: Buffer; clock: number; desc: string; agents: number };

export function fullRound(s: Buffer, agents: number, t: bigint, r: Rand): [Buffer, bigint] {
  const start = round(s);
  for (let seat = 0; seat < agents; seat++) {
    for (let k = r.int(5); k > 0; k--) s = playOne(s, seat, t, r);
    s = endSeat(s, seat, t);
  }
  s = playBots(s, t);
  if (round(s) === start && wasm.phase(s) === 2) return [Buffer.from(wasm.simAdvance(s, t + 301n)), t + 301n];
  return [s, t];
}

export function scenario(seed: number, shape: Partial<Shape> = {}): Scenario {
  const r = rng(seed);
  const seats = shape.seats ?? r.pick([2, 3, 4, 4, 5, 6, 8]);
  const agents = shape.agents ?? (seats > 2 && r.chance(0.2) ? 2 : 1);
  const length = shape.length ?? r.pick(["skirmish", "standard", "epic"]);
  const banners = !shape.seats && seats >= 4 && seats % 2 === 0 && r.chance(0.15);
  const map = seats > 6 ? r.pick(["auto", "standard", "large"]) : r.pick(["auto", "small", "standard", "large"]);
  let t = nowSec() + 1n;
  let s: Buffer = Buffer.from(wasm.simNew(JSON.stringify({ seats, agents, length, map, mode: banners ? "banners" : "crown" }),
    payer.publicKey.toBytes(), t));
  const realm = shape.realm ?? r.int(8);
  s = Buffer.from(wasm.simPickRealm(wasm.simJoin(s, AGENT.publicKey.toBytes(), "Byte Scout", t), 0, realm));
  if (agents === 2) s = Buffer.from(wasm.simPickRealm(wasm.simJoin(s, RIVAL.publicKey.toBytes(), "Rival", t), 1, (realm + 1) % 8));
  s = Buffer.from(wasm.simStart(s, Uint8Array.from({ length: 32 }, () => r.int(256)), t));
  const rounds = shape.rounds ?? r.int(Math.min(7, s[193] - 3));
  for (let i = 0; i < rounds && wasm.phase(s) === 2; i++) [s, t] = fullRound(s, agents, t + BigInt(20 + r.int(200)), r);
  const partial = shape.partial ?? r.int(5);
  for (let i = 0; i < partial; i++) s = playOne(s, 0, t, r);
  const ended = shape.ended ?? r.chance(0.12);
  if (ended) s = endSeat(s, 0, t);
  if (shape.bots ?? r.chance(0.5)) s = playBots(s, t);
  if (agents === 2 && (shape.rivalEnded ?? r.chance(0.5))) s = endSeat(s, 1, t);
  const into = shape.into ?? (r.chance(0.7) ? 5 + r.int(200) : r.chance(0.5) ? 280 + r.int(18) : 300 + r.int(30));
  const desc = `seats=${seats} agents=${agents} realm=${realm} ${length} ${map}${banners ? " banners" : ""} ` +
    `round=${round(s)} partial=${partial}${ended ? " ended" : ""} +${into}s into the round`;
  return { seed, state: s, clock: Number(t + BigInt(into)) * 1_000, desc, agents };
}

/**
 * Each loaded state is its own chain: signatures from an earlier run of the same state are not duplicates, and no
 * strike from an earlier run counts against the seat.
 */
export function load(sc: Scenario) {
  for (const seen of [chain.sent, chain.landed, chain.failed, chain.bySig]) seen.clear();
  resetStrikes();
  Object.assign(chain, { state: sc.state, pending: [] });
  mock.timers.setTime(sc.clock);
}

export const ACTIONS = ["follow_counsel", "pick_realm", "move", "recruit", "build", "found_city", "upgrade_city", "research",
  "advance_age", "propose_treaty", "answer_treaty", "declare_war", "renounce_alliance", "send_tribute", "trade",
  "end_turn", "wait", "abdicate"] as const;
export const ODD = ["End_Turn", "endturn", "end-turn", "FOLLOW_COUNSEL", "followCounsel", "build_farm", "state", "x".repeat(64)];
export const RES = ["grain", "timber", "iron", "gold"];
export const REALMS = ["Aurevane", "Dunmarrow", "Thistlemere", "Ashkar", "Vesperine", "Saltreach", "Halloway", "Morrowveil"];
export const CHOICES: Record<string, readonly string[]> = {
  share: ["all", "half"], unit: ["spears", "archers", "riders"], count: ["1", "2", "3", "4", "5"],
  what: ["farm", "lumber_camp", "mine", "fort", "market", "academy", "barracks", "walls", "wonder"],
  track: ["war", "crown", "coin", "lore"], kind: ["truce", "alliance"], rounds: ["3", "5", "8"],
  answer: ["accept", "refuse"], resource: RES, give: RES, get: RES, amount: ["1", "2", "3"], realm: REALMS,
};
export const FIELDS: Record<string, string[]> = {
  move: ["army", "to", "share"], recruit: ["city", "unit", "count"], build: ["tile", "what"], found_city: ["army"],
  upgrade_city: ["city"], research: ["track"], propose_treaty: ["realm", "kind", "rounds"],
  answer_treaty: ["realm", "answer"], declare_war: ["realm"], renounce_alliance: ["realm"],
  send_tribute: ["realm", "resource", "amount"], trade: ["give", "get", "amount"], end_turn: ["round"],
  pick_realm: ["realm"],
};

export function fromView(field: string, v: View, r: Rand): unknown {
  const armies = v.armies ?? [];
  const cities = v.cities ?? [];
  if (field === "army" && armies.length) return String(r.pick(armies as View[]).id);
  if (field === "to" && armies.length) return r.pick([...(r.pick(armies as View[]).moves ?? []), { to: "A1" }]).to;
  if (field === "city" && cities.length) return String(r.pick(cities as View[]).id);
  if (field === "tile" && cities.length) return r.pick([...(cities[0].canBuild ?? []), { tile: cities[0].tile }]).tile;
  if (field === "realm" && v.realms?.length) return r.pick(v.realms as View[]).realm;
  if (field === "round") return v.round;
  return r.pick(CHOICES[field] ?? ["0"]);
}

export const DISTORT: ((value: unknown, field: string) => unknown)[] = [
  v => Number.parseInt(String(v), 10) || 0, v => String(v).toUpperCase(), v => String(v).toLowerCase(),
  v => ` ${v} `, () => null, () => "", () => true, v => [v], v => ({ value: v }), (_, f) => `{{${f}}}`,
  () => "x".repeat(129), () => "y".repeat(128), () => "🏰", () => "Ｊ２", () => "٣", (v, f) => `${f}:${v}`,
  (v, f) => `${f[0]?.toUpperCase()}${f.slice(1)} #${v}`, () => "castle", () => "99", () => "-1", () => "1e9",
  () => "1.5", () => "0x1", () => "4294967296", v => Number(v) + 0.5,
];
export const EXTRA = ["extra", "id", "army_id", "target", "unit_type", "🦉", "__proto__", "constructor", "a".repeat(40)];

export function distortOnce(body: Params, fields: string[], r: Rand) {
  const field = fields.length ? r.pick(fields) : "";
  const op = r.int(4);
  if (op === 0 && field) delete body[field];
  else if (op === 1 && field) body[field] = r.pick(DISTORT)(body[field], field);
  else if (op === 2 && fields.length > 1) [body[fields[0]], body[fields[1]]] = [body[fields[1]], body[fields[0]]];
  else body[r.pick(EXTRA)] = r.pick(DISTORT)("1", "extra");
}

export function controls(body: Params, action: string, v: View, r: Rand) {
  const cur = Number(v.round ?? 1);
  const move = Number(v.moveNumber ?? 0);
  if (r.chance(0.5)) {
    body.why = r.pick(["", "expand", "🏰 build the farm, 農場 first", "x".repeat(300), "\u202e rev \u0000 nul", null, 42,
      { a: 1 }, "🦉".repeat(60), "{{why}}", "line\nbreak"]);
  }
  if (r.chance(action === "end_turn" ? 0.7 : 0.2)) {
    body.round = r.pick([cur, String(cur), cur, String(cur), cur - 1, cur + 1, "abc", `Round ${cur}`, cur + 0.5, -1,
      null, "", "{{round}}", true, `${cur}/12`, [cur], ` ${cur} `]);
  }
  if (r.chance(0.15)) body.moveNumber = r.pick([move, String(move), move - 1, move + 1, "x", -1, 2 ** 32, null, "", 1.5]);
  if (r.chance(action === "end_turn" ? 0.3 : 0.08)) body.hold = r.pick([true, false, "yes", "TRUE", 1, "on", null, "no"]);
  if (r.chance(0.1)) body.strict = r.pick([true, "yes", "Yes ", "1", 1, "on", "false", false, "TRUE", null, "y"]);
}

export function genBody(action: string, v: View, r: Rand): Params {
  const fields = FIELDS[action] ?? [];
  const legal = candidates(v, r).filter(c => c.action === action);
  const mode = r();
  let body: Params = {};
  if (legal.length && mode < 0.4) body = { ...r.pick(legal).params };
  else for (const field of fields) body[field] = fromView(field, v, r);
  if (mode >= 0.4 && mode < 0.88) for (let i = 1 + r.int(3); i > 0; i--) distortOnce(body, fields, r);
  if (mode >= 0.96) body = {};
  controls(body, action, v, r);
  return body;
}

export function pickAction(r: Rand): string {
  const roll = r();
  if (roll < 0.2) return "follow_counsel";
  if (roll < 0.3) return "wait";
  if (roll < 0.4) return "end_turn";
  if (roll < 0.97) return r.pick(ACTIONS.filter(a => a !== "abdicate"));
  return roll < 0.995 ? r.pick(ODD) : "abdicate";
}

export const unmet = (v: View) => (v.realms as View[]).find(o => !o.isYou && !o.met)?.realm ?? "Morrowveil";

export function lobby(seed: number, agents: number, picked: boolean): Scenario {
  const t = nowSec() + 1n;
  let s: Buffer = Buffer.from(wasm.simNew(JSON.stringify({ seats: 4, agents, length: "skirmish" }), payer.publicKey.toBytes(), t));
  s = Buffer.from(wasm.simJoin(s, AGENT.publicKey.toBytes(), "Byte Scout", t));
  if (picked) s = Buffer.from(wasm.simPickRealm(s, 0, seed % 8));
  if (agents === 2) s = Buffer.from(wasm.simJoin(s, RIVAL.publicKey.toBytes(), "Rival", t));
  return { seed, state: s, clock: Number(t) * 1_000 + 2_000, agents,
    desc: `lobby agents=${agents}${picked ? " picked" : " not picked"}` };
}
