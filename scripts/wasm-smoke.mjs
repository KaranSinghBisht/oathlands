// Smoke test for the Node build of the Oathlands wasm package (Node 22, no dependencies).
// Creates a 4-seat match with two agents, plays seat 0 only from counsel.plan[0] and the other seats with the
// house bots to the end, and prints refusals, agent-view timing and size, the world-view size and the standings.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const wasm = require(path.join(here, "..", "app", "wasm", "node", "oathlands.js"));

const bytes = (fill) => new Uint8Array(32).fill(fill);
const now = 1_000n;

let state = wasm.simNew(JSON.stringify({ mode: "crown", seats: 4, agents: 2, length: "standard" }), bytes(1), now);
state = wasm.simJoin(state, bytes(2), "smoke-alpha", now);
state = wasm.simJoin(state, bytes(3), "smoke-beta", now);
const lobby = JSON.parse(wasm.agentView(state, 0, now, "smoke"));
console.log(`lobby: phase ${lobby.phase}, free realms ${lobby.freeRealms.length}, canStart ${wasm.canStart(state, now + 30n)}`);
state = wasm.simStart(state, bytes(7), now + 30n);
const t = now + 30n;
console.log(`started: phase ${wasm.phase(state)}, seat of smoke-beta ${wasm.seatOf(state, bytes(3))}`);

let rejected = 0;
let applied = 0;
let advised = 0;
let largestAgentView = 0;
const viewMs = [];

// Seat 0 plays only by copying counsel.plan[0] through parseAction, one call per fresh view.
function adviserTurn() {
  for (let step = 0; step < 40 && wasm.phase(state) === 2; step += 1) {
    const started = performance.now();
    const view = JSON.parse(wasm.agentView(state, 0, t, "smoke"));
    viewMs.push(performance.now() - started);
    const next = view.counsel.plan[0];
    if (!next || next.action === "wait") return;
    const parsed = JSON.parse(wasm.parseAction(state, 0, next.action, JSON.stringify(next.params)));
    try {
      state = wasm.simApply(state, 0, JSON.stringify(parsed.order), t);
      advised += 1;
    } catch {
      rejected += 1;
      return;
    }
    if (next.action === "end_turn") return;
  }
}

for (let round = 0; round < 40 && wasm.phase(state) === 2; round += 1) {
  for (let seat = 0; seat < 4; seat += 1) {
    if (seat === 0) {
      adviserTurn();
      continue;
    }
    const orders = JSON.parse(wasm.botTurn(state, seat, t));
    for (const order of orders) {
      try {
        state = wasm.simApply(state, seat, JSON.stringify(order), t);
        applied += 1;
      } catch {
        rejected += 1;
      }
    }
  }
  if (wasm.phase(state) === 2 && wasm.roundReady(state, t)) {
    state = wasm.simAdvance(state, t);
  }
  const view = wasm.agentView(state, 0, t, "smoke");
  largestAgentView = Math.max(largestAgentView, view.length);
}

const world = JSON.parse(wasm.worldView(state, t, "smoke", "Hv4RYJm87qQbCvKkXm4CeJMbCwzfnoL6ebF6MmJ9nu3Z"));
const worldSize = wasm.worldView(state, t, "smoke", "x").length;
const agent = JSON.parse(wasm.agentView(state, 0, t, "smoke"));
console.log(`finished: phase ${world.phase}, round ${world.round}, victory ${world.victory}, winner seat ${world.winner}`);
console.log(`orders applied ${applied} by bots and ${advised} from counsel.plan, rejected ${rejected}, moveCounter seat 0 = ${wasm.moveCounter(state, 0)}`);
viewMs.sort((a, b) => a - b);
console.log(`agentView with counsel: p50 ${viewMs[viewMs.length >> 1].toFixed(1)} ms, max ${viewMs.at(-1).toFixed(1)} ms over ${viewMs.length} views`);
console.log(`agent view: largest ${largestAgentView} bytes; world view ${worldSize} bytes`);
console.log(`seat 0 status ${agent.you.status}, outcome ${agent.you.outcome}`);
console.log(`parseAction: ${wasm.parseAction(state, 0, "move", JSON.stringify({ army: "9", to: "Z99" }))}`);
console.log("standings:");
for (const r of [...world.realms].sort((a, b) => a.rank - b.rank)) {
  console.log(`  ${r.rank}. ${r.realm.padEnd(12)} ${r.callsign.padEnd(18)} renown ${String(r.renown).padStart(3)} cities ${r.cities} tiles ${r.tiles} ${r.status}`);
}
if (world.phase !== "finished" || rejected > 0) {
  console.error("smoke test failed");
  process.exit(1);
}
