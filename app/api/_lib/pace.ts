/**
 * Per-instance budgets for RPC methods the public endpoint limits per method and caller address (about 10 calls in
 * 10 s for the signature listing, measured on devnet). Callers that can do without a call ask first and skip it.
 */
const used = new Map<string, number[]>();

/** Takes one call of `method` if fewer than `max` were taken in the last `windowMs`. */
export function allow(method: string, max: number, windowMs: number, now = Date.now()): boolean {
  const recent = (used.get(method) ?? []).filter(time => now - time < windowMs);
  if (recent.length >= max) {
    used.set(method, recent);
    return false;
  }
  recent.push(now);
  used.set(method, recent);
  return true;
}

/** The signature listing: 6 calls in 10 s per instance, spectators and the match list together. */
export const allowListing = () => allow("getSignaturesForAddress", 6, 10_000);
