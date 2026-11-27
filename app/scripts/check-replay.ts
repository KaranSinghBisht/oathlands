// Drives the browser replay's ReplayDriver with the Node build of the engine and checks every match finishes,
// with each world view passing check-world. Run from app/:
//   npx esbuild scripts/check-replay.ts --bundle --platform=node --format=esm --outfile=node_modules/.cache/check-replay.mjs
//   node node_modules/.cache/check-replay.mjs

import { createRequire } from "node:module";
import path from "node:path";
import { ReplayDriver, type Engine, type LocalConfig } from "../src/replay/driver";

const require = createRequire(import.meta.url);
const engine = require(path.resolve("wasm/node/oathlands.js")) as Engine;
const say = (line: string): void => void process.stdout.write(`${line}\n`);

interface Tally {
  orders: number;
  quiet: number;
  rounds: number;
  refused: number;
  maxView: number;
  ms: number;
}

function play(cfg: LocalConfig): Tally {
  const t0 = performance.now();
  const driver = new ReplayDriver(engine, cfg, `local-${cfg.seed}`);
  driver.start();
  const tally: Tally = { orders: 0, quiet: 0, rounds: 0, refused: 0, maxView: 0, ms: 0 };
  for (let guard = 0; guard < 50_000; guard += 1) {
    const step = driver.step();
    if (step.refused) tally.refused += 1;
    if (step.kind === "done") break;
    if (step.kind === "order") tally.orders += 1;
    if (step.kind === "quiet") tally.quiet += 1;
    if (step.kind === "round") tally.rounds += 1;
    if (step.kind !== "quiet") tally.maxView = Math.max(tally.maxView, driver.view().length);
  }
  tally.ms = performance.now() - t0;
  const final = JSON.parse(driver.view()) as { phase: string; round: number; victory: string | null; winner: number | null };
  const verdict = final.phase === "finished" ? "ok" : "NOT FINISHED";
  say(`${verdict} seed ${cfg.seed} ${cfg.seats} seats ${cfg.map}/${cfg.length}: round ${final.round}, ${final.victory} ` +
    `winner ${String(final.winner)}; ${tally.orders} visible orders, ${tally.quiet} quiet, ${tally.rounds} rounds, ` +
    `${tally.refused} refused, largest view ${tally.maxView} B, ${tally.ms.toFixed(0)} ms`);
  if (final.phase !== "finished") process.exitCode = 1;
  return tally;
}

const configs: LocalConfig[] = [
  { seed: 1, seats: 4, map: "standard", length: "standard", skipRounds: 0 },
  { seed: 2, seats: 6, map: "large", length: "standard", skipRounds: 0 },
  { seed: 3, seats: 8, map: "large", length: "standard", skipRounds: 0 },
  { seed: 4, seats: 5, map: "standard", length: "skirmish", skipRounds: 0 },
  { seed: 7, seats: 8, map: "large", length: "standard", skipRounds: 5 },
];
const tallies = configs.map(play);
const perOrder = tallies.reduce((n, t) => n + t.orders, 0) / configs.length;
say(`average visible orders per match: ${perOrder.toFixed(0)} (about ${(perOrder / 4 / 60).toFixed(1)} minutes at 4 a second)`);
