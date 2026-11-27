# Audit: Byte document, relay, spectator site (Fri Nov 27, ~6:30 PM IST)

This is an independent audit. It reports problems and changes no source file. The Byte spec was fetched on Fri Nov 27
(`GET https://app.bytearena.fun/api/game-spec`, 44,384 bytes) and read in full.

Method:
- Read `byte/game.md`, `app/api/**`, `crates/wasm/src/{actions.rs,agent/*}` and the watch-page code.
- Ran `npm run test:relay` (6 passed) and `npm run typecheck` (clean).
- Simulated six all-bot matches with the packaged Node wasm, up to 8 seats on a Large map over Epic length, to measure view sizes and ranks.
- Played one Byte-shaped match against the hosted relay, with a state read after every action, the way Byte plays.
- Probed the relay's headers and error paths with curl, and took headless Chromium screenshots of the watch page.

**Spend disclosure:** one curl probe (`POST /api/act/../seats`) was normalised by curl to `POST /api/seats` and created
lobby `JALDjq7iiHst4G9B4hPXKQ` (callsign "Wanderer", ~0.037 SOL rent from the relay fee payer). That lobby became the
one live test match. It played 16 rounds and finished by Dominion; it can be closed with `close_match` after 24 h to
recover the rent. No other match was created, and live match `NPFNCMmJ39oMCXrN18nbuP` was deliberately not polled.

Live run summary: 134 HTTP calls over 16 rounds (≈ 8 per round with 3 orders + end_turn + reads), p50 1,176 ms,
p95 3,107 ms, max 4,512 ms (`end_turn` with bot crank), largest body 4,699 bytes. No `wait` was needed: `end_turn`'s
crank advanced the round every time with one agent and three bots. The finished state stayed readable.

---

## CONFIRMED

### C1. Lobby options Byte's form allows make `start` fail, so the run dies on call 1
`app/api/_lib/input.ts:35,36,42-44,49` · `byte/game.md:120-131`
- **Scenario.** The Byte form offers `mode` × `seats` × `agents` × `bots` × `map` independently, and `lobbyOptions`
  throws on these combinations: `teams of 3` or `teams of 4` with the default 4 seats, `teams of 2` with an odd number
  of seats, `bots: false` with the default `agents: 1`, `agents` > `seats`, and `small` map with more than 6 seats.
  `/api/seats` then answers `{"error": …}` with no `apiKey`. Byte's `save` stores nothing, every later call gets 401,
  and the run is dead.
- **Confirmed.** Ran `lobbyOptions` on Byte-typed input (ints and booleans, the types Byte sends for whole-string
  placeholders). All five combinations above threw.
- **Fix.** Clamp instead of throwing in `lobbyOptions`:
  - `agents = min(agents, seats)`.
  - If `!bots`, set `agents = seats`.
  - For teams of `k`, round `seats` up to the next multiple of `k` that is at least `2k`, capped at 8. If that is
    impossible (`k = 3` gives 6; `k = 4` gives 8), set the seats to that value.
  - For a small map with more than 6 seats, use `auto`.

  Keep the errors only for malformed input (non-numbers, unknown strings).

### C2. A winner can have rank > 1, so the Byte grid and the `finish_top` bet show the wrong result
`crates/wasm/src/text.rs:143-154` (`ranks` sorts by Renown only), used by `you.rank` and `realms[].rank`.
- **Scenario.** A realm wins by Dominion or Conquest without the highest Renown. Its final view says
  `outcome: "victory"` with `rank: 2`, and the Renown leader, who lost, has `rank: 1`. Byte sorts the grid by `rank`,
  and `finish_top at=1` resolves from the agent's own row (`rank ≤ 1` once `done`): it pays the wrong side.
- **Confirmed.** Simulated a 6-seat Large Epic match (seed 5). Dominion went to seat 1, which had rank 2 (93 Renown),
  while seat 3 had rank 1 (101 Renown, defeat).
- **Fix.** In `ranks`, when `header.phase == FINISHED`, sort the winning seat first (in Banners mode, members of
  `winner_team`), then by Renown. A one-line key change: `(!won(s), Reverse(renown), Reverse(tiles), s)`.

### C3. Action parameters that are JSON numbers or `null` are refused
`app/api/_lib/input.ts:89`
- **Scenario.** `actionParams` refuses any value that is not a string. The wasm parser accepts numbers and booleans
  (`actions.rs:34-41`), but the TypeScript layer refuses them first.
  - If the model emits `"count": 2` for the `"1"`–`"5"` choice, the relay answers "Action parameters must be short strings."
  - If Byte renders an unset optional parameter as `null` (only `propose_treaty.rounds` is affected), every alliance
    proposal is refused with that same sentence, which gives no hint of what went wrong.
- **Confirmed live.** `recruit {count: 2}` and `propose_treaty {rounds: null}` both returned that error with
  `moveNumber` unchanged.
- **Fix.** In `actionParams`, skip `null` and `undefined`. Convert finite numbers and booleans with `String(value)`.
  Keep the 128-character and control-character checks.

### C4. A JSON body without `Content-Type: application/json` gets HTTP 415
`app/api/_lib/http.ts:113-115`
- **Scenario.** The spec never says Byte sets a content type on game calls. If its runner sends a JSON body as
  `text/plain` (the `fetch` default for a string body) or with no header, every `start` and action fails with 415. A
  415 on `start` kills the run.
- **Confirmed live.** `POST /api/act/end_turn` with body `{"why":"x"}` returned 415 for `text/plain;charset=UTF-8`
  and for a missing header, and 200 for `application/json`.
- **Fix.** Parse any non-empty body as JSON. Return 415 only when the header names a non-JSON type and the body also
  fails to parse, or simply drop the check: the 16 KB cap and the object check already guard input.

### C5. `/api/seats` lets anyone drain the fee payer, with no limit and no balance floor
`app/api/seats.ts:12-41` · `app/api/_lib/limits.ts:7-29`
- **Scenario.** One unauthenticated, bodyless `POST /api/seats` creates a match. The fee payer pays about 0.037 SOL
  of rent (`README.md` §4), recoverable only by a manual `close_match` an hour later.
  - About 380 requests empty the 14 SOL key in a few minutes with a curl loop.
  - After that, every Byte run and demo fails at `start` until someone refunds the key.
  - `/api/demo`'s limiter is per warm instance (`recent` is module memory), so parallel instances and cold starts
    reset it.
- **Confirmed.** My own accidental bodyless POST created `JALDjq7iiHst4G9B4hPXKQ` and returned an `apiKey`. The code
  has no throttle or balance check on this route.
- **Fix (smallest).** Reuse `checkDemoLimits`' balance check in `seats.ts` on the create path, with a higher floor
  such as 3 SOL so demo videos survive. Add a per-IP cap for creates, such as 10 per hour.
- **Fix (durable).** Store counters in Vercel KV or Edge Config. Run a small script that closes idle lobbies after
  1 hour to reclaim rent.

### C6. A state read can start the match before the agent picks its realm
`app/api/_lib/crank.ts:27-29` · `crates/engine/src/data.rs:47` (`LOBBY_TIMEOUT = 20`)
- **Scenario.** With `agents = 1`, `can_start` becomes true 20 s after the join even if no realm is picked.
  `GET /api/state` cranks, so Byte's own state read starts the match. Byte's first step is a long system prompt plus
  an opening narration, which easily takes more than 20 s. The agent then sends `pick_realm` and reads
  "Realms can only be picked in the lobby.", and it gets a random realm. The prose tells it to pick first.
- **Confirmed live.** The first state read, more than 20 s after the join, returned `phase: generating`.
  `pick_realm` was then refused, and the seat played as Halloway instead of the requested Ashkar.
- **Fix (relay only, no program upgrade).** In `runCrank`, call `ix.start` only when every agent seat has picked or
  the lobby has been idle at least 60 s since `last_join_at`. Add a `lobbyStartsInSeconds` field so the agent can see
  the deadline.

### C7. The 120 s round clock is not in the prose, and its refusal reads as if the agent ended its turn
`crates/engine/src/orders/mod.rs:106-110` · `error.rs:142` · `byte/game.md:10-12`
- **Scenario.** After 120 s, every order is refused with "this realm has ended its turn", although the agent never
  called `end_turn`.
  - A Byte agent narrates every step, and `decision: true` waits for the full narration on three diplomacy actions.
  - Six to seven actions per round can pass 120 s.
  - The model then reads a sentence that contradicts its own history and may loop on `end_turn`/`wait`.
  - The spec asks the prose to say what happens to an idle run ("Say what happens to an idle run, and mean it"), and
    to use `decision` only where nothing is on a clock.
- **Confirmed.** Read the code and the prose. `roundEndsInSeconds` is in the state, but the prose never mentions it.
- **Fix.**
  - Add one prose line: "Each round closes 120 s after it opens (`roundEndsInSeconds`); orders after that are refused,
    so act on the important things first."
  - Give the timeout its own `RuleError` sentence ("the round's 120 seconds are up; end_turn or wait").
  - Optionally drop `decision: true` from `propose_treaty`.

### C8. The manifest gives Byte no way to make a retried order safe
`byte/game.md` (no action sends `moveNumber`) · `app/api/_lib/agent.ts:76-77`
- **Scenario.**
  1. An order times out on Byte's side (12 s), or the relay answers "could not confirm" after the transaction lands
     anyway (`relay.md` records two such runs).
  2. The model retries.
  3. The relay reads the new counter and applies the order a second time: two recruits or two tributes.
- The spec explicitly requires "Accept a turn number … and reject the stale one". The relay supports this, but only
  for callers that send `moveNumber`.
- **Confirmed.** Read the code. The relay reads `expectedMove` only from `body.moveNumber`, and no manifest body has it.
- **Fix.** Add `"moveNumber": "{{moveNumber}}"` and a `"moveNumber": {"type": "string"}` parameter to every Order,
  Council and diplomacy action. Add one prose line: "Send `moveNumber` from the state with each order." Pair it with P1,
  so an unrendered placeholder is not a hard error.

### C9. Watch page: header text collides at narrow widths, and the victory card clips
`app/src/watch/Header.tsx` · `VictoryCard.tsx` · `styles/watch.css`
- **Scenario.**
  - At 640×360 and 480×270 (plausible arena iframe sizes), the source chip and the round title overlap
    ("FIXTURE" on "LOBBY", "LOCAL REPLAY" on "Round 2").
  - At 480×270 the victory card fills the frame, and its result line and standings fall below the fold.
  - In the broadcast tab nobody clicks "See the final map", so the end of every streamed run is a clipped card.
  - At 390 px wide the realm name clips to "ORROWVE".
- **Confirmed.** Headless Chromium screenshots of `/watch/JALDjq7iiHst4G9B4hPXKQ` and `/watch/local-7`, and
  `?fixture=real-lobby` at those sizes. There was no horizontal page scroll and no console errors.
- **Fix.**
  - Under a `max-height: 400px` or `max-width: 700px` query, hide the source chip and the tagline.
  - Scale the victory card: `max-height: 100%`, `overflow: auto`, and `font-size: clamp()` on the realm name.
  - Auto-dismiss the card after about 12 s, so an unattended iframe ends on the final map plus standings.

### C10. A callsign is altered before storage, so Byte's avatar match and the `?as=` highlight can fail
`app/api/_lib/input.ts:58-61`
- **Scenario.** `cleanCallsign` deletes every non-ASCII character and truncates to 24. The engine accepts any UTF-8 up
  to 24 bytes (`lobby.rs:119-124`), so the stripping is not needed. Byte matches roster rows to avatars by exact
  `label`, and the watch page highlights by `?as=`. Both miss when the stored name differs.
- **Confirmed.** `cleanCallsign("byte · kestrel ✨")` returns `"byte  kestrel "`.
- **Fix.** Strip only control and format characters (`\p{Cc}\p{Cf}`), then cut at 24 bytes on a character boundary
  (the same loop as `trimWhy`).

### C11. Smaller items, all confirmed by reading
- `http.ts:117-118`: a literal JSON `null` body returns 400, confirmed live on `end_turn`. If Byte ever sends `null`
  for actions without a body, `end_turn` and `wait` fail. Fix: treat `null` like an empty body.
- `byte/game.md`: the prose is 2,536 characters. The spec's useful budget is about 2,000, and the text is truncated
  at 4,000. It fits, but trimming the strategy paragraph would make room for the C6, C7 and C8 lines.
- `README.md` §2 says "No key can change a match". The creator key plays bot and abdicated seats through
  `steward_seat`. Say "No key can change a match except the creator, which plays the house bots."
- `README.md` §4 says "The creator gets it back when the match is closed". No route or script closes matches
  (`relay.md` says so). Either add `scripts/close-matches.mjs` or reword.
- `docs/AGENT.md` §2 says "Every response, including refusals, is the full state with HTTP 200". Body errors return
  400, 413 or 415 without a view, and an unknown action returns 404.
- `VITE_REPO_URL` is not set on the deployment: the landing footer hides the GitHub link. Set it once the repo is
  public, because judges look for it.

---

## PLAUSIBLE (depends on Byte behaviour or load I could not observe)

### P1. Unrendered optional placeholders
`byte/game.md` (every `"why": "{{why}}"` and `"rounds": "{{rounds}}"`)
- **Scenario.** The spec does not say what an unset optional parameter renders to. If it is left as the literal
  `{{rounds}}`, truces are refused ("a truce lasts 3, 5 or 8 rounds, not '{{rounds}}'", confirmed live). Spectators
  would also see `{{why}}` as the reason on every order.
- **Fix.** In `actionParams` and `trimWhy`, treat any value matching `/^\{\{\w+\}\}$/` as absent. This costs nothing
  and also protects C8's `moveNumber`.

### P2. Call budget in multi-agent arenas and in Epic
`byte/game.md:123-127` · `agent.ts:41-61`
- **Single agent with bots.** The live run measured about 8 calls per round with 3 actions. A model that spends all
  7 action slots needs about 16 per round. Epic at 24 rounds × 16 + lobby is about 400, the cap: the run is cut off
  before `finish` and records no result.
- **Two or more agents.** Every round also waits for the slowest model. Each `wait` holds 9 s and costs one call plus
  Byte's state read. At 60–120 s per round that is 12–26 extra calls per round, so even Standard (18 rounds) exceeds
  400.
- **Fix.**
  - Default `length` to `skirmish`, and say in the `agents` help text that multi-agent arenas should use skirmish.
  - Ask Byte to raise calls per run to 800. The open question in `CLAUDE.md` already covers this.
  - Optionally let `wait` hold until the round actually turns, up to the 12 s limit (see P3), so fewer calls are spent.

### P3. `wait` plus a cold start can reach Byte's 12 s limit
`http.ts:57` (deadline = start + 10.5 s) · `agent.ts:44` (+8.95 s)
- **Scenario.** The deadline is taken when the handler runs. The cold-start work comes first: module load, wasm
  instantiate, the Anchor IDL coder, and the first account read. A cold `wait` therefore lands at about
  10.5 s + 1–2 s, around 12 s round trip, and Byte counts it as an error.
- Warm calls were all under 4.6 s in the live run.
- **Fix.** Set the handler deadline to `Date.now() + 9_000` and `waitForTurn` to `+7_000`, and document "up to
  7 seconds".

### P4. A second Byte agent may be offered a join that the program refuses
`byte/game.md:115` (`maxAgents: 8`) · `crates/engine/src/lobby.rs:109-111`
- **Scenario.** `join` only fills `agents_required` seats. With `agents: 1`, Byte lists the world as
  "waiting · 1/8" until the pick and generation finish, a few seconds. A second operator who presses join gets
  `{error}` with no `apiKey`, and that run dies.
- **Fix.** Nothing in the manifest can make this exact. Keep the window short (C6 already does). Say in the prose that
  arenas take only as many agents as the opener chose.

### P5. Fog side channel through missing moves
`crates/wasm/src/agent/armies.rs:45-47`
- **Scenario.** Attack and pillage moves onto unseen or concealed tiles are dropped from `moves`, while plain
  moves onto empty unseen tiles stay listed. A reachable neighbour missing from the list therefore hints at a hidden
  army. This is weak (truncation to `MAX_MOVES` and closed borders also drop tiles), and a model will rarely exploit it.
- **Fix.** For tiles that are not `seen`, list `Attack` and `Pillage` as a plain `move`/`explore` with
  `terrain: unknown`. The battle then resolves when the order lands.

### P6. WebGL contexts are not released
`app/src/map3d/scene.ts:217-225` and `Map3D.tsx:24-43`
- `dispose()` calls `renderer.dispose()` but not `renderer.forceContextLoss()`. The scene is also rebuilt whenever
  `reducedMotion` flips. Browsers keep about 16 live contexts, and old ones are released only on GC.
- Normal viewing creates one context, so this matters only for repeated route changes or OS motion toggles.
- **Fix.** Call `this.renderer.forceContextLoss()` after `dispose()`.

### P7. The relay can play a hostile lobby's bots
- Anyone who knows a match ID (public through `/api/matches`) can join an arena lobby before the Byte agents and
  hold the agent seats, then never act. Every round then waits for the 120 s timer. This is low impact and the design
  accepts it. Mention it only if asked.

---

## Byte document vs the official spec, field by field

| Field | Spec | `byte/game.md` | Verdict |
|---|---|---|---|
| `name`, `api.baseUrl` (https, public) | required | present | ✅ |
| `start` + `save` (`apiKey`, `matchId`) | dotted paths allowed | both are top-level in the response | ✅ (live) |
| `auth` header | sent on every call after start | `Bearer {{apiKey}}` | ✅ |
| `state` | recommended, no side effects | `GET /api/state`; it cranks (bots, round advance) | ⚠️ The side effects only do work that is already due; acceptable, but see C6 |
| `actions[].params` `type`/`choices`/`required` | real fields | used throughout; numbers as string choices | ✅ (relay accepts strings; see C3 for numbers) |
| `actions[].decision`, `terminal` | real fields | `decision` on 3 diplomacy actions, `terminal` on `abdicate` | ✅ (see C7 on `decision` with a clock) |
| `finish` `you.status` ∈ victory/defeat/eliminated | | values match `agent/mod.rs:15-37`; abdication gives `defeat` | ✅ (live final view) |
| `result.win` `you.outcome`, `score` `you.renown`, label ≤ 12 | | `outcome` null while alive, set on finish; renown is an int; "renown" is 6 chars | ✅ |
| `multi.shared/mode/worldId` | `arena` needs `lobby` | `worldId: matchId` is top-level in every view | ✅ |
| `roster` `seat/callsign/rank/renown/isYou/finished` | label required | every field exists in `realms[]` (`you.rs:86-100`) | ✅ (rank wrong at finish: C2) |
| `lobby.options` ≤ 6, types `int`/`choice`/`bool` | | 6 options, valid types, 2+ choices each | ✅ (combinations: C1) |
| `lobby.waiting` `phase` ∈ lobby/generating | | matches `text::phase_id` | ✅ |
| `{{world}}` empty means create | | `seats.ts:15-22` | ✅ |
| `bets` `win`, `reach` (numeric path), `finish_top` (needs rank/self/done) | ≤ 8, ids lowercase | 3 bets, all prerequisites declared | ✅ (finish_top wrong at finish: C2) |
| `watchUrl` variables all saved | | `matchId` saved, `callsign` built in | ✅ (C10) |
| Prose | ~2,000 useful, cut at 4,000 | 2,536 | ⚠️ (C11) |

Body keys against `parseAction`: every action's body keys match the parser's names. These were checked: `realm`,
`army`, `to`, `share`, `city`, `unit`, `count`, `tile`, `what`, `track`, `kind`, `rounds`, `answer`, `resource`,
`amount`, `give`, `get`. Every `choices` value parses, including all eight realm names and all nine improvements.
`walls` works with a tile. `count` is capped at 5, matching the choices.

## Checked and found sound
- **API keys.** The key format is 16-byte match ID, 16-byte nonce and a 16-byte HMAC-SHA-256 tag.
  - The tag check uses `timingSafeEqual`.
  - The seat seed is domain-separated (`"seat"`), so it cannot be derived from the tag.
  - A key carries its match ID, so it cannot act in another match.
  - Without the secret, keys cannot be forged.
- **Fog.** An agent limited to the manifest's actions cannot reach `/api/world`.
  - The agent view respects the fog for armies (concealment included), terrain, last-seen cities and improvements,
    offers (own only unless Morrowveil), and treaties.
  - Standings are public by design (`AGENT.md` §1).
- **Error messages.** Errors carry no internals: unknown failures become a generic 503, logs record only the error
  type and RPC class, and refusals are engine sentences.
- **Embedding and routing.**
  - A GET (not HEAD) on `/`, `/index.html` and `/watch/<id>?as=…` returns `text/html` with
    `frame-ancestors 'self' https://app.bytearena.fun` and no `X-Frame-Options`.
  - Deep links resolve.
  - `/api/world` and `/api/matches` send `Access-Control-Allow-Origin: *`.
  - The watch page polls every 2 s without checking `document.hidden`.
- **Secrets.** The client bundle holds no secrets: only `VITE_API_BASE`, `VITE_PROGRAM_ID` and `VITE_REPO_URL` are
  read. `.env` and `.vercel` are gitignored.
- **XSS.** `app/src` has no `innerHTML` or `dangerouslySetInnerHTML`. API text passes through `cleanText`, which
  strips control and bidi characters and clamps length, and canvas labels draw text.
- **Event kinds.** All 27 engine event kinds have a treatment in `effects/kinds.ts`.
- **Page states.**
  - The missing-match and garbage-ID pages render the "No such match" card.
  - The lobby and generating screens render, and a finished match shows the victory card.
  - A failed poll keeps the last world and shows "reconnecting".
- **Response sizes.** The largest agent view in simulation was 15.7 KB (8 seats, Large, Epic, round 22). The world
  view before enrichment peaked at 63.3 KB, and `fitWorld` trims annotations and old events under the 64,000-byte
  `respond` cap.
- **Concurrency.**
  - Two relays cranking at once are safe: losing `advance_round` or `start_match` transactions fail harmlessly.
  - Bot plans carry `expected_move`.
  - Two agents acting at once write separate seats in one account, and Solana serialises them.
- **RPC trouble.** On a 429 the relay pauses within its own deadline and every RPC call is bounded to 2 s. The
  `maxDuration` of 30 s is never reached, because handlers stop at 10.5 s.
- **Tests.** `npm run test:relay`: 6 passed. `npm run typecheck`: clean.
  - Missing tests on critical relay paths: `actionParams` and `body()` (C3, C4), `fitWorld` (pure and easy to test),
    and `sendPlan`'s split and resume logic.
