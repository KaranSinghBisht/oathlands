import * as wasm from "../wasm/node/oathlands.js";
import { agentView } from "./_lib/agent.ts";
import { feePayer, relaySecret } from "./_lib/config.ts";
import { body, handler } from "./_lib/http.ts";
import { cleanCallsign, lobbyOptions, RuleError } from "./_lib/input.ts";
import { decodeMatchId, issueKey, newMatchId } from "./_lib/keys.ts";
import { checkCreateLimits, noteCreated } from "./_lib/limits.ts";
import { rememberMatch } from "./_lib/matches.ts";
import { logMemo, step } from "./_lib/memo.ts";
import { ix, matchAddress, readMatch } from "./_lib/program.ts";
import { transactionRefusal } from "./_lib/refusals.ts";
import { secondsNow } from "./_lib/rpc.ts";
import { send } from "./_lib/solana.ts";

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
      // Refuse a join that the state already says cannot succeed, before a transaction goes out.
      const current = await readMatch(match, deadline);
      if (!current) {
        return { status: 404, payload: { error: "This match could not be found. Open a new match by leaving world empty." } };
      }
      const refused = wasm.joinError(current.state, callsign, secondsNow());
      if (refused) return { status: 409, payload: { error: joinRefusal(refused) } };
    }
    let slot: number | undefined;
    try {
      if (creating) noteCreated();
      slot = (await send(instructions, creating ? 70_000 : 30_000, deadline - 1_500, authority)).slot;
    } catch (error) {
      const refusal = transactionRefusal(error);
      if (refusal) return { status: 409, payload: { error: joinRefusal(refusal) } };
      // If the send timed out after submission, recover the same key when the seat is visible.
      const recovery = await readMatch(match, deadline).catch(() => null);
      if (!recovery || wasm.seatOf(recovery.state, authority.publicKey.toBytes()) < 0) throw error;
      slot = recovery.slot;
    }
    const current = await readMatch(match, deadline, slot);
    const seat = current ? wasm.seatOf(current.state, authority.publicKey.toBytes()) : -1;
    if (!current || seat < 0) throw new Error("Confirmed seat missing");
    rememberMatch(match);
    return { payload: { apiKey, ...agentView(match, current, seat) } };
  } catch (error) {
    if (error instanceof RuleError) return { payload: { error: error.message } };
    throw error;
  }
});
