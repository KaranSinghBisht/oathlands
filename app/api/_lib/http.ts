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
    json = JSON.stringify({ error: "The relay could not fit this view in one response." });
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
  res.end(json);
}

/** `cache` is a Cache-Control value for a successful response; `cap` raises the response size limit. */
type Delivery = { cache?: string; cap?: number };
type Result = { status?: number; payload: unknown } & Delivery;
type Route = (req: Request, deadline: number) => Promise<Result>;

export function handler(method: "GET" | "POST", route: Route, publicRead = false) {
  return async (req: Request, res: ServerResponse) => {
    if (req.method !== method) {
      res.setHeader("Allow", method);
      return respond(res, 405, { error: "This method is not allowed on this route." });
    }
    if (publicRead) res.setHeader("Access-Control-Allow-Origin", "*");
    try {
      // Byte gives a call 12 s; this leaves room for a cold start before the handler runs.
      const result = await route(req, Date.now() + DEADLINE_MS);
      const status = result.status ?? 200;
      respond(res, status, result.payload, { cache: status === 200 ? result.cache : undefined, cap: result.cap });
    } catch (error) {
      if (error instanceof HttpError) return respond(res, error.status, { error: error.message });
      reportError("request", error);
      respond(res, 503, { error: "The relay could not reach a confirmed game state. Please try again." });
    }
  };
}

export function pathParam(req: Request, name: string, prefix: string): string {
  const path = (req.url ?? "").split("?")[0];
  const segment = path.startsWith(prefix) ? path.slice(prefix.length) : undefined;
  const value = segment === `[${name}]` || segment === undefined ? req.query?.[name] : segment;
  if (typeof value !== "string" || value.length > 64 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new HttpError(404, "This route was not found.");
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
      reject(new HttpError(400, "The request body could not be read."));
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
      reject(new HttpError(413, "The JSON request body exceeds 16 KB."));
    };
    const timer = setTimeout(failed, 1_500);
    req.on("data", data).once("end", end).once("error", failed).once("aborted", failed);
    if (req.readableEnded) end();
  });
}

export async function body(req: Request): Promise<Params> {
  if (Number(req.headers["content-length"]) > BODY_CAP) {
    req.resume();
    throw new HttpError(413, "The JSON request body exceeds 16 KB.");
  }
  return parseBody(await readRawBody(req));
}

/** Any non-empty body is read as JSON whatever its Content-Type, since not every agent runner sets one. */
export function parseBody(raw: Buffer): Params {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(raw).trim();
  } catch {
    throw new HttpError(400, "The request body must be UTF-8 text holding a JSON object.");
  }
  if (!text || text === "null") return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HttpError(400, "The request body is not valid JSON; send a JSON object such as {\"army\": \"0\"}.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new HttpError(400, "The request body must be a JSON object, not a list or a single value.");
  }
  return parsed as Params;
}
