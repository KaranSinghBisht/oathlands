// A JSON-RPC proxy that injects the faults a public Solana RPC produces: HTTP 429, 5xx, latency, dropped
// connections, and a sendTransaction that reaches the validator but whose response is lost.
//
//   node scripts/rpc-fault-proxy.mjs --port 8880 --target http://127.0.0.1:8899 --config '{"rate429":0.3}'
//
// Change faults while it runs: `curl -X POST http://127.0.0.1:8880/__chaos -d '{"latencyMs":[3000,3000]}'`;
// `GET /__chaos` returns the config and counters; `POST /__chaos/outage?seconds=30` drops everything for 30 s.
// One JSON line per proxied request goes to stdout.
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

const LOCAL = /^http:\/\/127\.0\.0\.1:\d+$/;
const { values: args } = parseArgs({
  options: {
    port: { type: "string", default: "8880" },
    target: { type: "string", default: "http://127.0.0.1:8899" },
    config: { type: "string", default: "{}" },
    quiet: { type: "boolean", default: false },
  },
});
if (!LOCAL.test(args.target)) throw new Error("The proxy only forwards to an RPC on 127.0.0.1.");

const DEFAULTS = {
  methods: [], // empty: every method
  rate429: 0, retryAfter: null, // seconds for the Retry-After header, or null for none
  rate5xx: 0, status5xx: 503,
  latencyRate: 0, latencyMs: [0, 0],
  dropRate: 0,
  loseSendRate: 0,
  outageUntil: 0, outageMode: "drop", // drop | 503 | 429
  // Per-method overrides, first match wins: [{ "methods": ["getSignatureStatuses"], "rate429": 1 }, ...].
  rules: [],
  // The public endpoint's per-method limit: past `calls` entries of one method in `windowMs` (a batch counts each
  // entry), a request with that method answers 429 with Retry-After `retryAfter`. `methods`: [] for every method.
  methodLimit: null, // e.g. { "calls": 10, "windowMs": 10000, "retryAfter": 10, "methods": ["getSignaturesForAddress"] }
};
let config = { ...DEFAULTS, ...JSON.parse(args.config) };
const stats = { requests: 0, forwarded: 0, faults: {} };
const write = (value) => { if (!args.quiet) process.stdout.write(`${JSON.stringify(value)}\n`); };

function methodsOf(body) {
  try {
    const parsed = JSON.parse(body);
    return (Array.isArray(parsed) ? parsed : [parsed]).map(entry => String(entry?.method ?? "?"));
  } catch {
    return ["unparsed"];
  }
}

function targeted(methods) {
  return !config.methods.length || methods.some(method => config.methods.includes(method));
}

/** The fault settings for these methods: the first matching rule, else the top level when it targets them. */
function faultsFor(methods) {
  const rule = (config.rules ?? []).find(entry => methods.some(method => entry.methods?.includes(method)));
  if (rule) return { ...DEFAULTS, ...rule };
  return targeted(methods) ? config : null;
}

const roll = (rate) => rate > 0 && Math.random() < rate;
const methodCalls = new Map();

/** Counts this request's entries against the per-method limit; true when one of its methods is over it. */
function overMethodLimit(methods) {
  const limit = config.methodLimit;
  if (!limit) return false;
  const now = Date.now();
  let over = false;
  for (const method of methods) {
    if (limit.methods?.length && !limit.methods.includes(method)) continue;
    const recent = (methodCalls.get(method) ?? []).filter(time => now - time < limit.windowMs);
    if (recent.length >= limit.calls) over = true;
    else recent.push(now);
    methodCalls.set(method, recent);
  }
  return over;
}

/** The fault for this request, decided before it is forwarded. */
function chooseFault(methods) {
  if (Date.now() < config.outageUntil) return `outage-${config.outageMode}`;
  if (overMethodLimit(methods)) return "method-limit";
  const faults = faultsFor(methods);
  if (!faults) return null;
  if (roll(faults.dropRate)) return "drop";
  if (roll(faults.rate429)) return "429";
  if (roll(faults.rate5xx)) return "5xx";
  if (methods.includes("sendTransaction") && roll(faults.loseSendRate)) return "lose-send";
  return null;
}

function latencyFor(methods) {
  const faults = faultsFor(methods);
  if (!faults || !roll(faults.latencyRate)) return 0;
  const [low, high] = faults.latencyMs;
  return Math.round(low + Math.random() * Math.max(0, high - low));
}

function reply(res, status, payload, headers = {}) {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(typeof payload === "string" ? payload : JSON.stringify(payload));
}

function tooMany(res) {
  const headers = config.retryAfter === null ? {} : { "retry-after": String(config.retryAfter) };
  reply(res, 429, { jsonrpc: "2.0", id: null, error: { code: 429, message: "Too many requests for a specific RPC call" } }, headers);
}

async function forward(body) {
  const response = await fetch(args.target, {
    method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(30_000),
  });
  stats.forwarded++;
  return { status: response.status, text: await response.text() };
}

/** Applies a fault that answers without the validator. Returns false when the request should still be forwarded. */
function answerFault(fault, req, res) {
  if (fault === "drop" || fault === "outage-drop") {
    req.socket.destroy();
    return true;
  }
  if (fault === "429" || fault === "outage-429") {
    tooMany(res);
    return true;
  }
  if (fault === "method-limit") {
    reply(res, 429, { jsonrpc: "2.0", id: null, error: { code: 429, message: "Too many requests for a specific RPC call" } },
      { "retry-after": String(config.methodLimit.retryAfter ?? 10) });
    return true;
  }
  if (fault === "5xx" || fault === "outage-503") {
    reply(res, fault === "5xx" ? config.status5xx : 503, "upstream unavailable");
    return true;
  }
  return false;
}

async function proxy(req, res, body) {
  const started = Date.now();
  const methods = methodsOf(body);
  stats.requests++;
  const latency = latencyFor(methods);
  if (latency) await sleep(latency);
  const fault = chooseFault(methods);
  if (fault) stats.faults[fault] = (stats.faults[fault] ?? 0) + 1;
  const entry = { t: new Date().toISOString(), methods, latency, fault };
  if (answerFault(fault, req, res)) return write({ ...entry, ms: Date.now() - started });
  try {
    const upstream = await forward(body);
    if (fault === "lose-send") {
      req.socket.destroy();
      return write({ ...entry, ms: Date.now() - started, upstream: upstream.status });
    }
    reply(res, upstream.status, upstream.text);
    write({ ...entry, ms: Date.now() - started, status: upstream.status });
  } catch (error) {
    reply(res, 502, "proxy could not reach the validator");
    write({ ...entry, ms: Date.now() - started, proxyError: error.name });
  }
}

function control(req, res, body) {
  const url = new URL(req.url, "http://proxy");
  if (req.method === "GET") return reply(res, 200, { config, stats });
  if (url.pathname === "/__chaos/outage") {
    const seconds = Number(url.searchParams.get("seconds") ?? "30");
    config.outageUntil = Date.now() + Math.max(0, seconds) * 1_000;
    if (url.searchParams.get("mode")) config.outageMode = url.searchParams.get("mode");
    return reply(res, 200, { config });
  }
  try {
    const change = body.trim() ? JSON.parse(body) : {};
    config = change.reset ? { ...DEFAULTS } : { ...config, ...change };
    delete config.reset;
    reply(res, 200, { config });
  } catch {
    reply(res, 400, { error: "Send a JSON object of config fields." });
  }
}

const server = createServer((req, res) => {
  const chunks = [];
  req.on("data", chunk => chunks.push(chunk));
  req.on("end", () => {
    const body = Buffer.concat(chunks).toString("utf8");
    if ((req.url ?? "").startsWith("/__chaos")) return control(req, res, body);
    proxy(req, res, body).catch(error => {
      process.stderr.write(`${JSON.stringify({ proxyFailure: error.name })}\n`);
      if (!res.headersSent) reply(res, 502, "proxy failure");
    });
  });
});

server.listen(Number(args.port), "127.0.0.1", () => {
  process.stderr.write(`RPC fault proxy on http://127.0.0.1:${args.port} -> ${args.target}\n`);
});
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => server.close(() => process.exit(0)));
