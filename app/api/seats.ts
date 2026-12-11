import * as wasm from "../wasm/node/oathlands.js";
import { agentView } from "./_lib/agent-view.ts";
import { feePayer, relaySecret } from "./_lib/config.ts";
import { body, handler, reportError } from "./_lib/http.ts";
import { cleanCallsign, lobbyOptions, RuleError } from "./_lib/input.ts";
import { decodeMatchId, issueKey, newMatchId } from "./_lib/keys.ts";
import { checkCreateLimits, checkCreateRate, noteCreated } from "./_lib/limits.ts";
import { rememberMatch } from "./_lib/matches.ts";
import { logMemo, step } from "./_lib/memo.ts";
import { ix, matchAddress, readMatch, type Match } from "./_lib/program.ts";
import { transactionRefusal } from "./_lib/refusals.ts";
import { secondsNow, within } from "./_lib/rpc.ts";
import type { Keypair, TransactionInstruction } from "@solana/web3.js";
import { send, TxFailure } from "./_lib/solana.ts";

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

async function confirmedSeat(match: Match, authority: Keypair, apiKey: string, slot: number, deadline: number) {
  rememberMatch(match);
  try {
    const snapshot = await within(readMatch(match, deadline, slot), deadline - 100, null);
    const seat = snapshot ? wasm.seatOf(snapshot.state, authority.publicKey.toBytes()) : -1;
    if (snapshot && seat >= 0) return { payload: { ...agentView(match, snapshot, seat), matchId: match.text, apiKey } };
    throw new Error("Confirmed seat missing from snapshot");
  } catch (error) {
    reportError("confirmed-seat-view", error);
    return { payload: { matchId: match.text, apiKey, error: null,
      notice: "Seat confirmed. Call GET /api/state with your apiKey." } };
  }
}

async function admit(match: Match, authority: Keypair, apiKey: string, instructions: TransactionInstruction[],
  creating: boolean, deadline: number) {
  let slot: number;
  try {
    if (creating) noteCreated();
    slot = (await send(instructions, creating ? 70_000 : 30_000, deadline - 1_500, authority)).slot;
  } catch (error) {
    const refusal = transactionRefusal(error);
    if (refusal) return { status: 409, payload: { error: joinRefusal(refusal) } };
    if (error instanceof TxFailure) return { status: 409, payload: { error: "Seat admission failed. Call GET /api/matches to choose a lobby." } };
    // If the send timed out after submission, recover the same key when the seat is visible.
    reportError("seat-submission", error);
    const recovery = await within(readMatch(match, deadline), deadline - 100, null).catch(cause => {
      reportError("seat-recovery", cause);
      return null;
    });
    const seat = recovery ? wasm.seatOf(recovery.state, authority.publicKey.toBytes()) : -1;
    if (recovery && seat >= 0) {
      rememberMatch(match);
      return { payload: { ...agentView(match, recovery, seat), matchId: match.text, apiKey } };
    }
    return { status: 503, payload: { apiKey, matchId: match.text,
      error: "Seat unconfirmed. Call GET /api/state with this apiKey before requesting another seat." } };
  }
  return confirmedSeat(match, authority, apiKey, slot, deadline);
}

export default handler("POST", async (req, deadline) => {
  const params = await body(req);
  try {
    const world = params.world ?? "";
    if (typeof world !== "string") throw new RuleError("The world must be a match ID.");
    const id = world.trim() ? decodeMatchId(world.trim()) : newMatchId();
    const match = matchAddress(id);
    const { apiKey, authority } = issueKey(relaySecret(), id);
    const callsign = cleanCallsign(params.callsign);
    const join = ix.join(match, authority.publicKey, callsign);
    const creating = !world.trim();
    const joined = step.join(authority.publicKey, callsign);
    let instructions = [join, logMemo("seat", 0, [joined])];
    if (creating) {
      const cfg = lobbyOptions(params);
      await checkCreateLimits(req, "seats", deadline);
      instructions = [ix.create(match, cfg), join, logMemo("seat", 0, [step.create(cfg, feePayer().publicKey), joined])];
    } else {
      checkCreateRate(req, "seats");
      // Refuse a join that the state already says cannot succeed, before a transaction goes out.
      const current = await readMatch(match, deadline);
      if (!current) {
        return { status: 404, payload: { error: "This match could not be found. Open a new match by leaving world empty." } };
      }
      const refused = wasm.joinError(current.state, callsign, secondsNow());
      if (refused) return { status: 409, payload: { error: joinRefusal(refused) } };
    }
    return admit(match, authority, apiKey, instructions, creating, deadline);
  } catch (error) {
    if (error instanceof RuleError) return { payload: { error: `${error.message} Call POST /api/seats with corrected options.` } };
    throw error;
  }
});
