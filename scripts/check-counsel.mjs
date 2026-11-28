// Plays one devnet match through the relay as an agent that leans on its advisers, and prints the result.
//
//   RELAY_BASE_URL=https://oathlands-game.vercel.app node scripts/check-counsel.mjs follow|lazy
//
// follow: calls only `follow_counsel`. lazy: calls only `end_turn`, leaving every Order to the advisers.
const base = process.env.RELAY_BASE_URL;
const mode = process.argv[2];
if (!base || !["follow", "lazy"].includes(mode)) {
  process.stderr.write("Usage: RELAY_BASE_URL=<url> node scripts/check-counsel.mjs follow|lazy\n");
  process.exit(2);
}

async function call(method, path, apiKey, body) {
  const response = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${method} ${path} answered ${response.status}: ${text.slice(0, 200)}`);
  }
}

function summary(state) {
  const did = (state.carriedOut ?? []).map(step => `${step.action} ${JSON.stringify(step.params)}`).join("; ");
  const you = state.you ?? {};
  return `r${state.round} ${state.phase} orders ${you.ordersLeft} renown ${you.renown} rank ${you.rank}` +
    (did ? ` | did: ${did}` : "") + (state.error ? ` | error: ${state.error}` : "");
}

function nextCall(state) {
  if (state.phase !== "playing" || state.you?.turnEnded) return ["wait", {}];
  return mode === "follow" ? ["follow_counsel", {}] : ["end_turn", { round: String(state.round) }];
}

async function main() {
  const seat = await call("POST", "/api/seats", null, { callsign: `check-${mode}`, length: "skirmish" });
  if (!seat.apiKey) throw new Error(`No seat: ${JSON.stringify(seat).slice(0, 200)}`);
  process.stdout.write(`match ${seat.matchId}\n`);
  let state = await call("POST", "/api/act/follow_counsel", seat.apiKey, {});
  process.stdout.write(`lobby follow_counsel -> ${summary(state)} realm ${state.you?.realm}\n`);
  if (!state.you?.realm) state = await call("POST", "/api/act/pick_realm", seat.apiKey, { realm: "Halloway" });
  const counts = { calls: 0, refused: 0, carried: 0 };
  for (let i = 0; i < 400 && state.phase !== "finished"; i += 1) {
    const [action, body] = nextCall(state);
    state = await call("POST", `/api/act/${action}`, seat.apiKey, body);
    counts.calls += 1;
    counts.carried += (state.carriedOut ?? []).length;
    if (state.error) counts.refused += 1;
    if (action !== "wait") process.stdout.write(`${action} -> ${summary(state)}\n`);
  }
  const table = (state.realms ?? []).map(r => `${r.rank}. ${r.realm} (${r.kind}) ${r.renown}`).join(" | ");
  process.stdout.write(`FINAL ${mode}: ${state.phase} ${JSON.stringify(counts)} you rank ${state.you?.rank} renown ${state.you?.renown} :: ${table}\n`);
}

main().catch(error => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
