#!/usr/bin/env node
// Multi-agent lobby and lifecycle check against the live relay, with scripted agents that send what Byte sends.
// Usage: node scripts/check-multi-agent.mjs <scenario...>   (free s1 s2 s4 s6; default: free)
// JOINER_SHAPE=empty|nulls|literal sets how S1's joiner leaves the lobby options unfilled (default empty).
// Prints one JSON line per scenario: {scenario, pass, checks, evidence}. Progress lines go to stderr.
// Each scenario except `free` opens one match (about 0.04 SOL of the relay's devnet key).
const BASE = (process.env.RELAY_BASE_URL ?? "https://oathlands-game.vercel.app").replace(/\/+$/, "");
const BYTE_STEP_MS = 25_000;
const BYTE_TIMEOUT_MS = 12_000;
const T0 = Date.now();
const secs = () => Math.round((Date.now() - T0) / 1000);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const note = (...parts) => process.stderr.write(`[${secs()}s] ${parts.join(" ")}\n`);
const tag = Math.random().toString(36).slice(2, 6);

/** What Byte sends when the operator opens a world: whole-value placeholders keep their types. */
const opener = (options) => ({
  world: "", mode: "crown", seats: 4, agents: 2, map: "auto", length: "skirmish", bots: true, ...options,
});
/** What a joiner's body may look like: Byte does not send lobby options to joiners. */
const OPTION_NAMES = ["mode", "seats", "agents", "map", "length", "bots"];
const JOINER_SHAPES = {
  empty: () => Object.fromEntries(OPTION_NAMES.map(name => [name, ""])),
  nulls: () => Object.fromEntries(OPTION_NAMES.map(name => [name, null])),
  literal: () => Object.fromEntries(OPTION_NAMES.map(name => [name, `{{${name}}}`])),
};
const joiner = (world, shape) => ({ world, ...JOINER_SHAPES[shape]() });

async function http(method, path, { key, body } = {}) {
  const started = Date.now();
  const headers = { "content-type": "application/json" };
  if (key) headers.authorization = `Bearer ${key}`;
  try {
    const res = await fetch(BASE + path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(25_000),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* recorded below as text */ }
    const ms = Date.now() - started;
    return { status: res.status, json, text: json ? undefined : text.slice(0, 300), ms, overByteTimeout: ms > BYTE_TIMEOUT_MS };
  } catch (error) {
    return { status: 0, json: null, text: String(error?.message ?? error), ms: Date.now() - started, overByteTimeout: true };
  }
}

/** The parts of an agent view that matter for lifecycle checks. */
function brief(view) {
  if (!view || typeof view !== "object") return view;
  return {
    phase: view.phase, round: view.round, seating: view.seating, seat: view.you?.seat, callsign: view.you?.callsign,
    realm: view.you?.realm, youStatus: view.you?.status, outcome: view.you?.outcome, renown: view.you?.renown,
    turnEnded: view.you?.turnEnded, roundEndsInSeconds: view.roundEndsInSeconds, lobby: view.lobby, error: view.error,
    counsel: view.counsel === undefined ? undefined : JSON.stringify(view.counsel).slice(0, 240),
  };
}
const roster = view => (view?.realms ?? []).map(r => ({ seat: r.seat, callsign: r.callsign, realm: r.realm, isYou: r.isYou, finished: r.finished, rank: r.rank }));
const shortCall = r => ({ ...(r.json?.apiKey ? brief(r.json) : {}), http: r.status, ms: r.ms, error: r.json?.error ?? r.text ?? null, apiKey: !!r.json?.apiKey });

class Agent {
  constructor(callsign) { this.callsign = callsign; this.key = null; this.view = null; this.calls = []; }
  record(kind, r) {
    this.calls.push({ t: secs(), kind, status: r.status, ms: r.ms, phase: r.json?.phase, round: r.json?.round, error: r.json?.error ?? r.text });
    if (r.status === 200 && r.json?.matchId && r.json?.you) this.view = r.json;
    return r;
  }
  async start(body) {
    const r = await http("POST", "/api/seats", { body: { callsign: this.callsign, ...body } });
    if (r.json?.apiKey) { this.key = r.json.apiKey; this.matchId = r.json.matchId; this.seat = r.json.you?.seat; }
    note(this.callsign, "start", r.status, r.json?.error ?? `seat ${r.json?.you?.seat}`);
    return this.record("start", r);
  }
  async state() { return this.record("state", await http("GET", "/api/state", { key: this.key })); }
  async act(action, body = {}) {
    const r = this.record(action, await http("POST", `/api/act/${action}`, { key: this.key, body }));
    if (action !== "wait") note(this.callsign, action, JSON.stringify(body), r.status, r.json?.error ?? "ok");
    return r;
  }
  async pick(avoid = []) {
    const free = (this.view?.freeRealms ?? []).map(r => (typeof r === "string" ? r : r.name ?? r.realm));
    const realm = free.find(name => !avoid.includes(name)) ?? free[0];
    return this.act("pick_realm", { realm });
  }
  /** One Byte-like step: end the turn when it is open, otherwise wait. */
  async step() {
    const v = (await this.state()).json;
    if (v?.phase === "playing" && v.you?.status === "alive" && !v.you?.turnEnded) return this.act("end_turn", { round: v.round });
    if (v?.phase !== "finished") return this.act("wait");
    return null;
  }
  get done() { return ["victory", "defeat", "eliminated"].includes(this.view?.you?.status); }
}

/** Satisfies the manifest's finish and result paths. */
function manifestEnd(view) {
  return {
    finish: ["victory", "defeat", "eliminated"].includes(view?.you?.status),
    outcome: view?.you?.outcome ?? null,
    renownIsNumber: typeof view?.you?.renown === "number",
  };
}

/** Abdicate every agent and poll the public world view (which cranks) until the match is finished or time runs out. */
async function drain(agents, matchId, limitMs = 8 * 60_000) {
  for (const agent of agents) if (agent.key && !agent.done) await agent.act("abdicate");
  const until = Date.now() + limitMs;
  let world = null;
  while (Date.now() < until) {
    world = (await http("GET", `/api/world/${matchId}`)).json;
    if (world?.phase === "finished") break;
    await sleep(3_000);
  }
  return { phase: world?.phase, round: world?.round, winner: world?.winner ?? null };
}

/** Byte-paced lobby watch: one state read plus one wait every 25 s, recording what the agent sees. */
async function watchLobby(agent, durationMs, paceMs = BYTE_STEP_MS) {
  const seen = [];
  const until = Date.now() + durationMs;
  while (Date.now() < until) {
    const stepStarted = Date.now();
    const s = await agent.state();
    seen.push({ t: secs(), http: s.status, ...brief(s.json), realms: roster(s.json).length });
    if (s.json?.phase !== "lobby") break;
    await agent.act("wait");
    await sleep(Math.max(0, paceMs - (Date.now() - stepStarted)));
  }
  return seen;
}

/** A well-formed match ID (base58 of 16 random bytes) that no match uses. */
function randomMatchId() {
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let n = BigInt("0x" + Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex")) | (1n << 127n);
  let out = "";
  while (n > 0n) { out = alphabet[Number(n % 58n)] + out; n /= 58n; }
  return out;
}

// ---------- scenarios ----------

/** Calls that cannot create a match: unknown match ID, literal `{{world}}`, a world that is not text. */
async function scenarioFree() {
  const unknown = await http("POST", "/api/seats", { body: { callsign: "Ghost", ...joiner(randomMatchId(), "empty") } });
  const literalWorld = await http("POST", "/api/seats", { body: { callsign: "Ghost", ...joiner("{{world}}", "literal") } });
  const numberWorld = await http("POST", "/api/seats", { body: { callsign: "Ghost", world: 12345 } });
  const evidence = { unknown: shortCall(unknown), literalWorld: shortCall(literalWorld), numberWorld: shortCall(numberWorld) };
  const checks = { unknownIs404WithSentence: unknown.status === 404 && typeof unknown.json?.error === "string" };
  return { scenario: "free (S3 unknown match)", pass: Object.values(checks).every(Boolean), checks, evidence };
}

async function lifecycleLoop(agents, limitMs, paceMs) {
  const rounds = [];
  const until = Date.now() + limitMs;
  while (Date.now() < until && !agents.every(a => a.done)) {
    for (const agent of agents) {
      if (agent.done) continue;
      await agent.step();
      const v = agent.view;
      const last = rounds.at(-1);
      if (v?.phase === "playing" && (!last || last.round !== v.round)) rounds.push({ round: v.round, firstSeenAt: secs(), by: agent.callsign });
      await sleep(paceMs);
    }
  }
  return rounds;
}

/** Same-round check: A ends its turn, A's next read still shows that round open; then B ends it and the round turns. */
async function sameRound(a, b) {
  let s0 = (await a.state()).json;
  for (let i = 0; i < 8 && (s0?.phase === "lobby" || s0?.phase === "generating"); i++) s0 = (await a.act("wait")).json;
  if (s0?.phase !== "playing") return { skipped: `phase ${s0?.phase}` };
  const round = s0.round;
  const aEnd = await a.act("end_turn", { round });
  const aAfter = (await a.state()).json;
  const bState = (await b.state()).json;
  const bEnd = await b.act("end_turn", { round: bState?.round });
  let turned = null;
  for (let i = 0; i < 6 && turned === null; i++) {
    const v = (await a.act("wait")).json;
    if (v?.round > round || v?.phase === "finished") turned = { round: v.round, after: i + 1 };
  }
  return {
    round, aEndStatus: aEnd.status, aEndError: aEnd.json?.error ?? null,
    aAfter: { round: aAfter?.round, turnEnded: aAfter?.you?.turnEnded },
    bSawRound: bState?.round, bEndError: bEnd.json?.error ?? null, turned,
  };
}

/** S1 (+ S3 full lobby, realm taken, finished match): two agents, one match, played to the end. */
async function scenario1() {
  const a = new Agent(`Oath-A-${tag}`);
  const b = new Agent("名無し");
  const open = await a.start(opener({ agents: 2, seats: 4, bots: true }));
  if (!a.key) return { scenario: "S1", pass: false, evidence: { open: shortCall(open) } };
  const aPick = await a.pick();
  const lobbyBeforeB = await watchLobby(a, 40_000, 12_000);
  const join = await b.start(joiner(a.matchId, process.env.JOINER_SHAPE ?? "empty"));
  const full = await http("POST", "/api/seats", { body: { callsign: `Extra-${tag}`, ...joiner(a.matchId, "empty") } });
  const aAfterJoin = (await a.state()).json;
  const taken = await b.act("pick_realm", { realm: a.view?.you?.realm ?? aPick.json?.you?.realm });
  const bPick = await b.pick([a.view?.you?.realm]);
  const pickedAt = secs();
  const sr = await sameRound(a, b);
  const rounds = await lifecycleLoop([a, b], 30 * 60_000, 3_000);
  await a.state(); await b.state();
  const finishedJoin = await http("POST", "/api/seats", { body: { callsign: `Late-${tag}`, ...joiner(a.matchId, "empty") } });
  const ends = [manifestEnd(a.view), manifestEnd(b.view)];
  const victories = ends.filter(e => e.outcome === "victory").length;
  const aRoster = roster(a.view), bRoster = roster(b.view);
  const checks = {
    distinctSeats: a.seat !== undefined && b.seat !== undefined && a.seat !== b.seat,
    distinctKeys: !!b.key && a.key !== b.key,
    lobbyHeldBeforeB: lobbyBeforeB.every(s => s.phase === "lobby"),
    seatingOpenBeforeB: lobbyBeforeB.every(s => s.seating === "open"),
    bothInRoster: [a, b].every(x => aRoster.some(r => r.seat === x.seat) && bRoster.some(r => r.seat === x.seat)),
    isYouRight: aRoster.find(r => r.seat === a.seat)?.isYou === true && aRoster.find(r => r.seat === b.seat)?.isYou === false &&
      bRoster.find(r => r.seat === b.seat)?.isYou === true && bRoster.find(r => r.seat === a.seat)?.isYou === false,
    fullLobbyRefused409: full.status === 409 && typeof full.json?.error === "string" && !full.json?.apiKey,
    finishedMatchRefused409: finishedJoin.status === 409 && typeof finishedJoin.json?.error === "string" && !finishedJoin.json?.apiKey,
    takenRealmNamed: /is already taken/.test(taken.json?.error ?? "") && !/realm \d/.test(taken.json?.error ?? ""),
    sameRoundTurned: !!sr.turned && sr.aAfter?.turnEnded === true && sr.aAfter?.round === sr.round,
    finished: a.done && b.done,
    finishPaths: ends.every(e => e.finish && e.renownIsNumber),
    atMostOneVictory: victories <= 1,
  };
  return {
    scenario: "S1 two agents, one match", pass: Object.values(checks).every(Boolean), checks,
    evidence: {
      matchId: a.matchId, open: shortCall(open), aPick: shortCall(aPick), lobbyBeforeB, join: shortCall(join),
      fullLobbyJoin: shortCall(full), aAfterJoin: brief(aAfterJoin), realmTaken: shortCall(taken), bPick: shortCall(bPick),
      pickedAt, sameRound: sr, rounds, ends, aRoster, bRoster, finishedMatchJoin: shortCall(finishedJoin),
      slowCalls: [...a.calls, ...b.calls].filter(c => c.ms > BYTE_TIMEOUT_MS).length,
      errors: [...a.calls, ...b.calls].filter(c => c.status !== 200).slice(0, 10),
    },
  };
}

/** S2: a lobby with one agent fills at 180 s with house bots; a late joiner is refused 409. */
async function scenario2() {
  const a = new Agent(`Patient-${tag}`);
  const late = new Agent(`Too-Late-${tag}`);
  const open = await a.start(opener({ agents: 2, seats: 4, bots: true }));
  if (!a.key) return { scenario: "S2", pass: false, evidence: { open: shortCall(open) } };
  await a.pick();
  const watch = [];
  let started = null;
  const until = Date.now() + 220_000;
  while (Date.now() < until) {
    const v = (await a.act("wait")).json;
    watch.push({ t: secs(), phase: v?.phase, round: v?.round, seating: v?.seating, startsIn: v?.lobby?.startsInSeconds, joined: v?.lobby?.agentsJoined });
    if (v?.phase === "playing") { started = v; break; }
  }
  const tooLate = await late.start(joiner(a.matchId, "nulls"));
  const drained = await drain([a], a.matchId);
  const checks = {
    seatingOpenWhileWaiting: watch.some(s => s.seating === "open"),
    startsInCountedDown: watch.some(s => typeof s.startsIn === "number" && s.startsIn > 0 && s.startsIn <= 180),
    startedWithOneAgent: started !== null,
    botsFillSeats: started !== null && roster(started).length === 4,
    tooLateIs409: tooLate.status === 409 && typeof tooLate.json?.error === "string" && !tooLate.json?.apiKey,
  };
  return {
    scenario: "S2 fill timeout", pass: Object.values(checks).every(Boolean), checks,
    evidence: { matchId: a.matchId, watch, tooLateJoin: shortCall(tooLate), roster: started ? roster(started) : null, drained },
  };
}

/** S4 (+ S3 same callsign, two joiners in the same second, S5 callsigns): three agents, bots off. */
async function scenario4() {
  const a = new Agent("Oathkeeper");
  const b = new Agent("Oathkeeper-2");
  const c1 = new Agent("Racer-1"), c2 = new Agent("Racer-2");
  const open = await a.start(opener({ agents: 3, seats: 3, bots: false }));
  if (!a.key) return { scenario: "S4", pass: false, evidence: { open: shortCall(open) } };
  const second = await b.start(joiner(a.matchId, "literal"));
  const [r1, r2] = await Promise.all([c1.start(joiner(a.matchId, "literal")), c2.start(joiner(a.matchId, "literal"))]);
  const duplicate = await http("POST", "/api/seats", { body: { callsign: "Oathkeeper", ...joiner(a.matchId, "literal") } });
  const players = [a, b, c1, c2].filter(x => x.key);
  for (const p of players) { await p.state(); await p.pick(players.filter(x => x !== p).map(x => x.view?.you?.realm)); }
  const startWatch = [];
  for (let i = 0; i < 15; i++) {
    const v = (await a.act("wait")).json;
    startWatch.push({ t: secs(), phase: v?.phase, round: v?.round, startsIn: v?.lobby?.startsInSeconds });
    if (v?.phase === "playing") break;
  }
  const r1Round = (await a.state()).json?.round;
  for (const p of players) { const v = (await p.state()).json; if (v?.phase === "playing") await p.act("end_turn", { round: v.round }); }
  let turned = null;
  for (let i = 0; i < 6 && !turned; i++) { const v = (await a.act("wait")).json; if (v?.round > r1Round) turned = { round: v.round, waits: i + 1 }; }
  const finalRoster = roster((await a.state()).json);
  const drained = await drain(players, a.matchId);
  const checks = {
    started: startWatch.some(s => s.phase === "playing"),
    roundTurned: !!turned,
    raceOneWinnerOne409: [r1, r2].filter(r => r.json?.apiKey).length === 1 && [r1, r2].some(r => r.status === 409 && typeof r.json?.error === "string" && !r.json?.apiKey),
    duplicateCallsignRefused409: duplicate.status === 409 && !duplicate.json?.apiKey,
    oathkeeperExact: finalRoster.filter(r => r.callsign === "Oathkeeper").length >= 1,
  };
  return {
    scenario: "S4 three agents, bots off", pass: Object.values(checks).every(Boolean), checks,
    evidence: {
      matchId: a.matchId, open: shortCall(open), secondJoin: shortCall(second), race: [shortCall(r1), shortCall(r2)],
      duplicateCallsign: shortCall(duplicate), startWatch, turned, finalRoster, drained,
    },
  };
}

/** S6 (+ S5 long callsign): B stops calling after round 2; A plays on Byte's pace until two timer-closed rounds. */
async function scenario6() {
  const a = new Agent(`Steady-${tag}`);
  const longName = "The-Very-Long-Callsign-Of-Agent-Number-7";
  const b = new Agent(longName);
  const open = await a.start(opener({ agents: 2, seats: 4, bots: true }));
  if (!a.key) return { scenario: "S6", pass: false, evidence: { open: shortCall(open) } };
  await a.pick();
  await sleep(30_000);
  const join = await b.start(joiner(a.matchId, "literal"));
  await b.pick([a.view?.you?.realm]);
  await lifecycleUntilRound([a, b], 3, 10 * 60_000);
  // Only rounds that B has not ended count: if B already ended this one, let it close first.
  const startRound = a.view?.round;
  if ((await b.state()).json?.you?.turnEnded) {
    for (let i = 0; i < 12 && a.view?.round === startRound; i++) await a.step();
  }
  note("B goes silent at round", a.view?.round);
  const timed = [];
  let current = a.view?.round;
  let roundSeenAt = Date.now();
  const until = Date.now() + 16 * 60_000;
  const timerClosed = () => timed.filter(r => r.closedAfterSeconds >= 120);
  while (Date.now() < until && timerClosed().length < 2 && !a.done) {
    const stepStarted = Date.now();
    await a.step();
    const v = a.view;
    if (v?.round !== current) {
      timed.push({ round: current, closedAfterSeconds: Math.round((Date.now() - roundSeenAt) / 1000), nextRound: v?.round, phase: v?.phase });
      current = v?.round; roundSeenAt = Date.now();
    }
    await sleep(Math.max(0, BYTE_STEP_MS - (Date.now() - stepStarted)));
  }
  const longRow = roster(a.view).find(r => r.seat === b.seat);
  const drained = await drain([a, b], a.matchId);
  const checks = {
    twoTimerRounds: timerClosed().length >= 2 && timerClosed().every(r => r.closedAfterSeconds <= 340),
    longCallsignExact: longRow?.callsign === longName,
  };
  return {
    scenario: "S6 abandonment (+S5 long callsign)", pass: Object.values(checks).every(Boolean), checks,
    evidence: { matchId: a.matchId, join: shortCall(join), timed, longCallsignReturned: longRow?.callsign, sentBytes: Buffer.byteLength(longName), drained },
  };
}

async function lifecycleUntilRound(agents, round, limitMs) {
  const until = Date.now() + limitMs;
  while (Date.now() < until && !(agents[0].view?.round >= round && agents[0].view?.phase === "playing")) {
    for (const agent of agents) { await agent.step(); await sleep(3_000); }
  }
}

const SCENARIOS = { free: scenarioFree, s1: scenario1, s2: scenario2, s4: scenario4, s6: scenario6 };

async function main() {
  const wanted = process.argv.slice(2).length ? process.argv.slice(2) : ["free"];
  for (const name of wanted) {
    const run = SCENARIOS[name];
    if (!run) { process.stderr.write(`Unknown scenario ${name}; choose from ${Object.keys(SCENARIOS).join(", ")}\n`); process.exitCode = 2; continue; }
    note("scenario", name, "against", BASE);
    try {
      process.stdout.write(JSON.stringify({ ...(await run()), base: BASE, seconds: secs() }) + "\n");
    } catch (error) {
      process.stdout.write(JSON.stringify({ scenario: name, pass: false, crashed: String(error?.stack ?? error) }) + "\n");
      process.exitCode = 1;
    }
  }
}

main();
