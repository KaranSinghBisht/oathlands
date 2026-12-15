import bs58 from "bs58";
import type { Keypair, TransactionInstruction } from "@solana/web3.js";
import * as wasm from "../wasm/node/oathlands.js";
import { agentView } from "./_lib/agent-view.ts";
import { feePayer, relaySecret } from "./_lib/config.ts";
import { body, failure, handler, reportError, RETRY_SECONDS, type Params, type Request } from "./_lib/http.ts";
import { cleanCallsign, lobbyOptions, RuleError } from "./_lib/input.ts";
import { issueKey, newMatchId } from "./_lib/keys.ts";
import { checkCreateLimits, checkCreateRate, releaseAttempt } from "./_lib/limits.ts";
import { rememberMatch } from "./_lib/matches.ts";
import { logMemo, step } from "./_lib/memo.ts";
import { ix, matchAddress, readMatch, type Match } from "./_lib/program.ts";
import { transactionRefusal } from "./_lib/refusals.ts";
import { secondsNow, within } from "./_lib/rpc.ts";
import { PAYER_SECONDS, send, submitFailure } from "./_lib/solana.ts";

const AGAIN = "Call POST /api/seats again.";
const NEW_MATCH = "Call POST /api/seats with world left empty.";
const MATCH_ID = /^[1-9A-HJ-NP-Za-km-z]{16,22}$/;

/** `kept`: the call may have seated someone, so it keeps the hourly attempt and the open-match place it used. */
type Admitted = { status?: number; payload: Record<string, unknown>; kept: boolean };
type Seat = { match: Match; authority: Keypair; apiKey: string };

/** The sentence a refused join answers with: what happened, and that opening a new match is the way forward. */
export function joinRefusal(reason: string): string {
  if (reason.includes("all agent seats are taken")) {
    return "All agent seats in this match are taken. Open a new match by leaving world empty.";
  }
  if (reason.includes("outside the lobby")) {
    return "This match has already started. Open a new match by leaving world empty.";
  }
  if (reason.includes("already seated")) {
    return "A realm with this callsign is already seated. Open a new match by leaving world empty, or pick another name.";
  }
  return `${reason} Open a new match by leaving world empty.`;
}

/**
 * The match a start call names. Empty, an unfilled `{{world}}`, or anything not shaped like a match ID means none:
 * the call opens a new match.
 */
export function worldId(value: unknown): Buffer | null {
  if (typeof value !== "string" || !MATCH_ID.test(value.trim())) return null;
  const bytes = Buffer.from(bs58.decode(value.trim()));
  return bytes.length === 16 ? bytes : null;
}

function seated(seat: Seat, snapshot: { state: Buffer; slot: number }) {
  const index = wasm.seatOf(snapshot.state, seat.authority.publicKey.toBytes());
  if (index < 0) return null;
  rememberMatch(seat.match);
  return { ...agentView(seat.match, snapshot, index), matchId: seat.match.text, apiKey: seat.apiKey };
}

async function confirmedSeat(seat: Seat, slot: number, deadline: number): Promise<Admitted> {
  rememberMatch(seat.match);
  try {
    const snapshot = await within(readMatch(seat.match, deadline, slot), deadline - 100, null);
    const view = snapshot && seated(seat, snapshot);
    if (view) return { payload: view, kept: true };
    throw new Error("Confirmed seat missing from snapshot");
  } catch (error) {
    reportError("confirmed-seat-view", error);
    return { kept: true, payload: { matchId: seat.match.text, apiKey: seat.apiKey, error: null,
      notice: "Seat confirmed. Call GET /api/state with your apiKey.", next: "Call GET /api/state with your apiKey." } };
  }
}

/** The submission may have landed: hand out the key only once the seat is visible, or as an unconfirmed seat. */
async function uncertainSeat(seat: Seat, deadline: number): Promise<Admitted> {
  const recovery = await within(readMatch(seat.match, deadline), deadline - 100, null).catch(cause => {
    reportError("seat-recovery", cause);
    return null;
  });
  const view = recovery && seated(seat, recovery);
  if (view) return { payload: view, kept: true };
  return { status: 503, kept: true, payload: { apiKey: seat.apiKey, matchId: seat.match.text,
    ...failure("Seat unconfirmed. Call GET /api/state with this apiKey before requesting another seat.",
      "Call GET /api/state with this apiKey.", RETRY_SECONDS) } };
}

async function admit(seat: Seat, instructions: TransactionInstruction[], creating: boolean, deadline: number): Promise<Admitted> {
  let slot: number;
  try {
    slot = (await send(instructions, creating ? 70_000 : 30_000, deadline - 1_500, seat.authority)).slot;
  } catch (error) {
    switch (submitFailure(error)) {
      case "refused": {
        const refusal = transactionRefusal(error);
        const text = refusal ? joinRefusal(refusal) : "The chain refused this seat. Open a new match by leaving world empty.";
        return { status: 409, kept: false, payload: failure(text, NEW_MATCH) };
      }
      case "not-submitted":
      case "too-large":
        return { status: 503, kept: false, payload: failure(`No seat was created. ${AGAIN}`, AGAIN, RETRY_SECONDS) };
      case "payer":
        return { status: 503, kept: false, payload: failure(
          `The game server cannot pay for new seats right now. Wait ${PAYER_SECONDS} seconds, then call POST /api/seats again.`,
          AGAIN, PAYER_SECONDS) };
      default:
        reportError("seat-submission", error);
        return uncertainSeat(seat, deadline);
    }
  }
  return confirmedSeat(seat, slot, deadline);
}

function newSeat(id: Buffer): Seat {
  const match = matchAddress(id);
  const { apiKey, authority } = issueKey(relaySecret(), id);
  return { match, authority, apiKey };
}

async function create(req: Request, params: Params, deadline: number) {
  // Option errors come before any limit, so they cost nothing.
  const cfg = lobbyOptions(params);
  const callsign = cleanCallsign(params.callsign);
  const admission = await checkCreateLimits(req, "seats", deadline);
  try {
    const seat = newSeat(newMatchId());
    const joined = step.join(seat.authority.publicKey, callsign);
    const instructions = [ix.create(seat.match, cfg), ix.join(seat.match, seat.authority.publicKey, callsign),
      logMemo("seat", 0, [step.create(cfg, feePayer().publicKey), joined])];
    const reply = await admit(seat, instructions, true, deadline);
    if (reply.kept) admission.created();
    else admission.release();
    return reply;
  } catch (error) {
    admission.release();
    throw error;
  }
}

async function join(params: Params, id: Buffer, deadline: number): Promise<Admitted> {
  const callsign = cleanCallsign(params.callsign);
  const seat = newSeat(id);
  // Refuse a join that the state already says cannot succeed, before a transaction goes out.
  const current = await readMatch(seat.match, deadline);
  if (!current) {
    return { status: 404, kept: false, payload: failure("No match has that id. Leave world empty to start a new match.", NEW_MATCH) };
  }
  const refused = wasm.joinError(current.state, callsign, secondsNow());
  if (refused) return { status: 409, kept: false, payload: failure(joinRefusal(refused), NEW_MATCH) };
  const instructions = [ix.join(seat.match, seat.authority.publicKey, callsign),
    logMemo("seat", 0, [step.join(seat.authority.publicKey, callsign)])];
  return admit(seat, instructions, false, deadline);
}

/** A join that seated nobody gives its hourly attempt back. */
async function joinWithinBudget(req: Request, params: Params, id: Buffer, deadline: number) {
  const attempt = checkCreateRate(req, "seats");
  try {
    const reply = await join(params, id, deadline);
    if (!reply.kept) releaseAttempt(attempt);
    return reply;
  } catch (error) {
    releaseAttempt(attempt);
    throw error;
  }
}

export default handler("POST", async (req, deadline) => {
  const params = await body(req);
  const id = worldId(params.world);
  try {
    const { status, payload } = id ? await joinWithinBudget(req, params, id, deadline) : await create(req, params, deadline);
    return { status, payload };
  } catch (error) {
    if (error instanceof RuleError) {
      const next = "Call POST /api/seats with corrected options.";
      return { payload: failure(`${error.message} ${next}`, next) };
    }
    throw error;
  }
});
