import * as wasm from "../wasm/node/oathlands.js";
import { agentView } from "./_lib/agent.ts";
import { relaySecret } from "./_lib/config.ts";
import { body, handler } from "./_lib/http.ts";
import { cleanCallsign, lobbyOptions, RuleError } from "./_lib/input.ts";
import { decodeMatchId, issueKey, newMatchId } from "./_lib/keys.ts";
import { rememberMatch } from "./_lib/matches.ts";
import { ix, matchAddress, readMatch } from "./_lib/program.ts";
import { transactionRefusal } from "./_lib/refusals.ts";
import { send } from "./_lib/solana.ts";

export default handler("POST", async (req, deadline) => {
  const params = await body(req);
  try {
    const world = params.world ?? "";
    if (typeof world !== "string") throw new RuleError("The world must be a match ID.");
    const id = world.trim() ? decodeMatchId(world.trim()) : newMatchId();
    const match = matchAddress(id);
    const { apiKey, authority } = issueKey(relaySecret(), id);
    const join = ix.join(match, authority.publicKey, cleanCallsign(params.callsign));
    const creating = !world.trim();
    const instructions = creating ? [ix.create(match, lobbyOptions(params)), join] : [join];
    if (!creating && !await readMatch(match, deadline)) {
      return { status: 404, payload: { error: "This match could not be found." } };
    }
    let slot: number | undefined;
    try {
      slot = (await send(instructions, creating ? 70_000 : 30_000, deadline - 1_500, authority)).slot;
    } catch (error) {
      const refusal = transactionRefusal(error);
      if (refusal) return { payload: { error: refusal } };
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
