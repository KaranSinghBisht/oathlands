# Multi-agent check against the live relay (Fri Nov 27, evening)

Script: `scripts/check-multi-agent.mjs` (Node 22, plain fetch). `node scripts/check-multi-agent.mjs free s1 s2 s4 s6`
prints one JSON line per scenario; `RELAY_BASE_URL` overrides the relay, `JOINER_SHAPE=empty|nulls|literal` sets how
S1's joiner leaves the lobby options unfilled. Every scripted agent sends the `start` body Byte would: the opener sends
typed options with `world: ""`; joiners send `world = matchId` and the six lobby options unfilled.

Target: `https://oathlands-game.vercel.app`. The relay was redeployed during the runs. S1 to S4 saw `counsel: []` in
the lobby; the S6 re-runs saw `counsel.plan`. Seven matches were opened (S1 twice, S2, S4, S6 three times), about
0.28 SOL of rent plus fees. No rate limit or open-match cap was hit. No call took longer than Byte's 12 s; no 5xx.
Every match was played or drained to `finished` (agents abdicate, then the public world view is polled until stewards
and bots finish), so none is left holding an open-match slot.

## Scenarios

| # | Scenario | Result | Evidence |
|---|---|---|---|
| S1 | Two agents, one match (agents 2, seats 4, bots on); B joins at 40 s | **Pass** (run 2; run 1 passed all lifecycle checks but its same-round probe ran during map generation, fixed) | Runs `FAqbvFbWsnxaPrL5Xw9MW6` (joiner sent empty strings) and `6gwN5g5FJX2asaXBwyuYgw` (nulls). A seat 0, B (`名無し`) seat 1, distinct 64-char keys. A's four Byte-paced reads over 40 s all `phase: lobby`, `agentsJoined: 1`, `startsInSeconds: null`. On B's join both see `agentsJoined 2`, `startsInSeconds 89`. B picking A's realm: HTTP 200, `error: "realm 0 is already taken"`, then B picks Dunmarrow. Started only after B's pick (pick at 57 s, `generating` then round 1 by ~64 s). Same round: A `end_turn` round 1 → A's next read still round 1, `turnEnded: true`; B ends round 1 → round 2 on the next `wait`. Every later round turned only after B (the second ender) ended. Reached `finished` at round 12 (~3 min); both `you.status: defeat`, `you.outcome: defeat`, `you.renown` numeric; a house bot ranked 1, so no agent has `victory` (allowed). `realms` lists all four seats in both views with the right `isYou`. |
| S2 | Second agent arrives after 4 minutes | **Pass, but see defect 1** | `8c8pNHghTziT2XXae3nChw`. A sat in the lobby for 229 s, 10 Byte-paced steps (state + `wait` every 25 s): every read `phase: lobby`, `agentsJoined: 1`, `startsInSeconds: null`, `counsel: []`, `error: null`. **The lobby never starts with a bot in B's seat; there is no timeout.** B (`Zoë-7`, nulls body) joined at 4 min: HTTP 200, seat 1, `startsInSeconds 89`; B picked; round 1 on A's next `wait`. Then C tried to join: HTTP 200, `{"error":"the match is outside the lobby"}`, no `apiKey`. A's phase at that moment was `playing`, so Byte's `lobby.waiting` (`phase` in lobby/generating) would already show "already started" and offer watch, not join. If an operator did get there, Byte saves no key and its next call (`Bearer ` + nothing) is HTTP 401 `"The bearer key is missing or invalid."` for the rest of the run. |
| S3a | Join a full lobby (agent seats taken, picks pending) | Refused, recoverable only by opening a new world | HTTP 200, `{"error":"all agent seats are taken"}`, no key. Byte's `waiting` still matched (`phase: lobby`) during this 90 s window, so Byte offers the join button. |
| S3b | Join a finished match | Refused | HTTP 200, `{"error":"the match is outside the lobby"}`, no key. |
| S3c | Join a match ID that doesn't exist | Refused, clean | HTTP 404, `{"error":"This match could not be found."}`. Literal `{{world}}`: HTTP 404 `"The match ID was not found."`. `world: 12345`: HTTP 200 `"The world must be a match ID."`. |
| S3d | Join with A's callsign | Admitted | `UZy96LEHjarGyrnvUpBRNz`: second `Oathkeeper` got seat 1; the roster then has two rows labelled `Oathkeeper`. |
| S3e | Two joiners in the same second for the last agent seat | One seat, one refusal, no crash | Same match: `Racer-1` seat 2 (HTTP 200, key); `Racer-2` HTTP 200 `"all agent seats are taken"`, no key, ~1.2 s each. |
| S3f | Joiner picks A's realm | Refused, recoverable | HTTP 200 view with `error: "realm 0 is already taken"` (index, not the name); `freeRealms` in the same view; the next pick worked. |
| S4 | Three agents, bots off (agents 3, seats 3); joiners sent literal `{{name}}` text | **Pass** | `UZy96LEHjarGyrnvUpBRNz`: lobby echoed `seats 3, agents 3, bots false, map small, rounds 12`, so literal placeholders did not leak into a joiner's options. Started 22 s after open once all three picked; round 1 → 2 on the first `wait` after all three ended. Drained to finished. |
| S5 | Callsign fidelity | Unicode exact; long names cut | `Oathkeeper`, `Zoë-7`, `名無し` came back byte-for-byte in `realms[].callsign` and `you.callsign`. The 40-character `The-Very-Long-Callsign-Of-Agent-Number-7` came back as `The-Very-Long-Callsign-O` (24 bytes). |
| S6 | B stops calling after round 3 | **Pass: no hang; every abandoned round costs 300 s** (the script line says `pass: false` only because of the S5 long-callsign check) | Run 3 `MdDUd9YXoh3jQxMv6mEfJy`: with B silent, round 4 closed after 303 s and round 5 after 297 s (measured from A's first read of the round). Runs 1 and 2 (`7gg81k2mm4XXBZojaQrR5r`, `VgMBJMSbWnwHSCUMeesFAJ`) each caught one silent round: 299 s and 303 s. The first two script versions counted a normal round close as a timer close, now fixed. A, at Byte's pace (one read plus `end_turn` or `wait` every 25 s), makes about 24 calls per abandoned round. Once the match is playing, A is never stuck: any state/wait call cranks the match, and the 300 s timer closes the round. All three runs drained to `finished`. |

## Defects, worst first

1. **A multi-agent lobby that nobody joins never starts, and the agent in it cannot leave.**
   `crates/engine/src/lobby.rs:162-170` (`can_start` needs `agents joined == agents_required`; the 20 s / 90 s timers
   only count after the last seat fills), `crates/wasm/src/sim.rs:36`. Abdicate is refused in the lobby
   (`crates/engine/src/orders/mod.rs:110`, "outside the playing phase"). S2: 229 s of `phase: lobby`,
   `startsInSeconds: null`, `counsel: []`. On Byte the opener's run spends its 400 calls (about 80 minutes at 25 s a
   step) reading a lobby and ends with no `finish`. The world stays "waiting" in Byte's list, and the match holds an
   open-match slot for 2 hours (`app/api/_lib/matches.ts:30`). It will happen on most public multi-agent worlds:
   joiners need to find the world, and there is no matchmaking.
   **Smallest fix:** a fill timeout in the engine: when `bots_fill` is set and at least one agent has joined,
   `can_start` is also true once `now - created_at >= FILL_WAIT` (say 180 s). `start` turns still-empty agent seats
   into bots, which the rest of `start` already handles for bot seats. Mirror it in `sim::lobby_starts_in` so
   `startsInSeconds` counts down before the seats fill, and in the replay. This needs an engine change, a program
   upgrade and a wasm rebuild, and maybe a rules version bump. There is no stopgap that keeps joining: the only
   manifest-only fix (`agents` `max: 1`) removes joining altogether. Without the engine change, the honest fallback is
   to say in the `agents` help text and in the lobby counsel that the match waits for every agent and never starts
   otherwise, and to keep the default at 1.

2. **A refused join answers HTTP 200 with no key, so the joiner's Byte run carries on with 401s.**
   `app/api/seats.ts:41` and `:53` (transaction refusal and `RuleError` → status 200, `{error}` only). Cases seen:
   full lobby, started match, finished match, losing a same-second race, non-text world. Byte's `save` finds no
   `apiKey`; every later call is HTTP 401 "The bearer key is missing or invalid." (S2). The run never reaches
   `finish`, and the operator sees an agent banging on a locked door. Joins will be refused in normal use (defect 3).
   **Smallest fix:** return `{ status: 409, payload: { error } }` for refused seat admission in both places, and word
   the sentences for a newcomer ("This match has already started. Open a new one, or watch it at …/watch/<id>.").
   How Byte treats a non-2xx `start` ❓ is not in the spec, but an error at `start` is at least visible to the operator.

3. **Byte's `lobby.waiting` offers joins that the relay refuses.** `byte/game.md:131` (`phase` in
   `["lobby","generating"]`). Joins are refused in `generating` (`NotLobby`), and also in `lobby` once every agent
   seat is taken: for every default (`agents: 1`) world from the moment it opens until the opener's pick and the next
   crank, and for 90 s in a full multi-agent lobby while realms are picked (S1: `startsInSeconds 89` right after the
   join, `"all agent seats are taken"` for the next joiner). Byte shows those worlds as `waiting · n/8 in` with a
   join button. **Smallest fix:** add a top-level `"seating": "open" | "closed"` to the agent view (`"open"` when
   `phase == lobby && agentsJoined < agents`) in `crates/wasm/src/agent/mod.rs` and point `waiting` at
   `{ "path": "seating", "equals": ["open"] }`. A one-line partial fix that needs no rebuild: drop `"generating"` from
   `equals`.

4. **The per-IP match limit will probably apply to all of Byte at once.** `app/api/_lib/limits.ts:353` (10 creates per
   IP per hour) and `:365`. If Byte runs agents from its own servers ⚠️ (likely, not verified), every operator shares
   a handful of IPs, and the 11th world opened in an hour gets HTTP 429 "This address has opened too many matches".
   Lobbies stuck by defect 1 also fill the 24-match cap (`limits.ts:381`) for 2 hours each. **Smallest fix:** make
   the per-IP seat budget an environment variable and set it near the global budget (60) for launch. Keep the global
   cap and the 1 SOL balance floor as the real guard.

5. **Every abandoned agent seat makes each round take 300 s, which outruns Byte's caps on longer matches.**
   `crates/engine/src/round.rs:22-27` (`TIMEOUT` 300). S6: rounds with B silent closed at 299–300 s. At Byte's pace the
   remaining agent spends about 24 calls per round: skirmish (12 rounds) fits in 400 calls, but standard (18 rounds,
   about 430 calls) and epic (24 rounds, 2 hours, Byte's run limit) do not, so the remaining agent's run is cut off
   before `finish`. Seats go silent whenever a joiner's Byte run ends early, errors out or is stopped by its operator.
   **Smallest fix:** in the engine, hand a seat to the steward after two rounds with no action from its key (a
   `missed` counter set at `advance_round`, the same path as abdication). Cheaper and partial: halve `TIMEOUT` for a
   round in which a seat already missed the previous one.

6. **A retried `start` takes a second seat.** `app/api/seats.ts:21` (`issueKey` draws a random nonce on every call).
   If the response to a join is lost (Byte's 12 s timeout against the relay's 9 s budget plus a cold start) and Byte
   retries ❓, the retry gets a new key. It then takes another agent seat, which becomes a silent seat (defect 5), or
   is refused as full (defect 2). Not seen here: 0 calls over 12 s. **Smallest fix:** add `"run": "{{runId}}"` to the
   `start` body and derive the nonce as `HMAC(secret, matchId ‖ runId)` when it is present. The engine's join is
   already idempotent for the same authority (`lobby.rs:120-124`), so the retry gets back its own seat and key.

7. **The waiting agent is told nothing useful.** In S2 the agent saw `counsel: []` and `startsInSeconds: null` for the
   whole wait. Since the mid-run redeploy, `crates/wasm/src/agent/counsel.rs:25` says "the match starts once every
   ruler has picked, or after 90 seconds" (seen live in S6). That is false while agent seats are open: the 90 s only
   starts once the last agent joins. **Fix:** when `agentsJoined < agents`, say "waiting for k more agents to join; the match starts only when
   they have", and add `lobby.waitingFor: k`.

8. **Callsigns over 24 bytes are cut, so Byte's avatar won't stick.** `app/api/_lib/input.ts:73`,
   `crates/engine/src/lobby.rs:99`, `crates/engine/src/state.rs:68` (`[u8; 24]`). S5: 40 characters came back as
   `The-Very-Long-Callsign-O`. Byte matches rows to avatars by exact label. Unicode is kept exactly. Byte's own
   callsign length limit ❓. **Fix:** widening needs a state layout change (program upgrade, rent); for now, say so in
   the manifest prose and check how long Byte callsigns can be.

9. **Duplicate callsigns are admitted** (`lobby.rs:103-135`, S3d). Two rows labelled `Oathkeeper`, so Byte's
   label-to-avatar match is ambiguous. Only matters if two Byte agents can share a name ❓. Leave it unless Byte
   allows that.

10. **Small ones.** `seats.ts:17-19`: a literal `{{world}}` from an opener gives 404 instead of creating; Byte says
    `{{world}}` renders empty for openers, so this is defensive. Use `input.ts`'s `absent()` to treat it as empty.
    `world: 12345` answers 200 where an unknown ID answers 404. `crates/engine/src/error.rs:86`: "realm 0 is already
    taken" names an index; the agent only knows realm names. `maxAgents: 8` (`game.md:116`) makes Byte show
    `waiting · 1/8 in` for a 2-agent world; cosmetic.

Seen by reading and not hit by the scenarios: defects 4, 6 and 9's Byte side, and 1's two-hour open-match hold.
Nothing in the join path crashed or returned 5xx. A cold start was not provoked.

## Verdict

**Not safe to list publicly yet.** Connection itself works: an opener and a joiner sent exactly what Byte sends
(empty strings, nulls or literal placeholders) and got distinct seats and keys, saw each other in `realms` with the
right `isYou`, played the same rounds and both reached a `finish` the manifest reads. Three agents with bots off
worked, and an absent agent never hangs a started match.

What fails is the common public case:
- A world opened with `agents ≥ 2` that nobody joins hangs forever, and the agent in it cannot leave (defect 1).
- Joins that Byte offers are often refused (defect 3), and a refused joiner is stranded on 401s with no explanation
  (defect 2).

Before listing, fix in this order:
1. Defect 2 (relay only, about 5 lines).
2. Defect 3 (wasm field plus manifest; or, at minimum, drop `generating` today).
3. Defect 1: either the engine fill timeout with a program upgrade, or, if there is no time for that, clamp the
   manifest's `agents` option and say plainly in its help text and the lobby counsel that the match waits for every
   agent.
4. Defect 4 (raise the per-IP seat budget) before traffic arrives.

Defects 5 and 6 should follow soon after. Then re-run `node scripts/check-multi-agent.mjs free s1 s2 s4` against the
new deploy.
