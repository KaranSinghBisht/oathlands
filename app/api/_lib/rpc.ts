import { AsyncLocalStorage } from "node:async_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { Connection, SolanaJSONRPCError } from "@solana/web3.js";
import { rpcUrl } from "./config.ts";

type Metrics = { calls: number; submitted: number; rateLimited: number };
export const localMetrics = new AsyncLocalStorage<Metrics>();
const rpcScope = new AsyncLocalStorage<{ deadline: number; archive: boolean }>();
let connection: Connection | undefined;
const cooldowns = { primary: 0, archive: 0 };
/** The public endpoint limits each method on its own (about 10 calls in 10 s); a refusal for one cools only it. */
const methodCooldowns = new Map<string, number>();

function methodsIn(body: unknown): string[] {
  if (typeof body !== "string") return [];
  try {
    const parsed: unknown = JSON.parse(body);
    return (Array.isArray(parsed) ? parsed : [parsed]).flatMap(entry =>
      entry && typeof entry === "object" && typeof (entry as { method?: unknown }).method === "string"
        ? [(entry as { method: string }).method] : []);
  } catch {
    return [];
  }
}

async function limitsOneMethod(response: Response): Promise<boolean> {
  try {
    return /for a specific RPC call/i.test(await response.clone().text());
  } catch {
    return false;
  }
}

export const rpcMetrics = () => localMetrics.getStore();

export class RpcDeadline extends Error {}

export function secondsNow(): bigint {
  return BigInt(Math.floor(Date.now() / 1_000));
}

async function fetchRpc(url: Parameters<typeof fetch>[0], options?: Parameters<typeof fetch>[1]) {
  const scope = rpcScope.getStore();
  const deadline = scope?.deadline ?? Date.now() + 4_000;
  const traffic = scope?.archive ? "archive" : "primary";
  const methods = methodsIn(options?.body);
  const cooldownUntil = () =>
    Math.max(cooldowns.primary, cooldowns[traffic], ...methods.map(method => methodCooldowns.get(method) ?? 0));
  while (cooldownUntil() > Date.now()) {
    if (cooldownUntil() >= deadline) throw new RpcDeadline();
    await delay(cooldownUntil() - Date.now(), deadline);
  }
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new RpcDeadline();
  const metrics = rpcMetrics();
  if (metrics) metrics.calls++;
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(Math.min(remaining, 4_000)) });
  if (response.status === 429) {
    if (metrics) metrics.rateLimited++;
    const retryAfter = Number(response.headers.get("retry-after") ?? 1);
    const until = Date.now() + (Number.isFinite(retryAfter) ? Math.max(1, Math.min(5, retryAfter)) : 1) * 1_000;
    if (methods.length && await limitsOneMethod(response)) {
      for (const method of methods) methodCooldowns.set(method, Math.max(methodCooldowns.get(method) ?? 0, until));
    } else {
      cooldowns[traffic] = Math.max(cooldowns[traffic], until);
    }
  }
  return response;
}

export function solana(): Connection {
  return connection ??= new Connection(rpcUrl(), {
    commitment: "confirmed",
    disableRetryOnRateLimit: true,
    fetch: fetchRpc,
  });
}

export async function delay(ms: number, deadline: number) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new RpcDeadline();
  await sleep(Math.min(ms, remaining));
}

export function rpcProblem(error: unknown): string | undefined {
  if (error instanceof RpcDeadline) return "deadline";
  if (error instanceof SolanaJSONRPCError) {
    return error.code === 429 ? "method-rate-limited" : `rpc-${error.code}`;
  }
  if (!(error instanceof Error)) return undefined;
  if (/(?:^|\bError: )429\b/.test(error.message)) return "rate-limited";
  if (/Too many requests for a specific RPC call/i.test(error.message)) return "method-rate-limited";
  if (/(?:^|\bError: )5\d{2}\b/.test(error.message)) return "rpc-unavailable";
  if (error.name === "TimeoutError" || error.name === "AbortError") return "timeout";
  if (error.message === "fetch failed") return "network";
  return undefined;
}

export async function rpc<T>(deadline: number, call: (rpc: Connection) => Promise<T>,
  mode: "read" | "submit" | "archive" = "read"): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    if (Date.now() >= deadline) throw new RpcDeadline();
    try {
      return await rpcScope.run({ deadline, archive: mode === "archive" }, () => call(solana()));
    } catch (error) {
      if (mode !== "read") throw error;
      const problem = rpcProblem(error);
      if (problem === "method-rate-limited" && attempt < 1) {
        await delay(650, deadline);
      } else if (problem === "rpc--32016" && attempt < 4) {
        await delay(220 + 120 * attempt, deadline);
      } else if ((problem === "rate-limited" || problem === "rpc-unavailable" || problem === "network") && attempt < 2) {
        await delay(300 * 2 ** attempt + Math.random() * 100, deadline);
      } else {
        throw error;
      }
    }
  }
}

export function within<T>(work: Promise<T>, deadline: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => resolve(fallback), Math.max(0, deadline - Date.now()));
    work.then(resolve, reject).finally(() => clearTimeout(timer)).catch(() => {});
  });
}
