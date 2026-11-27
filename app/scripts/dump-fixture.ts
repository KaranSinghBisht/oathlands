// Plays scripted mock matches to the end, prints a timeline of the loud moments for each, and writes
// app/fixtures/mock-demo6.json (demo-6 at round 11). Run with `npm run fixture`. The real engine's fixtures, including
// fixtures/world.json, come from scripts/real-fixtures.mjs.

import { mkdirSync, writeFileSync } from "node:fs";
import { MockMatch } from "../src/mock/index";
import type { GameEvent } from "../src/data/types";

const say = (...parts: string[]): void => void process.stdout.write(`${parts.join(" ")}\n`);

const LOUD = new Set([
  "first_contact", "treaty_signed", "war_declared", "oath_broken", "battle_won", "battle_lost", "city_captured",
  "pillaged", "city_founded", "age_advanced", "realm_eliminated", "match_won", "ruin_taken",
]);

function play(matchId: string): void {
  const m = new MockMatch(matchId);
  const seen = new Set<number>();
  const counts: Record<string, number> = {};
  const loud: string[] = [];
  let ticks = 0;
  while (!m.finished && ticks < 200) {
    const w = m.next();
    ticks += 1;
    for (const e of w.events as GameEvent[]) {
      if (seen.has(e.seq)) continue;
      seen.add(e.seq);
      counts[e.kind] = (counts[e.kind] ?? 0) + 1;
      if (LOUD.has(e.kind) && e.kind !== "city_founded" && e.kind !== "pillaged") loud.push(`  r${e.round} ${e.kind}: ${e.text}`);
    }
  }
  const final = m.current();
  say(`\n== ${matchId}: ${ticks} ticks, phase ${final.phase}, winner seat ${String(final.winner)} (${final.victory})`);
  say(loud.slice(0, 40).join("\n"));
  say("  counts:", JSON.stringify(counts));
  const missing = [...LOUD].filter((k) => !counts[k]);
  say("  missing loud kinds:", missing.length ? missing.join(", ") : "none");
}

for (const id of process.argv.slice(2).length ? process.argv.slice(2) : ["demo-4", "demo-6", "demo-8", "demo-x1"]) play(id);

const fixture = new MockMatch("demo-6", 30).current();
mkdirSync("fixtures", { recursive: true });
writeFileSync("fixtures/mock-demo6.json", `${JSON.stringify(fixture)}\n`);
say(`\nwrote fixtures/mock-demo6.json (round ${fixture.round}, ${JSON.stringify(fixture).length} bytes)`);
