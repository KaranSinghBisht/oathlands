import { handler } from "./_lib/http.ts";
import { recentMatches } from "./_lib/matches.ts";

export default handler("GET", async (_req, deadline) => ({ payload: await recentMatches(deadline) }), true);
