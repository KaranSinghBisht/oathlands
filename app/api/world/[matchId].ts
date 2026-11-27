import { handler, pathParam } from "../_lib/http.ts";
import { decodeMatchId } from "../_lib/keys.ts";
import { matchAddress } from "../_lib/program.ts";
import { worldView } from "../_lib/views.ts";

export default handler("GET", async (req, deadline) => {
  const matchId = pathParam(req, "matchId", "/api/world/");
  return { payload: await worldView(matchAddress(decodeMatchId(matchId)), deadline) };
}, true);
