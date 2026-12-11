import type { IncomingMessage, ServerResponse } from "node:http";
import { rpcMetrics, rpcProblem } from "./rpc.ts";

export type Params = Record<string, unknown>;
export type Request = IncomingMessage & {
  query?: Record<string, string | string[] | undefined>;
};

const BODY_CAP = 16 * 1024;
const RESPONSE_CAP = 64_000;
export const DEADLINE_MS = 9_000;

export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function reportError(operation: string, error: unknown) {
  const type = error instanceof Error ? error.name : "UnknownError";
  const issue = rpcProblem(error);
  process.stderr.write(JSON.stringify({ service: "oathlands-relay", operation, type, issue }) + "\n");
}

export function respond(res: ServerResponse, status: number, payload: unknown, options: Delivery = {}) {
  let json = JSON.stringify(payload);
  let cache = options.cache ?? "no-store";
  if (Buffer.byteLength(json) >= (options.cap ?? RESPONSE_CAP)) {
    reportError("response-size", new Error());
    status = 500;
    cache = "no-store";
    json = JSON.stringify({ error: "This view exceeds the response limit. Call GET /api/matches for the match summary." });
  }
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
      if (error instanceof HttpError) return respond(res, error.status, { error: error.message }, { head });
      reportError("request", error);
      const advice = method === "GET" ? "Repeat this GET." : req.url?.startsWith("/api/act/")
        ? "Call GET /api/state." : "Call GET /api/matches to check the lobby.";
      respond(res, 503, { error: `The relay could not confirm the game state. ${advice}` }, { head });
    }
  };
}

export function pathParam(req: Request, name: string, prefix: string): string {
  const path = (req.url ?? "").split("?")[0];
  const segment = path.startsWith(prefix) ? path.slice(prefix.length) : undefined;
  const value = segment === `[${name}]` || segment === undefined ? req.query?.[name] : segment;
  if (typeof value !== "string" || value.length > 64 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new HttpError(404, "This route was not found. Call GET /api/matches for match IDs.");
  }
  return value;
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
