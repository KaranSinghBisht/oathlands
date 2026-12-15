import type { IncomingMessage, ServerResponse } from "node:http";
import { rpcMetrics, rpcProblem } from "./rpc.ts";

export type Params = Record<string, unknown>;
export type Request = IncomingMessage & {
  query?: Record<string, string | string[] | undefined>;
};

const BODY_CAP = 16 * 1024;
const RESPONSE_CAP = 64_000;
export const DEADLINE_MS = 9_000;
/** How long a caller is told to wait after the chain could not be reached. Each of Byte's calls is one of 400. */
export const RETRY_SECONDS = 5;

/** What a failed call should do next: `next` names the call to repeat, `retryAfter` is in seconds. */
export type Recovery = { next?: string; retryAfter?: number };

export class HttpError extends Error {
  readonly status: number;
  readonly recovery: Recovery;

  constructor(status: number, message: string, recovery: Recovery = {}) {
    super(message);
    this.status = status;
    this.recovery = recovery;
  }
}

/** One JSON line per failure; `alert` marks a problem only the operator can fix, such as an empty fee payer. */
export function reportError(operation: string, error: unknown, alert?: "operator") {
  const type = error instanceof Error ? error.name : "UnknownError";
  const issue = rpcProblem(error);
  process.stderr.write(JSON.stringify({ service: "oathlands-relay", operation, type, issue, alert }) + "\n");
}

/** The body of a failed reply. Every 5xx and 429 also gets a `Retry-After` header from `retryAfterSeconds`. */
export function failure(error: string, next: string, retryAfter?: number) {
  return retryAfter === undefined ? { error, next } : { error, next, retryAfterSeconds: retryAfter };
}

/** The call a failed request should repeat, from its route. */
function repeatCall(method: string, url: string | undefined) {
  if (method === "GET") return "Repeat this GET.";
  const path = (url ?? "").split("?")[0];
  if (path.startsWith("/api/act/")) return "Call GET /api/state.";
  if (path.startsWith("/api/seats")) return "Call POST /api/seats again.";
  return "Repeat this call.";
}

function errorPayload(error: HttpError, method: string, url: string | undefined) {
  const { next, retryAfter } = error.recovery;
  if (error.status >= 500) return failure(error.message, next ?? repeatCall(method, url), retryAfter ?? RETRY_SECONDS);
  if (next === undefined && retryAfter === undefined) return { error: error.message };
  return failure(error.message, next ?? repeatCall(method, url), retryAfter);
}

function retryAfterOf(payload: unknown) {
  const value = payload && typeof payload === "object" ? (payload as { retryAfterSeconds?: unknown }).retryAfterSeconds : undefined;
  return typeof value === "number" && Number.isFinite(value) ? Math.max(1, Math.ceil(value)) : undefined;
}

export function respond(res: ServerResponse, status: number, payload: unknown, options: Delivery = {}) {
  let json = JSON.stringify(payload);
  let cache = options.cache ?? "no-store";
  let retryAfter = retryAfterOf(payload);
  if (Buffer.byteLength(json) >= (options.cap ?? RESPONSE_CAP)) {
    reportError("response-size", new Error());
    status = 500;
    cache = "no-store";
    retryAfter = RETRY_SECONDS;
    json = JSON.stringify(failure("This view exceeds the response limit.", "Wait 5 seconds, then repeat this call.", retryAfter));
  }
  if (retryAfter !== undefined && (status >= 500 || status === 429)) res.setHeader("Retry-After", String(retryAfter));
  const metrics = rpcMetrics();
  if (metrics) {
    res.setHeader("X-Oathlands-Local-RPC", metrics.calls);
    res.setHeader("X-Oathlands-Local-Transactions", metrics.submitted);
    res.setHeader("X-Oathlands-Local-RPC-429", metrics.rateLimited);
  }
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", cache);
  res.end(options.head ? undefined : json);
}

/** `cache` is a Cache-Control value for a successful response; `cap` raises the response size limit. */
type Delivery = { cache?: string; cap?: number; head?: boolean };
type Result = { status?: number; payload: unknown } & Delivery;
type Route = (req: Request, deadline: number) => Promise<Result>;

export function handler(method: "GET" | "POST", route: Route, publicRead = false) {
  return async (req: Request, res: ServerResponse) => {
    const allow = method === "GET" ? "GET, HEAD, OPTIONS" : "POST, OPTIONS";
    const head = req.method === "HEAD";
    if (publicRead || req.method === "OPTIONS" || req.headers.origin) res.setHeader("Access-Control-Allow-Origin", "*");
    if (req.method === "OPTIONS") {
      res.setHeader("Allow", allow);
      res.setHeader("Access-Control-Allow-Methods", allow);
      res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
      res.statusCode = 204;
      res.end();
      return;
    }
    if (req.method !== method && !(head && method === "GET")) {
      res.setHeader("Allow", allow);
      return respond(res, 405, { error: `Use ${method} on this route.` }, { head });
    }
    try {
      // Byte gives a call 12 s; this leaves room for a cold start before the handler runs.
      const result = await route(req, Date.now() + DEADLINE_MS);
      const status = result.status ?? 200;
      respond(res, status, result.payload, { cache: status === 200 ? result.cache : undefined, cap: result.cap, head });
    } catch (error) {
      if (error instanceof HttpError) return respond(res, error.status, errorPayload(error, method, req.url), { head });
      reportError("request", error);
      const reply = failure(`The game server could not reach the chain. Wait ${RETRY_SECONDS} seconds before calling again.`,
        repeatCall(method, req.url), RETRY_SECONDS);
      respond(res, 503, reply, { head });
    }
  };
}

/**
 * Lets work outlive the reply on Vercel, which otherwise may freeze the function once it has answered. This is the
 * hook `waitUntil` from `@vercel/functions` uses; elsewhere (the dev server, tests) there is none and work simply runs.
 */
export function keepAlive(work: Promise<unknown>) {
  type Context = { waitUntil?: (promise: Promise<unknown>) => void };
  const holder = (globalThis as Record<symbol, { get?: () => Context | undefined } | undefined>)[Symbol.for("@vercel/request-context")];
  holder?.get?.()?.waitUntil?.(work.catch(() => undefined));
}

export function pathParam(req: Request, name: string, prefix: string): string {
  // A trailing slash names the same route.
  const path = (req.url ?? "").split("?")[0].replace(/(?<=.)\/$/, "");
  const segment = path.startsWith(prefix) ? path.slice(prefix.length) : undefined;
  const raw = segment === `[${name}]` || segment === undefined ? req.query?.[name] : segment;
  const value = typeof raw === "string" ? raw.replace(/\/$/, "") : raw;
  if (typeof value !== "string" || value.length > 64 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new HttpError(404, prefix === "/api/act/" ? "This route was not found. Use POST /api/act/<action>." :
      "This route was not found. Call GET /api/matches for match IDs.");
  }
  return value;
}

/**
 * Node refuses an oversized request head before any route runs. Answer it in JSON like every other refusal.
 * Pass to `server.on("clientError", ...)`.
 */
export function clientErrorReply(error: Error & { code?: string }, socket: { writable: boolean; end(data: string): void; destroy(): void }) {
  if (!socket.writable) return socket.destroy();
  const tooLarge = error.code === "HPE_HEADER_OVERFLOW";
  const status = tooLarge ? "431 Request Header Fields Too Large" : "400 Bad Request";
  const body = JSON.stringify({ error: tooLarge ? "The request headers are too large. Send a bearer key and a short JSON body."
    : "The request could not be read. Send an HTTP request with a JSON body." });
  socket.end(`HTTP/1.1 ${status}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\n` +
    `Connection: close\r\n\r\n${body}`);
}

async function readRawBody(req: Request): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const cleanup = () => {
      clearTimeout(timer);
      req.off("data", data).off("end", end).off("error", failed).off("aborted", failed);
    };
    const failed = () => {
      cleanup();
      reject(new HttpError(400, "Call this route with a complete JSON object."));
    };
    const end = () => {
      cleanup();
      resolve(Buffer.concat(chunks, size));
    };
    const data = (chunk: Buffer) => {
      size += chunk.length;
      if (size <= BODY_CAP) return void chunks.push(chunk);
      cleanup();
      req.resume();
      reject(new HttpError(413, "Call this route with a JSON body of at most 16 KB."));
    };
    const timer = setTimeout(failed, 1_500);
    req.on("data", data).once("end", end).once("error", failed).once("aborted", failed);
    if (req.readableEnded) end();
  });
}

export async function body(req: Request): Promise<Params> {
  if (Number(req.headers["content-length"]) > BODY_CAP) {
    req.resume();
    throw new HttpError(413, "Call this route with a JSON body of at most 16 KB.");
  }
  return parseBody(await readRawBody(req));
}

/** Any non-empty body is read as JSON whatever its Content-Type, since not every agent runner sets one. */
export function parseBody(raw: Buffer): Params {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(raw).trim();
  } catch {
    throw new HttpError(400, "Call this route with a UTF-8 JSON object.");
  }
  if (!text || text === "null") return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HttpError(400, "The request body is not valid JSON; send a JSON object such as {\"army\": \"0\"}.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new HttpError(400, "Call this route with a JSON object.");
  }
  return parsed as Params;
}
