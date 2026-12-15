import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";

import act from "../api/act/[action].ts";
import demo from "../api/demo.ts";
import matches from "../api/matches.ts";
import seats from "../api/seats.ts";
import state from "../api/state.ts";
import replay from "../api/replay/[matchId].ts";
import world from "../api/world/[matchId].ts";
import { clientErrorReply, respond } from "../api/_lib/http.ts";
import { localMetrics } from "../api/_lib/rpc.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const envFile = resolve(root, ".env");
if (existsSync(envFile)) loadEnvFile(envFile);
if (process.env.RELAY_FEE_PAYER_KEYPAIR) {
  process.env.RELAY_FEE_PAYER_KEYPAIR = resolve(dirname(envFile), process.env.RELAY_FEE_PAYER_KEYPAIR);
}

const routes = { "/api/seats": seats, "/api/state": state, "/api/demo": demo, "/api/matches": matches };
const port = Number(process.env.PORT ?? "8788");
const server = createServer((req, res) => {
  const path = (req.url ?? "").split("?")[0];
  const route = Object.hasOwn(routes, path) ? routes[path] :
    path.startsWith("/api/act/") ? act : path.startsWith("/api/world/") ? world :
    path.startsWith("/api/replay/") ? replay : undefined;
  if (!route) return respond(res, 404, { error: "This route was not found." });
  void localMetrics.run({ calls: 0, submitted: 0, rateLimited: 0 }, () => route(req, res));
});

server.on("clientError", clientErrorReply);
server.listen(port, "127.0.0.1", () => process.stdout.write(`Oathlands relay on http://127.0.0.1:${port}\n`));
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => server.close());
