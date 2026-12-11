import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { feePayer } from "./config.ts";
import { HttpError, reportError, type Request } from "./http.ts";
import { openMatchCount } from "./matches.ts";
import { rpc } from "./rpc.ts";

const HOUR = 60 * 60 * 1_000;
const MINUTE = 60 * 1_000;
const REPLAYS_PER_IP = 20;
const REPLAYS_GLOBAL = 120;

/** Creating a match costs the fee payer about 0.037 SOL of rent, so creation is the call worth limiting. */
type Budget = { perIp: number; global: number; refusal: string };
// Byte's servers make every call, so one shared IP stands for every operator. The per-IP budget therefore matches
// the global one for seats, and the demo floor stays small enough to keep the landing page cheap.
const BUDGETS = {
  seats: { perIp: 60, global: 60, refusal: "The hourly seat limit has been reached. Call POST /api/seats after the hour resets." },
  demo: { perIp: 6, global: 12, refusal: "The hourly demo limit has been reached. Try again later." },
} satisfies Record<string, Budget>;
export type CreateKind = keyof typeof BUDGETS;

type Attempt = { time: number; ip: string; kind: CreateKind };
let recent: Attempt[] = [];
let replays: { time: number; ip: string }[] = [];
/** When this instance created matches, so ones newer than the shared listing still count as open. */
let created: number[] = [];

function clientIp(req: Request) {
  const forwarded = process.env.VERCEL ? req.headers["x-vercel-forwarded-for"] : undefined;
  return (typeof forwarded === "string" ? forwarded.split(",")[0].trim() : req.socket.remoteAddress) ?? "unknown";
}

function envNumber(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

/** The fee payer's floor in SOL (`RELAY_MIN_BALANCE_SOL`, default 1). */
export function balanceFloor() {
  return envNumber("RELAY_MIN_BALANCE_SOL", 1);
}

/** Open matches allowed at once (`RELAY_MAX_OPEN_MATCHES`, default 24). */
export function openMatchCap() {
  return envNumber("RELAY_MAX_OPEN_MATCHES", 24);
}

/** Replay logs that miss every cache read the chain's history, so they are counted per warm instance. */
export function checkReplayLimits(req: Request) {
  const ip = clientIp(req);
  const now = Date.now();
  replays = replays.filter(entry => now - entry.time < MINUTE);
  if (replays.length >= REPLAYS_GLOBAL || replays.filter(entry => entry.ip === ip).length >= REPLAYS_PER_IP) {
    throw new HttpError(429, "Too many replays were requested. Try again in a minute.");
  }
  replays.push({ time: now, ip });
}

/** Counts per warm instance: a cold start or a second instance starts from zero. */
export function checkCreateRate(req: Request, kind: CreateKind, now = Date.now()): Attempt {
  const ip = clientIp(req);
  const budget: Budget = BUDGETS[kind];
  recent = recent.filter(entry => now - entry.time < HOUR);
  const mine = recent.filter(entry => entry.kind === kind);
  if (mine.length >= budget.global || mine.filter(entry => entry.ip === ip).length >= budget.perIp) {
    throw new HttpError(429, budget.refusal);
  }
  const attempt = { time: now, ip, kind };
  recent.push(attempt);
  return attempt;
}

async function checkFunds(deadline: number) {
  const floor = balanceFloor();
  const payer = feePayer().publicKey;
  let balance: number;
  try {
    balance = await rpc(deadline, conn => conn.getBalance(payer));
  } catch (error) {
    reportError("balance-check", error);
    return;
  }
  if (balance < floor * LAMPORTS_PER_SOL) {
    throw new HttpError(503, `The relay's wallet is below ${floor} SOL, so it cannot open new matches right now. Joining an open match still works.`);
  }
}

async function checkOpenMatches(deadline: number) {
  let listing: { open: number; fetchedAt: number };
  try {
    listing = await openMatchCount(deadline);
  } catch (error) {
    // The listing is a safeguard; an RPC hiccup should not stop a real agent from starting.
    reportError("open-matches", error);
    return;
  }
  const open = openCount(listing.open, listing.fetchedAt);
  if (open >= openMatchCap()) {
    throw new HttpError(503, `${open} matches are already open, the most this relay runs at once. Join one, or try again when one ends.`);
  }
}

/** The listing's count plus matches this instance created after the listing was read. */
export function openCount(listed: number, fetchedAt: number) {
  created = created.filter(time => Date.now() - time < HOUR);
  return listed + created.filter(time => time >= fetchedAt).length;
}

/** Before a match is created: a per-IP rate, the fee payer's balance floor, and the cap on open matches. */
export async function checkCreateLimits(req: Request, kind: CreateKind, deadline: number) {
  const attempt = checkCreateRate(req, kind);
  try {
    const until = Math.min(deadline, Date.now() + 1_500);
    await Promise.all([checkFunds(until), checkOpenMatches(until)]);
  } catch (error) {
    recent = recent.filter(entry => entry !== attempt);
    throw error;
  }
}

/** Call once a create has gone out, so a burst inside the listing's cache window still counts. */
export function noteCreated(now = Date.now()) {
  created.push(now);
}

export async function checkDemoLimits(req: Request, deadline: number) {
  return checkCreateLimits(req, "demo", deadline);
}
