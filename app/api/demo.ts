import { feePayer } from "./_lib/config.ts";
import { body, handler } from "./_lib/http.ts";
import { lobbyOptions } from "./_lib/input.ts";
import { newMatchId } from "./_lib/keys.ts";
import { checkDemoLimits } from "./_lib/limits.ts";
import { rememberMatch } from "./_lib/matches.ts";
import { logMemo, step } from "./_lib/memo.ts";
import { ix, matchAddress, readMatch } from "./_lib/program.ts";
import { NotSubmitted, send, TxFailure } from "./_lib/solana.ts";

export default handler("POST", async (req, deadline) => {
  await body(req);
  const admission = await checkDemoLimits(req, deadline);
  const match = matchAddress(newMatchId());
  const options = { ...lobbyOptions({ seats: "4" }), agents_required: 0 };
  try {
    const memo = logMemo("demo", 0, [step.create(options, feePayer().publicKey)]);
    await send([ix.create(match, options), memo], 40_000, deadline - 1_250);
  } catch (error) {
    if (error instanceof TxFailure || error instanceof NotSubmitted) {
      admission.release();
      throw error;
    }
    // It may have landed; keep its place in the open-match count either way.
    admission.created();
    if (!await readMatch(match, deadline).catch(() => null)) throw error;
  }
  admission.created();
  rememberMatch(match);
  return { payload: { matchId: match.text } };
});
