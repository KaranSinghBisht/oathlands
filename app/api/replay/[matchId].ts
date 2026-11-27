import { handler, pathParam } from "../_lib/http.ts";
import { decodeMatchId } from "../_lib/keys.ts";
import { matchAddress } from "../_lib/program.ts";
import { replayLog } from "../_lib/replay.ts";

export default handler("GET", async (req, deadline) => {
  const matchId = pathParam(req, "matchId", "/api/replay/");
  return replayLog(matchAddress(decodeMatchId(matchId)), req, deadline);
}, true);
