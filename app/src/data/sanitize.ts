// Text from the API is rendered as plain text nodes only. This strips control and bidi-override characters and
// clamps length so a hostile `why` or callsign can't break the layout.

const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

export function cleanText(value: unknown, max = 240): string {
  if (typeof value !== "string") return "";
  const stripped = value.replace(CONTROL, "").replace(/\s+/g, " ").trim();
  return stripped.length > max ? `${stripped.slice(0, max - 1)}…` : stripped;
}

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export function cleanColor(value: unknown, fallback: string): string {
  return typeof value === "string" && HEX_COLOR.test(value) ? value : fallback;
}

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,90}$/;

export function cleanSignature(value: unknown): string | null {
  return typeof value === "string" && BASE58.test(value) ? value : null;
}

export function cleanInt(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : fallback;
}

export function shortSig(sig: string): string {
  return sig.length > 12 ? `${sig.slice(0, 6)}…${sig.slice(-6)}` : sig;
}
