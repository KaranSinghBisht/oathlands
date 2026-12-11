import { act, agentContext } from "../_lib/agent.ts";
import { body, handler, pathParam } from "../_lib/http.ts";
import { authenticate } from "../_lib/keys.ts";
import { matchAddress } from "../_lib/program.ts";

export default handler("POST", async (req, deadline) => {
  const { matchId, authority } = authenticate(req);
  const action = pathParam(req, "action", "/api/act/");
  const [params, context] = await Promise.all([body(req), agentContext(matchAddress(matchId), authority, deadline)]);
  return act(context, action, params, deadline);
});
