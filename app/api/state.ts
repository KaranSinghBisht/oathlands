import { agentContext, getState } from "./_lib/agent-view.ts";
import { handler } from "./_lib/http.ts";
import { authenticate } from "./_lib/keys.ts";
import { matchAddress } from "./_lib/program.ts";

export default handler("GET", async (req, deadline) => {
  const { matchId, authority } = authenticate(req);
  const context = await agentContext(matchAddress(matchId), authority, deadline);
  return { payload: await getState(context, deadline) };
});
