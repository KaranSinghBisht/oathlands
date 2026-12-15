import { SendTransactionError } from "@solana/web3.js";
import { HttpError, reportError } from "./http.ts";
import { RpcDeadline, rpcProblem } from "./rpc.ts";

/** The chain ran the transaction and refused it: a rules refusal, nothing applied. */
export class TxFailure extends Error {
  readonly code: unknown;
  readonly logs: readonly string[];

  constructor(code: unknown, logs: readonly string[] = []) {
    super("Transaction was refused");
    this.code = code;
    this.logs = logs;
  }
}

/** The transaction does not fit in a packet; it was never sent. */
export class TxTooLarge extends Error {}

/** Every attempt failed before a node accepted the transaction, so it cannot land. Sending it again is safe. */
export class NotSubmitted extends Error {
  readonly problem: string | undefined;

  constructor(problem?: string) {
    super("Transaction was not submitted");
    this.problem = problem;
  }
}

/** A node accepted the transaction, or may have, but it was not confirmed in time. It may still land: never resend. */
export class Unconfirmed extends Error {
  readonly signature: string;

  constructor(signature: string) {
    super("Transaction was not confirmed");
    this.signature = signature;
  }
}

export const PAYER_SECONDS = 30;
export const PAYER_UNAVAILABLE =
  `The game server cannot pay for moves right now. Wait ${PAYER_SECONDS} seconds and call GET /api/state.`;

/** The fee payer cannot pay fees or rent. Only the operator can fix it, so callers are told to wait, not to retry. */
export class PayerFailure extends HttpError {
  constructor() {
    super(503, PAYER_UNAVAILABLE, { next: "Call GET /api/state.", retryAfter: PAYER_SECONDS });
  }
}

/** How a failed `send` ended, for callers to switch on. Anything unrecognised may have landed. */
export type SubmitFailure = "refused" | "too-large" | "not-submitted" | "unknown" | "payer";

export function submitFailure(error: unknown): SubmitFailure {
  if (error instanceof PayerFailure) return "payer";
  if (error instanceof TxFailure) return "refused";
  if (error instanceof TxTooLarge) return "too-large";
  if (error instanceof NotSubmitted) return "not-submitted";
  return "unknown";
}

// TransactionError::InsufficientFundsForFee and AccountNotFound (an empty payer), or rent the payer cannot cover.
const PAYER_TEXT = /insufficient funds for (?:fee|rent)|no record of a prior credit|Transfer: insufficient lamports/i;
const PAYER_CODES = new Set(["InsufficientFundsForFee", "AccountNotFound", "InsufficientFundsForRent"]);
let alerted = false;
/** Until when sends that need the fee payer are skipped; a confirmed transaction ends it early. */
let pausedUntil = 0;

function payerCode(code: unknown): boolean {
  if (typeof code === "string") return PAYER_CODES.has(code) || PAYER_TEXT.test(code);
  return !!code && typeof code === "object" && Object.keys(code).some(key => PAYER_CODES.has(key));
}

export function payerProblem(error: unknown): boolean {
  if (error instanceof TxFailure) return payerCode(error.code) || error.logs.some(line => PAYER_TEXT.test(line));
  if (error instanceof SendTransactionError) {
    return PAYER_TEXT.test(error.message) || (error.logs ?? []).some(line => PAYER_TEXT.test(line));
  }
  return false;
}

/** Logs one operator alert per outage; the next confirmed transaction re-arms it. */
export function payerFailure(): PayerFailure {
  const failure = new PayerFailure();
  if (!alerted) reportError("fee-payer-unfunded", failure, "operator");
  alerted = true;
  pausedUntil = Date.now() + PAYER_SECONDS * 1_000;
  return failure;
}

export function payerRecovered() {
  alerted = false;
  pausedUntil = 0;
}

/** True for 30 s after the fee payer could not pay, unless a transaction has been confirmed since. */
export function payerPaused(): boolean {
  return Date.now() < pausedUntil;
}

/**
 * What one failed `sendTransaction` attempt says about delivery. `refused`: no node took it, so it cannot land.
 * `maybe`: the request may have reached a node. `accepted`: the cluster already holds it. `rules` and `payer`: the
 * node simulated it and refused it on its merits, or because the fee payer cannot pay.
 */
export type Attempt = "refused" | "maybe" | "accepted" | "blockhash" | "rules" | "payer";

function connectionRefused(error: Error): boolean {
  const cause = (error as { cause?: { code?: unknown } }).cause;
  return cause?.code === "ECONNREFUSED";
}

export function attemptOutcome(error: unknown): Attempt {
  if (error instanceof SendTransactionError) {
    const text = [error.message, ...(error.logs ?? [])].join(" ");
    if (/already been processed|AlreadyProcessed/i.test(text)) return "accepted";
    if (/blockhash not found|block height exceeded/i.test(text)) return "blockhash";
    if (/too many requests|rate limit|node is (?:unhealthy|behind)/i.test(text)) return "refused";
    return payerProblem(error) ? "payer" : "rules";
  }
  // A deadline here was raised before the request went out (no time left, or a 429 cooldown past the deadline).
  if (error instanceof RpcDeadline) return "refused";
  const problem = rpcProblem(error);
  if (problem === "rate-limited" || problem === "method-rate-limited") return "refused";
  if (problem === "network" && error instanceof Error && connectionRefused(error)) return "refused";
  if (problem !== "timeout" && problem !== "network" && problem !== "rpc-unavailable") reportError("submit", error);
  return "maybe";
}

/** The error a node's refusal on the merits becomes. */
export function refusalOf(outcome: "rules" | "payer", error: SendTransactionError): Error {
  return outcome === "payer" ? payerFailure() : new TxFailure(error.message, error.logs ?? []);
}
