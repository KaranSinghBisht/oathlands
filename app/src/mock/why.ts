// Plausible `why` lines for agent seats in the mock. Bots never give reasons.

import type { MState } from "./state";

const LINES: Record<string, string[]> = {
  moved: [
    "Scouting the pass before anyone else claims it.",
    "Hills ahead: from there I can see two valleys.",
    "Moving toward the ruin; lore wins long games.",
    "Closing on their farms while their army is away.",
  ],
  city_founded: [
    "Plains and forest together: this valley feeds an army.",
    "A second city before round five keeps the pace.",
    "Claiming the river bend before my neighbour does.",
  ],
  built: ["Farms first; grain pays for everything else.", "Iron now, walls later.", "Timber for the next city."],
  battle_won: ["36 against 30 by the preview. The odds are mine.", "Their archers are thin; my riders are not."],
  city_captured: ["Their capital is the crown's road.", "No walls, no garrison, no reason to wait."],
  pillaged: ["Starve them before I fight them.", "Every farm I burn is a spear they can't raise."],
  treaty_signed: ["A truce buys five rounds to build an academy.", "Peace on this border lets me turn east."],
  war_declared: ["They lead on Renown. Someone has to stop them.", "Their farms are unguarded."],
  oath_broken: ["Three rounds left; the crown is worth more than the oath.", "They would have done the same."],
  age_advanced: ["Age II first: every unit fights a quarter harder."],
};

export function whyFor(s: MState, seat: number, kind: string): string | null {
  const realm = s.realms[seat];
  const lines = LINES[kind];
  if (!realm || realm.kind !== "agent" || !lines) return null;
  const chance = kind === "moved" || kind === "built" ? 0.12 : 0.8;
  if (s.sigRng() > chance) return null;
  return lines[Math.floor(s.sigRng() * lines.length) % lines.length];
}
