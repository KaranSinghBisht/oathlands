// Plays real bot-only matches with the Node build of the engine (app/wasm/node) and saves world views at chosen
// rounds to app/fixtures/real-*.json. Run from app/: `node scripts/real-fixtures.mjs`. Node 22, no dependencies.
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const wasm = require(path.join(here, "..", "wasm", "node", "oathlands.js"));
const outDir = path.join(here, "..", "fixtures");
const PROGRAM_ID = "Hv4RYJm87qQbCvKkXm4CeJMbCwzfnoL6ebF6MmJ9nu3Z";
const START = 1_700_000_000n;

const fill = (n) => new Uint8Array(32).fill(n);
const seedBytes = (seed) => {
  const b = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) b[i] = (seed * 131 + i * 17) & 0xff;
  return b;
};

function save(name, state, now) {
  const json = wasm.worldView(state, now, `fixture-${name}`, PROGRAM_ID);
  writeFileSync(path.join(outDir, `real-${name}.json`), `${json}\n`);
  process.stdout.write(`wrote real-${name}.json (${json.length} bytes)\n`);
  // CONTRACT.md §5 points at fixtures/world.json as the example world view: a Standard 4-realm match, mid-game.
  if (name === "std4-r9") {
    writeFileSync(path.join(outDir, "world.json"), `${JSON.stringify(JSON.parse(json), null, 1)}\n`);
    process.stdout.write("wrote world.json (pretty copy of real-std4-r9)\n");
  }
}

/** Plays one round: every pending bot plans and applies its orders, then the round advances. */
function playRound(state, now) {
  let s = state;
  let rejected = 0;
  for (const seat of wasm.pendingBots(s)) {
    for (const order of JSON.parse(wasm.botTurn(s, seat, now))) {
      try {
        s = wasm.simApply(s, seat, JSON.stringify(order), now);
      } catch {
        rejected += 1;
      }
    }
  }
  if (wasm.phase(s) === 2 && wasm.roundReady(s, now)) s = wasm.simAdvance(s, now);
  return { state: s, rejected };
}

function roundOf(state) {
  return JSON.parse(wasm.worldView(state, START, "x", "x")).round;
}

function playMatch({ name, seats, map, length, seed, saveAt, saveFinal = true }) {
  let s = wasm.simNew(JSON.stringify({ mode: "crown", seats, agents: 0, bots: true, map, length }), fill(1), START);
  s = wasm.simStart(s, seedBytes(seed), START);
  let now = START;
  let rejected = 0;
  const wanted = new Set(saveAt);
  for (let guard = 0; guard < 40 && wasm.phase(s) === 2; guard += 1) {
    const round = roundOf(s);
    if (wanted.has(round)) {
      save(`${name}-r${round}`, s, now + 30n);
      wanted.delete(round);
    }
    now += 60n;
    const step = playRound(s, now);
    s = step.state;
    rejected += step.rejected;
  }
  if (saveFinal) save(`${name}-finished`, s, now);
  if (rejected > 0) process.stderr.write(`${name}: ${rejected} orders rejected\n`);
}

function lobby() {
  let s = wasm.simNew(JSON.stringify({ mode: "crown", seats: 6, agents: 3, bots: true, map: "large", length: "standard" }), fill(1), START);
  s = wasm.simJoin(s, fill(2), "byte-kestrel", START);
  s = wasm.simJoin(s, fill(3), "claude-ember", START);
  s = wasm.simPickRealm(s, 0, 3);
  save("lobby", s, START + 5n);
}

mkdirSync(outDir, { recursive: true });
lobby();
playMatch({ name: "std4", seats: 4, map: "standard", length: "standard", seed: 4, saveAt: [1, 9] });
playMatch({ name: "large6", seats: 6, map: "large", length: "standard", seed: 6, saveAt: [10], saveFinal: false });
playMatch({ name: "large8", seats: 8, map: "large", length: "standard", seed: 8, saveAt: [1, 9, 15] });
