// How each chronicle event kind is treated: which map effect it plays, and how loud its chronicle line is. Kinds
// follow the engine's list (crates/wasm/src/events.rs). An unknown kind gets a plain chronicle line and no effect.

export type CueKind =
  | "battle"
  | "repulse"
  | "pillage"
  | "capture"
  | "founded"
  | "upgrade"
  | "age"
  | "contact"
  | "ruin"
  | "treaty"
  | "oath"
  | "war"
  | "renounce"
  | "tribute"
  | "eliminated"
  | "built"
  | "walls"
  | "wonder"
  | "recruit"
  | "market"
  | "research"
  | "trade";

export type Loudness = "loud" | "normal" | "quiet" | "hidden" | "divider";

interface Treatment {
  cue: CueKind | null;
  chronicle: Loudness;
  /** Drawn in blood red in the chronicle. */
  blood?: boolean;
}

const KINDS: Record<string, Treatment> = {
  moved: { cue: null, chronicle: "quiet" },
  explored: { cue: null, chronicle: "hidden" },
  battle_won: { cue: "battle", chronicle: "loud" },
  battle_lost: { cue: "repulse", chronicle: "loud" },
  city_captured: { cue: "capture", chronicle: "loud", blood: true },
  pillaged: { cue: "pillage", chronicle: "normal" },
  recruited: { cue: "recruit", chronicle: "quiet" },
  built: { cue: "built", chronicle: "normal" },
  city_founded: { cue: "founded", chronicle: "loud" },
  city_upgraded: { cue: "upgrade", chronicle: "normal" },
  researched: { cue: "research", chronicle: "quiet" },
  age_advanced: { cue: "age", chronicle: "loud" },
  treaty_offered: { cue: null, chronicle: "quiet" },
  treaty_signed: { cue: "treaty", chronicle: "loud" },
  treaty_refused: { cue: null, chronicle: "normal" },
  war_declared: { cue: "war", chronicle: "loud", blood: true },
  oath_broken: { cue: "oath", chronicle: "loud", blood: true },
  alliance_renounced: { cue: "renounce", chronicle: "loud" },
  tribute_sent: { cue: "tribute", chronicle: "normal" },
  traded: { cue: "trade", chronicle: "quiet" },
  ruin_taken: { cue: "ruin", chronicle: "normal" },
  first_contact: { cue: "contact", chronicle: "loud" },
  realm_eliminated: { cue: "eliminated", chronicle: "loud", blood: true },
  round_advanced: { cue: null, chronicle: "divider" },
  match_won: { cue: null, chronicle: "loud" },
  abdicated: { cue: null, chronicle: "loud" },
  turn_ended: { cue: null, chronicle: "hidden" },
  silenced: { cue: null, chronicle: "loud" },
};

const UNKNOWN: Treatment = { cue: null, chronicle: "normal" };

export function treatmentOf(kind: string): Treatment {
  return KINDS[kind] ?? UNKNOWN;
}

/** `built` covers improvements, walls and wonders; the sentence tells them apart. */
export function builtCue(
  text: string,
  improvement: string | undefined,
): CueKind {
  if (improvement === "market" || /\bmarket\b/i.test(text)) return "market";
  if (/\braised walls\b/i.test(text)) return "walls";
  if (improvement === "wonder" || /\braised (the|a wonder)\b/i.test(text))
    return "wonder";
  return "built";
}

/** "X defeated Y at H6, losing 3 and killing 2." → { lost: 3, killed: 2 } */
export function battleLosses(
  text: string,
): { lost: number; killed: number } | null {
  const m = /losing (\d{1,4}) and killing (\d{1,4})/i.exec(text);
  return m ? { lost: Number(m[1]), killed: Number(m[2]) } : null;
}

/** The Renown a capture or a broken oath moved, from "(+15 Renown)" or "(-8 Renown)". */
export function renownDelta(text: string): number | null {
  const m = /\(([+-−]?\d{1,3}) Renown\)/i.exec(text);
  return m ? Number(m[1].replace("−", "-")) : null;
}

/** "entered the Age of Banners." → "Age of Banners" */
export function ageName(text: string): string | null {
  const m = /entered the (Age of [A-Z][a-z]+)/.exec(text);
  return m ? m[1] : null;
}
