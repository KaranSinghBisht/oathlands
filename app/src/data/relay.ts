// The relay's public world view: GET {VITE_API_BASE}/api/world/:matchId.

import { normalizeWorld } from "./normalize";
import type { WorldView } from "./types";

export const POLL_MS = 2000;
export const TIMEOUT_MS = 6000;

export class NotFoundError extends Error {
  constructor() {
    super("No match with that ID was found.");
    this.name = "NotFoundError";
  }
}

export function apiBase(): string {
  const base = (import.meta.env.VITE_API_BASE as string | undefined) ?? "";
  return base.replace(/\/+$/, "");
}

export async function fetchWorld(matchId: string, signal: AbortSignal): Promise<WorldView> {
  const res = await fetch(`${apiBase()}/api/world/${encodeURIComponent(matchId)}`, {
    signal,
    cache: "no-store",
    headers: { accept: "application/json" },
  });
  if (res.status === 404) throw new NotFoundError();
  if (!res.ok) throw new Error(`The match server answered ${res.status}.`);
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new Error("The match server did not send a world view.");
  }
  return normalizeWorld(body);
}

export function describeError(err: unknown): string {
  if (err instanceof DOMException && err.name === "AbortError") return "The match server took too long to answer.";
  if (err instanceof TypeError) return "Could not reach the match server.";
  return err instanceof Error ? err.message : "Something went wrong while loading the match.";
}
