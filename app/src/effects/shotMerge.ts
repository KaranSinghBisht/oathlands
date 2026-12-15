// How long a follow caption stays up, and how several orders from one world view become one caption.

import { cleanText } from "../data/sanitize";
import type { FollowShot } from "./readout";

const HOLD_BASE_MS = 2500;
const HOLD_PER_CHAR_MS = 45;
const HOLD_MAX_MS = 8000;
/** No hold, cut short or not, asks for faster reading than this; past the cap a caption is simply long. */
const READ_FLOOR_MS = 25;
const FLOOR_CAP_MS = 10_000;
/** A shot with a banner has two things to read. */
const BANNER_MIN_MS = 4000;
/** Below this many waiting shots a hold is cut to 80%; at or above it, to 60%. */
const LONG_QUEUE = 3;
const MERGED_WHY_MAX = 280;

/** Reading time for the caption's visible text, shortened while other shots wait. */
export function holdMs(shot: FollowShot, waiting: number): number {
  const chars = shot.text.length + (shot.why?.length ?? 0);
  const least = Math.max(shot.banner ? BANNER_MIN_MS : HOLD_BASE_MS, Math.min(FLOOR_CAP_MS, READ_FLOOR_MS * chars));
  const full = Math.max(least, Math.min(HOLD_MAX_MS, HOLD_BASE_MS + HOLD_PER_CHAR_MS * chars));
  if (waiting <= 0) return full;
  const factor = waiting >= LONG_QUEUE ? 0.6 : 0.8;
  return Math.max(least, Math.round(full * factor));
}

function stripEnd(text: string): string {
  return text.replace(/[.!]\s*$/, "");
}

/** "Ashkar marched to G5." after "Ashkar built a farm at E9." reads "marched to G5". */
function clause(shot: FollowShot): string {
  const text = stripEnd(shot.text);
  const prefix = `${shot.actor} `;
  return shot.actor && text.startsWith(prefix) ? text.slice(prefix.length) : text;
}

export function mergedText(parts: FollowShot[]): string {
  const [first, ...rest] = parts;
  if (!first) return "";
  if (rest.length === 0) return first.text;
  return `${stripEnd(first.text)}, then ${rest.map(clause).join(", then ")}.`;
}

/** One caption for several orders: the sentences joined in order, every reason kept, every tile in frame. */
export function mergeShots(parts: FollowShot[]): FollowShot {
  const first = parts[0];
  const last = parts[parts.length - 1];
  const whys = parts.map((p) => p.why).filter((w): w is string => !!w);
  return {
    ...first,
    id: `merged-${first.seq}-${last.seq}`,
    seq: last.seq,
    text: mergedText(parts),
    why: whys.length ? cleanText(whys.join(" · "), MERGED_WHY_MAX) : null,
    note: parts.find((p) => p.note)?.note ?? null,
    legs: parts.flatMap((p) => p.legs),
    seqs: parts.flatMap((p) => p.seqs),
    frame: [...new Set(parts.flatMap((p) => p.frame))],
    parts,
  };
}
