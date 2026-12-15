// Local replay addresses: /watch/local-<seed>?seats=4..8&map=standard|large&length=skirmish|standard&skip=<rounds>.
// Old /watch/demo-<seats> links map onto a local replay with that many seats.

import type { LocalConfig } from "./driver";

const LOCAL_ID = /^local-(\d{1,9})$/i;
// Anchored: a real match ID is base58 and never contains "-", so "demo" alone or "demo-…" cannot collide with one.
const DEMO_ID = /^demo(?:-(\d)?[\w-]*)?$/i;

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

function intParam(search: URLSearchParams, key: string, lo: number, hi: number, fallback: number): number {
  const raw = Number(search.get(key));
  return Number.isInteger(raw) && raw >= lo && raw <= hi ? raw : fallback;
}

export function isLocalId(matchId: string): boolean {
  return LOCAL_ID.test(matchId) || DEMO_ID.test(matchId);
}

/** Null when the match ID is not a local replay. */
export function localConfig(matchId: string, search: URLSearchParams): LocalConfig | null {
  const local = LOCAL_ID.exec(matchId);
  const demo = local ? null : DEMO_ID.exec(matchId);
  if (!local && !demo) return null;
  const demoSeats = demo?.[1] ? Number(demo[1]) : 6;
  const seats = intParam(search, "seats", 4, 8, Math.min(8, Math.max(4, demoSeats)));
  const mapParam = search.get("map");
  const map = mapParam === "standard" || mapParam === "large" ? mapParam : seats >= 6 ? "large" : "standard";
  return {
    seed: local ? Number(local[1]) : hash(matchId.toLowerCase()),
    seats,
    map,
    length: search.get("length") === "skirmish" ? "skirmish" : "standard",
    skipRounds: intParam(search, "skip", 0, 16, 0),
  };
}

export function initialSpeed(search: URLSearchParams): number {
  const s = Number(search.get("speed"));
  return s === 2 || s === 4 ? s : 1;
}

export function randomLocalPath(seats = 6): string {
  const seed = Math.floor(Math.random() * 1_000_000);
  return `/watch/local-${seed}?seats=${seats}&map=${seats >= 6 ? "large" : "standard"}`;
}
