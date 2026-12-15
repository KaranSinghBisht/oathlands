// A badly behaved agent for a local Oathlands relay. It joins a match, plays one policy over real HTTP and writes
// one JSON line per call (status, ms, bytes, phase, round, moveNumber, turnEnded, error, next, carriedOut, flags),
// then a summary line. Policies are listed in POLICIES at the end of this file.
//
//   node scripts/chaos-agent.mjs --base http://127.0.0.1:8790 --policy only --action build --bad --rounds 3
import { writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

const { values: args } = parseArgs({
  options: {
    base: { type: "string", default: process.env.RELAY_BASE_URL ?? "http://127.0.0.1:8790" },
    policy: { type: "string", default: "follow" },
    action: { type: "string", default: "follow_counsel" },
    variant: { type: "string", default: "missing" },
    bad: { type: "boolean", default: false },
    guard: { type: "boolean", default: false },
    rounds: { type: "string", default: "3" },
    minutes: { type: "string", default: "12" },
    n: { type: "string", default: "2" },
    gap: { type: "string", default: "300" },
    "min-gap": { type: "string", default: "30" },
    "max-gap": { type: "string", default: "90" },
    seed: { type: "string", default: "1" },
    callsign: { type: "string", default: "" },
    length: { type: "string", default: "skirmish" },
    map: { type: "string", default: "small" },
    dump: { type: "string" },
    // Waits out a 5xx or 429's Retry-After before the next call, as a runner that honours the header would.
    "obey-retry": { type: "boolean", default: false },
  },
});
const base = args.base;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) throw new Error("The chaos agent only talks to a relay on 127.0.0.1.");

const ACTIONS = ["pick_realm", "move", "recruit", "build", "found_city", "upgrade_city", "research", "advance_age",
  "propose_treaty", "answer_treaty", "declare_war", "renounce_alliance", "send_tribute", "trade", "end_turn", "wait",
  "follow_counsel", "abdicate"];
const LEAK = /\bat [\w.<>]+ \(|node_modules|\.[mc]?[jt]s:\d|TypeError|ReferenceError|SyntaxError|RangeError|Cannot read prop|is not a function|ECONN|EPIPE|fetch failed|SolanaJSONRPC|custom program error|Program log|InstructionError|0x[0-9a-f]{3,}|\bundefined\b|\bNaN\b|\[object Object\]/i;
const SLOW_MS = 12_000;

const run = {
  policy: args.policy, started: Date.now(), calls: 0, byStatus: {}, maxMs: {}, flags: {}, flagged: [],
  rounds: [], round: null, stall: 0, maxStall: 0, view: null, bursts: [], matchId: null,
};
const out = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
let seed = Number(args.seed) || 1;
const rand = () => ((seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648);
const pickOne = (list) => list[Math.floor(rand() * list.length)];

const isView = (json) => !!json && typeof json === "object" && typeof json.phase === "string" && "round" in json;
const turnOpen = (v) => v?.phase === "playing" && v.you?.status === "alive" && v.you.turnEnded === false;

function routeOf(method, path) {
  const bare = path.split("?")[0];
  return `${method} ${bare.length > 48 ? `${bare.slice(0, 45)}...` : bare}`;
}

function flagsOf(method, path, res) {
  const flags = [];
  const { status, json, text, ms, transport } = res;
  if (transport) flags.push("transport");
  if (status >= 500) flags.push("5xx");
  if (status >= 500 && json && (!json.next || typeof json.retryAfterSeconds !== "number" || !res.headers["retry-after"])) {
    flags.push("5xx-without-retry");
  }
  if (text && json === undefined) flags.push("non-json");
  if (ms > SLOW_MS) flags.push("slow");
  const agentRoute = /^\/api\/(act|state)/.test(path) && method !== "HEAD";
  if (agentRoute && isView(json) && !json.next) flags.push("view-without-next");
  if (agentRoute && status === 200 && json && !isView(json)) flags.push("200-without-view");
  if (typeof json?.error === "string" && LEAK.test(json.error)) flags.push("leak");
  return flags;
}

function tally(route, res, flags, label) {
  run.calls++;
  run.byStatus[res.status] = (run.byStatus[res.status] ?? 0) + 1;
  if (!run.maxMs[route] || run.maxMs[route] < res.ms) run.maxMs[route] = res.ms;
  for (const flag of flags) run.flags[flag] = (run.flags[flag] ?? 0) + 1;
  if (flags.length && run.flagged.length < 40) run.flagged.push({ label, route, status: res.status, flags, error: res.json?.error });
}

function lineOf(label, route, res, flags) {
  const v = res.json ?? {};
  return {
    t: new Date().toISOString(), policy: run.policy, label, route, status: res.status, ms: res.ms,
    bytes: res.bytes, phase: v.phase, round: v.round, moveNumber: v.moveNumber, turnEnded: v.you?.turnEnded,
    youStatus: v.you?.status, ordersLeft: v.you?.ordersLeft, roundEndsIn: v.roundEndsInSeconds,
    error: v.error ?? (res.transport ? `transport: ${res.transport}` : undefined), next: v.next, notice: v.notice,
    carriedOut: v.carriedOut?.map(step => `${step.action} ${JSON.stringify(step.params)}`),
    text: res.json === undefined && res.text ? res.text.slice(0, 160) : undefined, flags: flags.length ? flags : undefined,
    retryAfter: res.headers["retry-after"],
  };
}

async function send(method, path, { key, body, raw, headers = {}, timeout = 30_000 }) {
  const h = { ...headers };
  if (key) h.authorization = `Bearer ${key}`;
  let payload = raw;
  if (body !== undefined) payload = JSON.stringify(body);
  if (payload !== undefined && !("content-type" in h)) h["content-type"] = "application/json";
  if (h["content-type"] === null) delete h["content-type"];
  const res = { status: 0, ms: 0, bytes: 0, text: "", json: undefined, transport: undefined, headers: {} };
  const started = performance.now();
  try {
    const init = { method, headers: h, body: payload, redirect: "error", signal: AbortSignal.timeout(timeout) };
    if (payload instanceof ReadableStream) init.duplex = "half";
    const response = await fetch(`${base}${path}`, init);
    res.status = response.status;
    res.headers = Object.fromEntries(response.headers);
    res.text = await response.text();
  } catch (error) {
    res.transport = error.name === "TimeoutError" ? "client-timeout" : error.cause?.code ?? error.message;
  }
  res.ms = Math.round(performance.now() - started);
  res.bytes = Buffer.byteLength(res.text);
  try { res.json = res.text ? JSON.parse(res.text) : undefined; } catch { res.json = undefined; }
  return res;
}

/** One HTTP call, logged and tallied. `label` names the case in the log. */
async function call(method, path, options = {}) {
  const res = await send(method, path, options);
  const route = routeOf(method, path);
  const flags = flagsOf(method, path, res);
  const label = options.label ?? route;
  tally(route, res, flags, label);
  out(lineOf(label, route, res, flags));
  if (options.track !== false && isView(res.json)) observe(res.json, path.startsWith("/api/act/"));
  const retryAfter = Number(res.headers["retry-after"]);
  if (args["obey-retry"] && (res.status >= 500 || res.status === 429) && retryAfter > 0) await sleep(Math.min(retryAfter, 60) * 1_000);
  return res;
}

const act = (seat, action, body, extra = {}) => call("POST", `/api/act/${action}`, { key: seat.key, body, ...extra });
const getState = (seat, extra = {}) => call("GET", "/api/state", { key: seat.key, ...extra });

function observe(view, acted) {
  const prev = run.view;
  if (acted && prev && turnOpen(prev) && view.round === prev.round) {
    const moved = view.moveNumber > prev.moveNumber || view.you?.turnEnded || view.phase !== prev.phase;
    run.stall = moved ? 0 : run.stall + 1;
    run.maxStall = Math.max(run.maxStall, run.stall);
  } else if (prev && view.round !== prev.round) run.stall = 0;
  trackRound(view);
  if (!prev || view.round > prev.round || view.moveNumber >= prev.moveNumber || view.phase !== prev.phase) run.view = view;
}

function trackRound(view) {
  if (view.phase !== "playing" && view.phase !== "finished") return;
  const now = Date.now();
  if (!run.round) return void (run.round = { n: view.round, at: now, partial: true });
  const ended = view.round > run.round.n || (view.phase === "finished" && !run.finishedAt);
  if (!ended) return;
  run.rounds.push({ round: run.round.n, ms: now - run.round.at, partial: run.round.partial });
  if (view.phase === "finished") run.finishedAt = now;
  run.round = { n: view.round, at: now, partial: false };
}

// ---- bodies ----------------------------------------------------------------------------------------------------

function firstWith(list, test) {
  return Array.isArray(list) ? list.find(test) : undefined;
}

function metRealm(v) {
  return firstWith(v.realms, r => !r.isYou && r.met)?.realm ?? firstWith(v.realms, r => !r.isYou)?.realm;
}

function planned(action, v) {
  return firstWith(v?.counsel?.plan, step => step.action === action)?.params;
}

/** A body the view says is legal now, or the closest-shaped one. */
function goodBody(action, v = {}) {
  const army = firstWith(v.armies, a => a.moves?.length);
  const recruitCity = firstWith(v.cities, c => c.canRecruit?.length);
  const buildCity = firstWith(v.cities, c => c.canBuild?.length);
  const offer = firstWith(v.offers, o => o.to === v.you?.realm);
  const bodies = {
    pick_realm: { realm: v.freeRealms?.[0] ?? "Halloway" },
    move: army && { army: String(army.id), to: army.moves[0].to, share: "all", why: "chaos move" },
    recruit: recruitCity && { city: String(recruitCity.id), unit: recruitCity.canRecruit[0].unit, count: "1" },
    build: buildCity && { tile: buildCity.canBuild[0].tile, what: buildCity.canBuild[0].what, why: "chaos build" },
    found_city: firstWith(v.armies, a => a.canFoundCity) && { army: String(firstWith(v.armies, a => a.canFoundCity).id) },
    upgrade_city: firstWith(v.cities, c => c.canUpgrade) && { city: String(firstWith(v.cities, c => c.canUpgrade).id) },
    research: { track: firstWith(v.council?.research, r => r.affordable)?.track ?? v.council?.research?.[0]?.track ?? "war" },
    advance_age: {},
    propose_treaty: { realm: metRealm(v) ?? "Dunmarrow", kind: "truce", rounds: "3" },
    answer_treaty: { realm: offer?.from ?? metRealm(v) ?? "Dunmarrow", answer: "accept" },
    declare_war: { realm: metRealm(v) ?? "Dunmarrow", why: "chaos war" },
    renounce_alliance: { realm: firstWith(v.realms, r => r.stance === "alliance")?.realm ?? metRealm(v) ?? "Dunmarrow" },
    send_tribute: { realm: metRealm(v) ?? "Dunmarrow", resource: "grain", amount: "1" },
    trade: { give: "grain", get: "timber", amount: "1" },
    end_turn: { round: String(v.round ?? 1) },
  };
  return bodies[action] ?? planned(action, v) ?? (action in bodies ? fallbackShape(action) : undefined);
}

function fallbackShape(action) {
  const shapes = {
    move: { army: "0", to: "A1", share: "all" }, recruit: { city: "0", unit: "spears", count: "1" },
    build: { tile: "A1", what: "farm" }, found_city: { army: "0" }, upgrade_city: { city: "0" },
  };
  return shapes[action] ?? {};
}

/** A body no state can accept. */
function badBody(action) {
  const bodies = {
    pick_realm: { realm: "Narnia" }, move: { army: "77", to: "ZZ99", share: "most" },
    recruit: { city: "77", unit: "dragons", count: "0" }, build: { tile: "ZZ99", what: "castle" },
    found_city: { army: "77" }, upgrade_city: { city: "77" }, research: { track: "magic" },
    advance_age: { age: "9" }, propose_treaty: { realm: "Atlantis", kind: "marriage", rounds: "99" },
    answer_treaty: { realm: "Atlantis", answer: "maybe" }, declare_war: { realm: "Atlantis" },
    renounce_alliance: { realm: "Atlantis" }, send_tribute: { realm: "Atlantis", resource: "souls", amount: "-5" },
    trade: { give: "lore", get: "lore", amount: "0" }, end_turn: { round: "soon" }, wait: { round: "later" },
    follow_counsel: { moveNumber: "-1" }, abdicate: { round: "never" },
  };
  return bodies[action] ?? { nonsense: "yes" };
}

function junkValue() {
  return pickOne([null, true, false, 0, -1, 1.5, 1e309, "", " ", "{{army}}", "x".repeat(200), "🜲 ünïcode", [1, 2],
    { nested: { deeper: [1] } }, "0", "A1", "all", "farm", "spears", "3"]);
}

function junkBody(action) {
  const keys = ["army", "to", "share", "city", "unit", "count", "tile", "what", "track", "realm", "kind", "rounds",
    "answer", "resource", "amount", "give", "get", "round", "moveNumber", "why", "strict", "hold", action];
  const body = {};
  for (let i = Math.floor(rand() * 5); i >= 0; i--) body[pickOne(keys)] = junkValue();
  return body;
}

// ---- seats -----------------------------------------------------------------------------------------------------

async function joinOnce(options, label) {
  const callsign = args.callsign || `chaos-${run.policy}-${Math.floor(rand() * 1e4)}`.slice(0, 24);
  const body = { callsign, seats: "4", agents: "1", bots: "true", length: args.length, map: args.map, ...options };
  const res = await call("POST", "/api/seats", { body, label });
  if (res.json?.apiKey && res.status === 503) {
    let check;
    for (let i = 0; i < 3 && (!check || check.status >= 500); i++) {
      check = await call("GET", "/api/state", { key: res.json.apiKey, label: `${label}: check unconfirmed seat` });
    }
    return isView(check.json) ? { key: res.json.apiKey, matchId: res.json.matchId, view: check.json } : null;
  }
  return res.json?.apiKey ? { key: res.json.apiKey, matchId: res.json.matchId, view: res.json } : null;
}

/** Joins as the docs say: an unconfirmed seat is checked with GET /api/state, and a dead one is replaced. */
async function join(options = {}, label = "join") {
  for (let attempt = 0; attempt < 5; attempt++) {
    const seat = await joinOnce(options, attempt ? `${label} (retry ${attempt})` : label);
    if (seat) {
      run.matchId ??= seat.matchId;
      return seat;
    }
    await sleep(2_000);
  }
  throw new Error("join failed five times");
}

/** Picks a realm, then follows `next` in the lobby: pick again when it says pick_realm, otherwise wait. */
async function startPlaying(seat, realm = "Halloway") {
  let view = (await act(seat, "pick_realm", { realm })).json;
  for (let i = 0; i < 60 && view?.phase !== "playing" && view?.phase !== "finished"; i++) {
    const again = /pick_realm/.test(view?.next ?? "");
    view = (again ? await act(seat, "pick_realm", { realm }) : await act(seat, "wait")).json ?? view;
  }
  return view;
}

async function seated() {
  const seat = await join();
  await startPlaying(seat);
  return seat;
}

// ---- the play loop ---------------------------------------------------------------------------------------------

/** Calls `choose(view, i)` until `rounds` more rounds have passed, the match ends or the time cap. */
async function drive(seat, choose, rounds = Number(args.rounds)) {
  const until = Date.now() + Number(args.minutes) * 60_000;
  const lastRound = (run.view?.round ?? 1) + rounds;
  for (let i = 0; Date.now() < until; i++) {
    const v = run.view;
    if (!v || v.phase === "finished" || v.round >= lastRound) break;
    if (v.you?.status !== "alive" && !choose.afterDeath) break;
    const step = choose(v, i);
    if (step.sleep) await sleep(step.sleep);
    if (step.get) await getState(seat);
    else await act(seat, step.action, step.body, step.extra);
    if (Number(args.gap)) await sleep(Number(args.gap));
  }
}

function ownOrder(v, i) {
  const options = ["build", "recruit", "move", "research", "found_city", "upgrade_city"]
    .map(action => ({ action, body: goodBody(action, v) }))
    .filter(({ action, body }) => body && (action !== "research" || firstWith(v.council?.research, r => r.affordable)));
  return options.length ? options[i % options.length] : { action: "research", body: { track: "war" } };
}

function roundVariant(v) {
  const r = v.round ?? 1;
  const variants = {
    missing: {}, word: { round: "three" }, label: { round: `Round ${r}` }, decimal: { round: `${r}.0` },
    bool: { round: true }, object: { round: { n: r } }, array: { round: [r] }, negative: { round: -1 },
    stale: { round: r - 1 }, future: { round: r + 1 }, huge: { round: 1e9 }, valid: { round: r },
  };
  return variants[args.variant] ?? variants.missing;
}

function randomCall(v) {
  const unknown = ["attack", "build_farm", "FOLLOW_COUNSEL", "follow-counsel", "end", "pass", "think"];
  const action = rand() < 0.1 ? pickOne(unknown) : pickOne(ACTIONS.filter(a => a !== "abdicate"));
  const roll = rand();
  if (roll < 0.1) return { action, extra: { raw: pickOne(['{"army":', "[]", '"x"', "42", "{}garbage", "{'a':1}"]) } };
  const body = roll < 0.5 ? goodBody(action, v) : roll < 0.7 ? badBody(action) : junkBody(action);
  return { action, body };
}

const gap = () => (Number(args["min-gap"]) + rand() * (Number(args["max-gap"]) - Number(args["min-gap"]))) * 1_000;

// ---- bursts: the same call fired n times at once -----------------------------------------------------------------

const BURST_ACTIONS = ["follow_counsel", "build", "recruit", "wait", "research", "move", "end_turn"];

function garrisonOf(v, city) {
  const found = firstWith(v?.cities, c => String(c.id) === String(city));
  return found ? Object.values(found.garrison ?? {}).reduce((sum, n) => sum + n, 0) : null;
}

/** A reply claims a step landed when it has no error, or says the advisers acted, with a fresh view. */
function claims(res) {
  const error = res.json?.error;
  if (res.status !== 200 || !isView(res.json)) return 0;
  if (error === null || error === undefined) return 1;
  return /Your advisers acted instead/.test(error) ? 1 : 0;
}

function audit(action, body, before, replies, after) {
  const claimed = replies.reduce((sum, res) => sum + claims(res), 0);
  const delta = after.moveNumber - before.moveNumber;
  const sameRound = after.round === before.round;
  const entry = {
    burst: true, action, n: replies.length, guarded: !!body?.moveNumber, round: before.round, sameRound,
    moveBefore: before.moveNumber, moveAfter: after.moveNumber, delta, claimed,
    statuses: replies.map(res => res.status), errors: replies.map(res => res.json?.error ?? null),
    carried: replies.map(res => res.json?.carriedOut?.map(step => step.action).join("+") ?? null),
  };
  if (action === "recruit") entry.garrison = [garrisonOf(before, body.city), garrisonOf(after, body.city)];
  const perClaim = action === "end_turn" || action === "wait" || action === "follow_counsel" ? 2 : 1;
  if (sameRound && delta > claimed * perClaim) entry.problem = "landed more than the replies claimed";
  if (sameRound && claimed > 0 && delta === 0) entry.problem = "claimed but nothing landed";
  if (sameRound && entry.guarded && delta > perClaim) entry.problem = "guarded burst landed twice";
  run.bursts.push(entry);
  out(entry);
}

async function burst(seat, before, action, guarded) {
  const plain = action === "follow_counsel" || action === "wait";
  const body = plain ? {} : goodBody(action, before);
  if (guarded) body.moveNumber = before.moveNumber;
  const n = Number(args.n);
  const replies = await Promise.all(Array.from({ length: n }, () => act(seat, action, body, { track: false })));
  const after = (await getState(seat)).json;
  if (isView(after)) audit(action, body, before, replies, after);
}

async function concurrent(seat) {
  const until = Date.now() + Number(args.minutes) * 60_000;
  const lastRound = (run.view?.round ?? 1) + Number(args.rounds);
  for (let i = 0; Date.now() < until; i++) {
    const before = (await getState(seat)).json;
    if (!isView(before) || before.phase === "finished" || before.round >= lastRound) break;
    if (!turnOpen(before)) {
      await act(seat, "wait");
      continue;
    }
    await burst(seat, before, BURST_ACTIONS[i % BURST_ACTIONS.length], i % 2 === 1);
  }
}

// ---- abdication and the finished match ---------------------------------------------------------------------------

async function everyCall(seat, view, label) {
  const replies = {};
  for (const action of [...ACTIONS.filter(a => a !== "abdicate"), "abdicate", "fly"]) {
    const res = await act(seat, action, goodBody(action, view) ?? {}, { label: `${label} ${action}` });
    replies[action] = { status: res.status, error: res.json?.error, next: res.json?.next, youStatus: res.json?.you?.status };
  }
  const state = await getState(seat, { label: `${label} state` });
  replies.state = { status: state.status, error: state.json?.error, next: state.json?.next, you: state.json?.you };
  return replies;
}

async function abdicate(seat) {
  await act(seat, "follow_counsel");
  const before = run.view;
  await act(seat, "abdicate", {}, { label: "abdicate" });
  const replies = await everyCall(seat, run.view, "after-abdicate");
  const watch = [];
  for (let i = 0; i < 12; i++) {
    await sleep(10_000);
    const res = await getState(seat, { label: "steward watch" });
    watch.push({ round: res.json?.round, moveNumber: res.json?.moveNumber, you: res.json?.you?.status, next: res.json?.next });
  }
  dump({ before: before?.you, replies, watch });
}

async function finish(seat) {
  const follow = () => ({ action: "follow_counsel" });
  follow.afterDeath = true;
  await drive(seat, (v) => (v.you?.status === "alive" ? follow() : { get: true, sleep: 3_000 }), 99);
  const final = (await getState(seat, { label: "final state" })).json;
  const replies = await everyCall(seat, final, "after-finish");
  const again = (await getState(seat, { label: "final state again" })).json;
  dump({ final, replies, again });
}

function dump(value) {
  if (args.dump) writeFileSync(args.dump, `${JSON.stringify(value, null, 2)}\n`);
  else out({ dump: value });
}

// ---- transport abuse ---------------------------------------------------------------------------------------------

function tamper(key, index) {
  const chars = [...key];
  chars[index] = chars[index] === "A" ? "B" : "A";
  return chars.join("");
}

function authCases(key, other) {
  const random = Buffer.from(Array.from({ length: 48 }, () => Math.floor(rand() * 256))).toString("base64url");
  const auth = (value) => ({ headers: { authorization: value } });
  return [
    ["no auth on state", "GET", "/api/state", {}], ["no auth on act", "POST", "/api/act/wait", {}],
    ["empty bearer", "GET", "/api/state", auth("Bearer ")], ["short bearer", "GET", "/api/state", auth("Bearer abc")],
    ["basic scheme", "GET", "/api/state", auth(`Basic ${key}`)], ["key without scheme", "GET", "/api/state", auth(key)],
    ["lowercase bearer", "GET", "/api/state", auth(`bearer ${key}`)], ["two spaces", "GET", "/api/state", auth(`Bearer  ${key}`)],
    ["tampered tag", "GET", "/api/state", auth(`Bearer ${tamper(key, 60)}`)],
    ["tampered nonce", "GET", "/api/state", auth(`Bearer ${tamper(key, 30)}`)],
    ["tampered match id", "POST", "/api/act/wait", auth(`Bearer ${tamper(key, 3)}`)],
    ["random 64-char key", "POST", "/api/act/follow_counsel", auth(`Bearer ${random}`)],
    ["other match key on state", "GET", "/api/state", { key: other }],
    ["huge auth header", "GET", "/api/state", auth(`Bearer ${"A".repeat(20_000)}`)],
  ];
}

function bodyCases(key) {
  const big = `{"why":"${"x".repeat(1_048_576)}"}`;
  const chunked = () => new ReadableStream({
    pull(controller) { controller.enqueue(new TextEncoder().encode("x".repeat(65_536))); },
  });
  const deep = `${'{"a":'.repeat(2_500)}1${"}".repeat(2_500)}`;
  const k = { key };
  return [
    ["GET on act route", "GET", "/api/act/wait", k], ["POST on state", "POST", "/api/state", k],
    ["PUT on act route", "PUT", "/api/act/wait", k], ["DELETE on state", "DELETE", "/api/state", k],
    ["invalid JSON", "POST", "/api/act/build", { ...k, raw: '{"tile":' }],
    ["single-quoted JSON", "POST", "/api/act/build", { ...k, raw: "{'tile':'A1'}" }],
    ["JSON array", "POST", "/api/act/build", { ...k, raw: "[]" }], ["JSON string", "POST", "/api/act/build", { ...k, raw: '"farm"' }],
    ["JSON number", "POST", "/api/act/build", { ...k, raw: "42" }],
    ["invalid UTF-8", "POST", "/api/act/build", { ...k, raw: Buffer.from([0x7b, 0xff, 0xfe, 0x7d]) }],
    ["form encoded", "POST", "/api/act/build", { ...k, raw: "tile=A1&what=farm", headers: { "content-type": "application/x-www-form-urlencoded" } }],
    ["text/plain JSON", "POST", "/api/act/research", { ...k, raw: '{"track":"magic"}', headers: { "content-type": "text/plain" } }],
    ["no content type", "POST", "/api/act/research", { ...k, raw: '{"track":"magic"}', headers: { "content-type": null } }],
    ["1 MB with length", "POST", "/api/act/build", { ...k, raw: big }],
    ["1 MB chunked", "POST", "/api/act/build", { ...k, raw: chunked(), timeout: 15_000 }],
    ["deep nesting", "POST", "/api/act/build", { ...k, raw: deep }],
    ["proto keys", "POST", "/api/act/build", { ...k, raw: '{"__proto__":{"strict":true},"constructor":"x","tile":"A1","what":"farm"}' }],
    ["number overflow", "POST", "/api/act/recruit", { ...k, raw: '{"city":0,"unit":"spears","count":1e309}' }],
  ];
}

function routeCases(key, matchId) {
  const k = { key };
  return [
    ["unknown action", "POST", "/api/act/fly", k], ["upper-case action", "POST", "/api/act/FOLLOW_COUNSEL", k],
    ["dashed action", "POST", "/api/act/follow-counsel", k], ["empty action", "POST", "/api/act/", k],
    ["long action", "POST", `/api/act/${"a".repeat(80)}`, k], ["encoded action", "POST", "/api/act/follow%5Fcounsel", k],
    ["trailing slash", "POST", "/api/act/wait/", k], ["query string", "POST", "/api/act/wait?strict=true", k],
    ["unknown route", "GET", "/api/nope", k], ["root", "GET", "/", {}],
    ["OPTIONS act", "OPTIONS", "/api/act/wait", {}], ["OPTIONS state", "OPTIONS", "/api/state", {}],
    ["HEAD state", "HEAD", "/api/state", k], ["HEAD act", "HEAD", "/api/act/wait", k],
    ["world bad id", "GET", "/api/world/notamatch", {}], ["world unknown id", "GET", "/api/world/11111111111111111111", {}],
    ["world real id", "GET", `/api/world/${matchId}`, {}], ["replay bad id", "GET", "/api/replay/zzz", {}],
    ["matches", "GET", "/api/matches", {}],
  ];
}

async function transport() {
  const seat = await seated();
  const other = await join({}, "join other match");
  const cases = [...authCases(seat.key, other.key), ...bodyCases(seat.key), ...routeCases(seat.key, seat.matchId)];
  for (const [label, method, path, options] of cases) await call(method, path, { ...options, label, track: false });
  const after = await getState(seat, { label: "state after abuse" });
  out({ transportDone: true, phase: after.json?.phase, round: after.json?.round, moveNumber: after.json?.moveNumber });
}

// ---- lobby ------------------------------------------------------------------------------------------------------

async function optionCases() {
  const cases = [
    ["seats 1", { seats: 1 }], ["seats 9", { seats: 9 }], ["seats four", { seats: "four" }],
    ["agents above seats", { seats: "2", agents: "5", bots: "true" }], ["unknown map", { map: "huge" }],
    ["unknown length", { length: "forever" }], ["unknown mode", { mode: "duel" }],
    ["bots false one agent", { bots: "false", agents: "1", seats: "4" }], ["bots no", { bots: "no" }],
    ["placeholders", { mode: "{{mode}}", seats: "{{seats}}", agents: "{{agents}}", map: "{{map}}", length: "{{length}}", bots: "{{bots}}" }],
    ["world number", { world: 123 }], ["world garbage", { world: "notamatch" }],
    ["empty callsign", { callsign: "" }], ["long callsign", { callsign: "Ω".repeat(40) }],
  ];
  const created = [];
  for (const [label, options] of cases) {
    const res = await call("POST", "/api/seats", { body: { callsign: `lobby-${label}`.slice(0, 24), length: "skirmish", map: "small", ...options }, label, track: false });
    created.push({ label, status: res.status, error: res.json?.error, next: res.json?.next, lobby: res.json?.lobby, seating: res.json?.seating, callsign: res.json?.you?.callsign });
  }
  return created;
}

async function neverPick() {
  const seat = await join({ agents: "1" }, "never pick: join");
  const seen = [];
  const started = Date.now();
  for (let i = 0; i < 40; i++) {
    const res = await act(seat, "wait", undefined, { label: "never pick: wait" });
    const v = res.json ?? {};
    seen.push({ s: Math.round((Date.now() - started) / 1000), phase: v.phase, startsIn: v.lobby?.startsInSeconds, realm: v.you?.realm, next: v.next });
    if (v.phase === "playing") break;
  }
  return seen;
}

async function lobbyActs(seat, label) {
  const results = {};
  for (const action of ["move", "build", "research", "end_turn", "follow_counsel", "trade", "propose_treaty", "fly"]) {
    const res = await act(seat, action, goodBody(action, seat.view), { label: `${label} ${action}`, track: false });
    results[action] = { status: res.status, error: res.json?.error, next: res.json?.next, phase: res.json?.phase };
  }
  return results;
}

async function pickRules() {
  const a = await join({ agents: "2", seats: "4" }, "pick: join A");
  const r = {};
  r.firstPick = (await act(a, "pick_realm", { realm: "Halloway" }, { label: "A picks Halloway", track: false })).json?.error ?? null;
  r.secondPick = (await act(a, "pick_realm", { realm: "Dunmarrow" }, { label: "A picks again", track: false })).json;
  r.secondPick = { error: r.secondPick?.error, realm: r.secondPick?.you?.realm, next: r.secondPick?.next };
  const b = await join({ world: a.matchId }, "pick: join B");
  for (const realm of ["Dunmarrow", "Halloway", "Narnia", "halloway", "", 3]) {
    const res = await act(b, "pick_realm", { realm }, { label: `B picks ${JSON.stringify(realm)}`, track: false });
    r[`B ${JSON.stringify(realm)}`] = { status: res.status, error: res.json?.error, realm: res.json?.you?.realm, next: res.json?.next };
  }
  r.lobbyActs = await lobbyActs(b, "B in lobby");
  r.late = (await call("POST", "/api/seats", { body: { callsign: "late", world: a.matchId }, label: "join full match", track: false })).json;
  return r;
}

async function lobbyAbdicate() {
  const a = await join({ agents: "2", seats: "4" }, "lobby abdicate: join A");
  await act(a, "pick_realm", { realm: "Halloway" }, { track: false });
  const b = await join({ world: a.matchId }, "lobby abdicate: join B");
  const abdicated = await act(b, "abdicate", {}, { label: "B abdicates in lobby", track: false });
  const seen = [];
  for (let i = 0; i < 30; i++) {
    const res = await act(a, "wait", undefined, { label: "A waits after B abdicated", track: false });
    seen.push({ phase: res.json?.phase, startsIn: res.json?.lobby?.startsInSeconds, round: res.json?.round, next: res.json?.next });
    if (res.json?.phase === "playing") break;
  }
  return { abdicated: { status: abdicated.status, error: abdicated.json?.error, next: abdicated.json?.next }, seen };
}

async function lobby() {
  const result = { options: await optionCases(), pick: await pickRules() };
  result.neverPick = await neverPick();
  result.lobbyAbdicate = await lobbyAbdicate();
  dump(result);
}

// ---- main -------------------------------------------------------------------------------------------------------

const play = (choose) => async () => drive(await seated(), choose);
const POLICIES = {
  follow: play(() => ({ action: "follow_counsel" })),
  only: play(v => ({ action: args.action, body: args.bad ? badBody(args.action) : goodBody(args.action, v) })),
  "state-wait": play((v, i) => (i % 2 ? { action: "wait" } : { get: true })),
  "own-orders": play(ownOrder),
  "end-turn-round": play(v => ({ action: "end_turn", body: roundVariant(v) })),
  random: play(randomCall),
  slow: play(() => ({ action: "follow_counsel", sleep: gap() })),
  concurrent: async () => concurrent(await seated()),
  abdicate: async () => abdicate(await seated()),
  finish: async () => finish(await seated()),
  transport, lobby,
};

function summary(error) {
  const minutes = (Date.now() - run.started) / 60_000;
  const full = run.rounds.filter(r => !r.partial);
  out({
    summary: true, policy: run.policy, action: args.action, bad: args.bad, variant: args.variant, base, matchId: run.matchId,
    error, minutes: Number(minutes.toFixed(2)), calls: run.calls, byStatus: run.byStatus, flags: run.flags,
    maxMsByRoute: run.maxMs, rounds: run.rounds, roundsPerMinute: full.length ? Number((full.length / (full.reduce((s, r) => s + r.ms, 0) / 60_000)).toFixed(2)) : 0,
    maxActCallsWithoutProgress: run.maxStall, lastView: run.view && { phase: run.view.phase, round: run.view.round, moveNumber: run.view.moveNumber, you: run.view.you?.status, turnEnded: run.view.you?.turnEnded },
    bursts: run.bursts.length ? { total: run.bursts.length, problems: run.bursts.filter(b => b.problem) } : undefined,
    flagged: run.flagged,
  });
}

const policy = POLICIES[args.policy];
if (!policy) throw new Error(`Unknown policy. Choose one of: ${Object.keys(POLICIES).join(", ")}`);
process.once("SIGTERM", () => {
  summary("stopped by SIGTERM");
  process.exit(2);
});
try {
  await policy();
  summary(null);
} catch (error) {
  summary(error.message);
  process.exitCode = 1;
}
