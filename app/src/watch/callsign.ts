// Which realm `?as=<callsign>` names. Byte fills `as` with the callsign it deployed with; the chain keeps at most 24
// bytes of it (app/api/_lib/input.ts cleanCallsign), and two seats may differ only by case.

import { cleanText } from "../data/sanitize";
import type { Realm } from "../data/types";

const CHAIN_BYTES = 24;
const CONTROL = /\p{Cc}/gu;
const encoder = new TextEncoder();

export interface AsTarget {
  /** The text asked for, cleaned for display; empty when `as` was not given. */
  asked: string;
  seat: number | null;
  /** Several realms match equally well, so none is chosen. */
  ambiguous: boolean;
}

/** The first 24 UTF-8 bytes in whole characters, as the relay stores a callsign. */
export function chainCut(text: string): string {
  let used = 0;
  let out = "";
  for (const char of text) {
    used += encoder.encode(char).length;
    if (used > CHAIN_BYTES) break;
    out += char;
  }
  return out;
}

type Pick = { seat: number | null; ambiguous: boolean } | null;

function only(realms: Realm[], test: (callsign: string) => boolean): Pick {
  const hits = realms.filter((r) => test(r.callsign));
  if (hits.length === 0) return null;
  return hits.length === 1 ? { seat: hits[0].seat, ambiguous: false } : { seat: null, ambiguous: true };
}

function match(realms: Realm[], wanted: string): Pick {
  const lower = wanted.toLowerCase();
  return only(realms, (c) => c === wanted) ?? only(realms, (c) => c.toLowerCase() === lower);
}

/** Exact callsign first, then a single case-insensitive match, then the same two on the stored 24-byte cut. */
export function resolveAs(realms: Realm[], raw: string | null): AsTarget {
  const given = (raw ?? "").slice(0, 200).replace(CONTROL, "");
  // The world view's callsigns went through cleanText, so the asked name must too.
  const full = cleanText(given, 200);
  if (!full) return { asked: "", seat: null, ambiguous: false };
  const asked = cleanText(given, 40);
  const cut = cleanText(chainCut(given), 200);
  const hit = match(realms, full) ?? (cut !== full ? match(realms, cut) : null);
  return { asked, seat: hit?.seat ?? null, ambiguous: hit?.ambiguous ?? false };
}
