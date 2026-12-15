import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { feePayer } from "./config.ts";
import { HttpError, reportError, type Request } from "./http.ts";
import { OPEN_WINDOW_SECONDS, openMatchCount } from "./matches.ts";
import { rpc } from "./rpc.ts";

const HOUR = 60 * 60 * 1_000;
const MINUTE = 60 * 1_000;
const REPLAYS_PER_IP = 20;
const REPLAYS_GLOBAL = 120;
/** A create that never reports back stops counting after this long; the listing has it by then if it landed. */
const PENDING_MS = 2 * MINUTE;

const SEATS_AGAIN = "Call POST /api/seats again.";

/** Creating a match costs the fee payer about 0.037 SOL of rent, so creation is the call worth limiting. */
type Budget = { perIp: number; global: number; refusal: (wait: string) => string };
// Byte's servers make every call, so one shared IP stands for every operator. The per-IP budget therefore matches
// the global one for seats: an eight-agent tournament hour and an organiser's repeated test runs both fit. The demo
// floor stays small enough to keep the landing page cheap.
const BUDGETS = {
  seats: { perIp: 240, global: 240, refusal: wait => `The hourly seat limit has been reached. Call POST /api/seats again in ${wait}.` },
  demo: { perIp: 6, global: 12, refusal: wait => `The hourly demo limit has been reached. Try again in ${wait}.` },
} satisfies Record<string, Budget>;
export type CreateKind = keyof typeof BUDGETS;

export type Attempt = { time: number; ip: string; kind: CreateKind };
let recent: Attempt[] = [];
let replays: { time: number; ip: string }[] = [];

/**
 * A create this instance counts toward the open-match cap from before its checks until a listing read after it
 * landed can include it (`visibleAfter`); `Infinity` while its outcome is unknown.
 */
type Reservation = { reservedAt: number; visibleAfter: number };
let reservations: Reservation[] = [];

function clientIp(req: Request) {
  const forwarded = process.env.VERCEL ? req.headers["x-vercel-forwarded-for"] : undefined;
  return (typeof forwarded === "string" ? forwarded.split(",")[0].trim() : req.socket.remoteAddress) ?? "unknown";
}

function envNumber(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

/** "about 3 minutes", rounded up, for a refusal that says when to come back. */
export function inMinutes(ms: number) {
  const minutes = Math.max(1, Math.ceil(ms / MINUTE));
  return minutes === 1 ? "about a minute" : `about ${minutes} minutes`;
}

/** The fee payer's floor in SOL (`RELAY_MIN_BALANCE_SOL`, default 1). */
export function balanceFloor() {
  return envNumber("RELAY_MIN_BALANCE_SOL", 1);
}

/** Open matches allowed at once (`RELAY_MAX_OPEN_MATCHES`, default 120). */
export function openMatchCap() {
  return envNumber("RELAY_MAX_OPEN_MATCHES", 120);
}

/** Replay logs that miss every cache read the chain's history, so they are counted per warm instance. */
export function checkReplayLimits(req: Request) {
  const ip = clientIp(req);
  const now = Date.now();
  replays = replays.filter(entry => now - entry.time < MINUTE);
  if (replays.length >= REPLAYS_GLOBAL || replays.filter(entry => entry.ip === ip).length >= REPLAYS_PER_IP) {
    throw new HttpError(429, "Too many replays were requested. Try again in a minute.", { retryAfter: 60 });
  }
  replays.push({ time: now, ip });
}

/** How long until `entries` (oldest first) drops below `cap`, when it is at or over it. */
function waitBelow(entries: Attempt[], cap: number, now: number) {
  return entries.length >= cap ? entries[entries.length - cap].time + HOUR - now : 0;
}

/**
 * Takes one attempt from this warm instance's hourly budget (a cold start or a second instance starts from zero).
 * Give it back with `releaseAttempt` when the call admitted nobody, so refused calls cost nothing.
 */
export function checkCreateRate(req: Request, kind: CreateKind, now = Date.now()): Attempt {
  const ip = clientIp(req);
  const budget: Budget = BUDGETS[kind];
  recent = recent.filter(entry => now - entry.time < HOUR);
  const mine = recent.filter(entry => entry.kind === kind);
  const wait = Math.max(waitBelow(mine, budget.global, now), waitBelow(mine.filter(entry => entry.ip === ip), budget.perIp, now));
  if (wait > 0) {
    throw new HttpError(429, budget.refusal(inMinutes(wait)), {
      next: kind === "seats" ? SEATS_AGAIN : "Try again later.", retryAfter: Math.ceil(wait / 1_000),
    });
  }
  const attempt = { time: now, ip, kind };
  recent.push(attempt);
  return attempt;
}

export function releaseAttempt(attempt: Attempt) {
  recent = recent.filter(entry => entry !== attempt);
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
    throw new HttpError(503, `The relay's wallet is below ${floor} SOL, so it cannot open new matches right now. Joining an open match still works.`,
      { next: "Join an open match with world, or call POST /api/seats again later.", retryAfter: 600 });
  }
}

function pruneReservations(now: number) {
  reservations = reservations.filter(entry => entry.visibleAfter === Infinity
    ? now - entry.reservedAt < PENDING_MS : now - entry.visibleAfter < OPEN_WINDOW_SECONDS * 1_000);
}

/**
 * The listing's count plus this instance's creates it cannot include yet. With `upTo`, only reservations made
 * before or with that one count, so of two creates racing at the cap the first passes and the second is refused.
 */
export function openCount(listed: number, fetchedAt: number, upTo?: Reservation) {
  pruneReservations(Date.now());
  const last = upTo ? reservations.indexOf(upTo) : reservations.length - 1;
  return listed + reservations.slice(0, last + 1).filter(entry => entry.visibleAfter > fetchedAt).length;
}

async function checkOpenMatches(deadline: number, reservation: Reservation) {
  let listing: Awaited<ReturnType<typeof openMatchCount>>;
  try {
    listing = await openMatchCount(deadline);
  } catch (error) {
    // The listing is a safeguard; an RPC hiccup should not stop a real agent from starting.
    reportError("open-matches", error);
    return;
  }
  const cap = openMatchCap();
  if (openCount(listing.open, listing.fetchedAt, reservation) <= cap) return;
  const wait = Math.max(MINUTE, listing.freesInSeconds * 1_000);
  throw new HttpError(503, `The relay already runs ${cap} open matches, its most at once. A place frees when a match ` +
    `ends or sits idle for ${OPEN_WINDOW_SECONDS / 60} minutes; the next is due in ${inMinutes(wait)}. ` +
    "Join an open match with world, or call POST /api/seats again then.", { next: SEATS_AGAIN, retryAfter: Math.ceil(wait / 1_000) });
}

/** What a create holds while it runs: give it back on a definite failure, keep it once the create may have landed. */
export type Admission = { created(): void; release(): void };

/** Before a match is created: a per-IP rate, the fee payer's balance floor, and the cap on open matches. */
export async function checkCreateLimits(req: Request, kind: CreateKind, deadline: number): Promise<Admission> {
  const attempt = checkCreateRate(req, kind);
  // Reserved before the listing is read, so a create racing this one sees it.
  const reservation: Reservation = { reservedAt: Date.now(), visibleAfter: Infinity };
  reservations.push(reservation);
  const release = () => {
    releaseAttempt(attempt);
    reservations = reservations.filter(entry => entry !== reservation);
  };
  try {
    const until = Math.min(deadline, Date.now() + 1_500);
    await Promise.all([checkFunds(until), checkOpenMatches(until, reservation)]);
  } catch (error) {
    release();
    throw error;
  }
  return { created: () => { reservation.visibleAfter = Date.now(); }, release };
}

/** Counts a create that has gone out, so a burst inside the listing's cache window still counts. */
export function noteCreated(now = Date.now()) {
  reservations.push({ reservedAt: now, visibleAfter: now });
}

export async function checkDemoLimits(req: Request, deadline: number) {
  return checkCreateLimits(req, "demo", deadline);
}
