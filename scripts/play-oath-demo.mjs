// Plays one devnet match with two scripted agents to show an oath made and broken, for the demo video.
//
//   RELAY_BASE_URL=https://oathlands-game.vercel.app node scripts/play-oath-demo.mjs [out.json]
//
// Both agents lean on their advisers (`follow_counsel`). The first marches a scouting party toward the second
// until they meet, offers a five-round truce, and two rounds after it is signed declares war on its partner.
// Prints what happened and writes { matchId, truceRound, breakRound, signature } to out.json.
import { writeFileSync } from "node:fs";

const base = (process.env.RELAY_BASE_URL ?? "").replace(/\/+$/, "");
const outFile = process.argv[2];
if (!base) {
  process.stderr.write("Usage: RELAY_BASE_URL=<url> node scripts/play-oath-demo.mjs [out.json]\n");
  process.exit(2);
}

const BREAK_AFTER_ROUNDS = 2;
const MARCH_ORDERS = 2;
const say = line => process.stdout.write(`${line}\n`);

async function call(method, path, key, body) {
  const response = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${method} ${path} answered ${response.status}: ${text.slice(0, 200)}`);
  }
}

const act = (agent, action, body = {}) => call("POST", `/api/act/${action}`, agent.key, body);

function place(tile) {
  return { x: tile.charCodeAt(0) - 65, y: Number(tile.slice(1)) };
}

function gap(a, b) {
  const [p, q] = [place(a), place(b)];
  return Math.hypot(p.x - q.x, p.y - q.y);
}

/** The plain move that brings one of the realm's armies closest to the target tile. */
function marchStep(state, target, visited) {
  const cities = new Set((state.cities ?? []).map(city => city.tile));
  let best = null;
  for (const army of state.armies ?? []) {
    for (const move of army.moves ?? []) {
      if (move.kind !== "move" || visited.has(move.to)) continue;
      const score = gap(move.to, target);
      if (!best || score < best.score) best = { score, army, to: move.to, share: cities.has(army.tile) ? "half" : "all" };
    }
  }
  return best;
}

function partner(state, realm) {
  return (state.realms ?? []).find(entry => entry.realm === realm);
}

/** The betrayer's own moves for this turn, before it hands the rest to its advisers. */
async function betrayerTurn(agent, state, story) {
  const other = partner(state, story.victim);
  if (!other?.met && state.you.ordersLeft > 0) {
    for (let i = 0; i < MARCH_ORDERS; i += 1) {
      const step = marchStep(state, story.victimCapital, story.visited);
      if (!step) break;
      story.visited.add(step.to);
      state = await act(agent, "move", { army: String(step.army.id), to: step.to, share: step.share, why: "Scouts ride for the far border." });
      if (state.error) break;
      if (partner(state, story.victim)?.met) break;
    }
  }
  const now = partner(state, story.victim);
  if (now?.met && !story.offered && now.stance === "peace") {
    state = await act(agent, "propose_treaty", {
      realm: story.victim, kind: "truce", rounds: "5", why: "A quiet border while we both grow.",
    });
    story.offered = !state.error;
    say(`r${state.round} ${agent.name} offers ${story.victim} a truce${state.error ? `: ${state.error}` : ""}`);
  }
  if (story.truceRound && !story.breakRound && state.round >= story.truceRound + BREAK_AFTER_ROUNDS) {
    state = await act(agent, "declare_war", {
      realm: story.victim, why: "The truce has served its purpose. Their capital is lightly held.",
    });
    if (!state.error) story.breakRound = state.round;
    say(`r${state.round} ${agent.name} declares war on its truce partner${state.error ? `: ${state.error}` : ""}`);
  }
  return state;
}

/** The other agent accepts the truce when it is offered. */
async function victimTurn(agent, state, story) {
  const offer = (state.offers ?? []).find(entry => entry.from === story.betrayer && entry.kind === "truce");
  if (!offer || story.truceRound) return state;
  const answered = await act(agent, "answer_treaty", {
    realm: story.betrayer, answer: "accept", why: "Peace in the west lets us look east.",
  });
  if (!answered.error) story.truceRound = answered.round;
  say(`r${answered.round} ${agent.name} accepts the truce${answered.error ? `: ${answered.error}` : ""}`);
  return answered;
}

async function finishTurn(agent, state) {
  for (let i = 0; i < 12 && state.phase === "playing" && !state.you.turnEnded; i += 1) {
    state = await act(agent, "follow_counsel");
  }
  return state;
}

async function openMatch() {
  const first = await call("POST", "/api/seats", null, {
    callsign: "Marlowe", world: "", mode: "crown", seats: 4, agents: 2, map: "small", length: "skirmish", bots: true,
  });
  if (!first.apiKey) throw new Error(`No seat: ${JSON.stringify(first).slice(0, 200)}`);
  const second = await call("POST", "/api/seats", null, { callsign: "Isolde", world: first.matchId });
  if (!second.apiKey) throw new Error(`No second seat: ${JSON.stringify(second).slice(0, 200)}`);
  return { matchId: first.matchId, agents: [{ name: "Marlowe", key: first.apiKey }, { name: "Isolde", key: second.apiKey }] };
}

async function waitForPlay(agents) {
  for (const agent of agents) await act(agent, "follow_counsel");
  for (let i = 0; i < 60; i += 1) {
    const state = await act(agents[0], "wait");
    if (state.phase === "playing") return;
  }
  throw new Error("The match did not start.");
}

async function oathSignature(matchId) {
  const world = await call("GET", `/api/world/${matchId}`);
  const event = (world.events ?? []).find(entry => entry.kind === "oath_broken");
  return event ? { signature: event.signature, text: event.text } : null;
}

async function main() {
  const { matchId, agents } = await openMatch();
  say(`match ${matchId}`);
  await waitForPlay(agents);
  const [first, second] = await Promise.all(agents.map(agent => call("GET", "/api/state", agent.key)));
  const story = {
    betrayer: first.you.realm, victim: second.you.realm, victimCapital: second.cities[0].tile,
    visited: new Set(), offered: false, truceRound: null, breakRound: null, proof: null,
  };
  say(`${story.betrayer} (Marlowe) and ${story.victim} (Isolde, capital ${story.victimCapital})`);
  let last = first;
  for (let turn = 0; turn < 200 && last.phase !== "finished"; turn += 1) {
    for (const [index, agent] of agents.entries()) {
      let state = await call("GET", "/api/state", agent.key);
      if (state.phase === "finished") { last = state; break; }
      if (state.phase !== "playing" || state.you.turnEnded) { last = await act(agent, "wait"); continue; }
      state = index === 0 ? await betrayerTurn(agent, state, story) : await victimTurn(agent, state, story);
      last = await finishTurn(agent, state);
    }
    if (story.breakRound && !story.proof) story.proof = await oathSignature(matchId);
  }
  const table = (last.realms ?? []).map(r => `${r.rank}. ${r.realm} ${r.renown} (oaths broken ${r.oathsBroken})`).join(" | ");
  say(`FINAL ${last.phase}: truce r${story.truceRound}, broken r${story.breakRound} :: ${table}`);
  say(`proof ${JSON.stringify(story.proof)}`);
  const result = { matchId, betrayer: story.betrayer, victim: story.victim, truceRound: story.truceRound,
    breakRound: story.breakRound, signature: story.proof?.signature ?? null, text: story.proof?.text ?? null };
  if (outFile && story.breakRound && last.phase === "finished") writeFileSync(outFile, `${JSON.stringify(result, null, 2)}\n`);
  say(JSON.stringify(result));
}

main().catch(error => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
