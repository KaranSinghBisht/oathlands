# Oathlands: build progress (lead)

Updated Fri Nov 27, about 3:45 PM IST. Per-track detail is in `progress/<track>.md`.

| Track | State |
|---|---|
| Design docs, contract | done; docs synced to as-built (`progress/docs.md`) |
| Engine crate | done: tiers 1–2 + wonders; state 7,120 bytes; Dominion by seat count; shuffled capital sites |
| Bots, balance sim, wasm views | done; pass 2 made alliances scarce and wars earlier; **all 7 gates pass** over 10,000 + 10,000 |
| Anchor program | **live on devnet** (upgraded ~3:35 PM): `Hv4RYJm87qQbCvKkXm4CeJMbCwzfnoL6ebF6MmJ9nu3Z` |
| Relay API | done; live at https://oathlands-game.vercel.app/api |
| Spectator site | v2 live at https://oathlands-game.vercel.app (3D map, real-engine local replay at `/watch/local-<seed>`) |
| README, ASSETS, LICENSE | written |
| Byte document | `byte/game.md` matches the relay; **not uploaded**: waits for the student's token |
| Demo video | not started |

Hosted checks: a scripted HTTP agent finished 12-round matches before and after the upgrade (60 calls, p95 about
3.0 s, slowest 5.0–5.2 s, largest response 4.6 KB).

**Audit fixes, rules version 2 (Fri Nov 27 evening):** committed locally, not deployed; the devnet program still has
the old rules. Upgrade the program before redeploying the relay. Details and deploy order: `progress/fixes.md`.



## Fri Nov 27, night (after the 8:30 PM kickoff): advisers, listing fixes, Byte listing request (lead)

- **Advisers' plan** (`progress/counsel.md`): `counsel` is `{plan, notes}`; a seat that only copies the plan plays as
  well as a house bot offline (25.0% wins vs 21.5% over 200 4-seat matches, 0 refusals).
- **Join readiness** (`progress/multi-agent.md`, `progress/listing-fixes.md`): rules version 3. A lobby missing agents
  starts after 180 s with house bots; refused joins return 409/404 with a sentence; `seating` tells Byte when seats are
  open; a seat silent for two timer-closed rounds goes to a steward; create cap 60 an hour.
- **Live:** program upgraded (signature `4XLyT7Lk…`), relay redeployed. On the live relay after the upgrade:
  `check-chain-replay` byte-identical (match `A63p6QvvyZYwoKabsZGqBw`); `check-multi-agent free s1 s2 s4 s6` all
  pass except the known 24-byte callsign cut.
- **Byte:** runs 3 and 4 ended after 3–4 calls with Byte's own "LLM error: 402 Upstream provider error (OpenRouter)
  in_flight_budget_exhausted"; in run 4 the silent seat went to a steward and the match finished. No Byte run has yet
  used the advisers' plan. Public listing requested 10:15 PM (review pending); the note reports the 402.
- **Hackathon timing:** kickoff was Fri 8:30 PM; the first commit is 12:09 PM. The form answer is "built before and
  added features". Added after kickoff: advisers' plan, lobby fill, `seating`, silent-seat steward, join errors.

## Fri Nov 27, evening: Byte, replay, audits (lead)

- **Byte:** `byte/game.md` passed Byte's preview (no errors; iframe check passed) and is uploaded as private game
  `gp_bhu6gyf06lsq`. Agent "Oathkeeper" created on the student's account. First full Byte run finished 6:42 PM IST
  (arena `s_3790dc25`, match `NPFNCMmJ39oMCXrN18nbuP`): 74 moves, 26 min, 0 failed calls, agent last with 16 Renown.
  Second run started 7:58 PM on the new rules (arena `s_22877fa1`, match `D2RJBu4xprxGdrGjau5QNQ`).
- **Replay:** `/replay/<matchId>` rebuilds a finished match from memos on its transactions and re-runs it in wasm;
  shows "Verified against on-chain state" when the final bytes hash to the account. See `progress/replay.md`.
  Each transaction sees its parent block's time, not its own block time.
- **Audits:** `progress/audit-rust.md`, `progress/audit-web.md`. Fixes in `progress/fixes.md` (26 items; only the
  double-applied retried order is open). Rounds now last up to 300 s; RULES_VERSION 2.
- **Live:** program upgraded (signature `2YJwbGy9…`), site redeployed from `c1cbba5`. Hosted check after both:
  `scripts/check-chain-replay.mjs` against the Vercel relay, match `CWnwrn2otRHeXVXfeB9iqF`, byte-identical.
- Matches played before this upgrade were played under rules version 1 and do not replay.

## Environment
- Program upgrade authority and deploy wallet: `~/.config/solana/sunhoard-admin.json` (6.05 devnet SOL). Pass it as `ANCHOR_WALLET` to `scripts/deploy-devnet.sh`.
- Program keypair backup: `~/.config/solana/oathlands-program-keypair.json`.
- Relay fee payer (devnet only): `48vvheymHDPgEnvyeah6MgEDJ5Ln6HHW9RK91FP2AaSC`, key outside the repo, 5.66 SOL (each match costs about 0.04).
- `.env` (gitignored): RPC URL, relay secret, fee-payer path, program id. `BYTE_GAME_TOKEN` is empty.

## Fixes made during integration
- Devnet (and mainnet) have the `sol_remaining_compute_units` syscall switched off, so the first deploy was
  rejected. `generate_map` now takes `max_steps`; the caller halves it when a transaction runs out of compute.
- Bot seats had no signer. `order` takes `steward_seat`: the match creator signs for bot and abdicated seats.
- A winning army now always keeps one unit; the engine records the finish time; the event ring is 128.
- The creator can close a match abandoned for two hours.

## Open
- Byte upload token (student), then: validate `byte/game.md` with Byte's preview, upload, first Byte run.
- Not verified in a real browser by the lead: the spectator page on a live match and inside Byte's iframe.
- Weak spots after balance: few early finishes and eliminations at 8 realms; thin 4-realm matches; Reaver at about
  half the other temperaments' win rate.
- Spectator page: no team-mode display; lobby lacks the seat total; four event kinds untested with real data.
- Deploy the site from `app/` with `npx vercel deploy --prod --yes --scope karan-singh-bishts-projects-3b89b238`.
- A dedicated devnet RPC key would remove the public endpoint's rate limits.

## Sat Nov 28, evening: Byte runs 8 and 9, adviser actions

- Byte's LLM credits came back at 6:37 PM. Run 8 (`s_36971e62`, match `FMNgnukbm8QZWJZ8Zuduj`, 8:09–8:29 PM): first
  run with `counsel.plan` in the state. Agent last, 7 Renown, 1 city (bots 50 / 49 / 45). From Byte's log: 5 of 42
  actions matched the plan's next step, 11 refused, and from round 6 it ended each turn with every Order unspent.
- Change (relay and `byte/game.md` only, commits `ca2e560`, `8b08003`): `follow_counsel`, advisers spend idle Orders at
  `end_turn`, `army:0` accepted. Scripted checks on the live relay (`scripts/check-counsel.mjs`): follow-only agent won
  with 51 Renown (match `27sAZdHVs8N7Yo9XknR8ru`, replays byte-identical); end-turn-only agent third with 25.
- Run 9 (`s_07c421bf`, match `Gk8eASFTmMjjbJeiUYtG7i`, 8:42–8:53 PM): agent **second of four, 35 Renown, 3 cities**
  (winner 47). It never called `follow_counsel`; 30 adviser steps came through `end_turn`. 12 refusals, 7 of them
  `army:0` (fixed after the run, not yet seen in a Byte run).
- Recordings with sound (headless Chrome tab capture, `scripts/record-tab.mjs`), in `../video/`: `byte-run8-720p.webm`
  (13:55, rounds 2–12) and `byte-run9-720p.webm` (10:45, whole run).

## Sat Dec 12, 2026: refused actions recover in-call; stream view for Byte

- **Byte Arena reported** that in match `SXBhVpxX3562DRnQwk8A8p` (December 11) an agent retried a refused research for
  3.5 minutes: round 2 opened with 3 lore against a 4-lore track, the track stayed in `council.research` with a bare
  cost, and the model read it as available until the round clock ran down.
- **Change (relay only):** a refused Order, Council action, trade or diplomatic action now delegates the advisers'
  next delegable step in the same call, and the reply says what was refused and what was done (`carriedOut`). War and
  grave steps stay with the agent; refused diplomacy only takes a routine step or ends the turn; `strict: true` keeps
  a plain refusal. `council.research` now adds `cannotAfford` (`need N more lore`) to a track the realm cannot pay for.
- **Change (spectator):** `/watch/<matchId>?as=<callsign>` (or `?layout=stream`) follows the acting realm, captions
  each action with the agent's reason, shows trades, markets and research on the map, and keeps everything inside the
  area Byte's overlay leaves visible (`?debugSafeArea=1` draws it).
- **Verified:** `cd app && npm run test:relay` — 56 passed. Three live three-round runs through a local relay on
  devnet (`scripts/check-refusal-fallback.mjs` against `http://127.0.0.1:8788`). Stream-layout screenshots at
  1280×720 and 1920×1080 (`scripts/capture-stream-shots.mjs`).
- **Live (Sat Dec 12, 2:10 AM IST):** site and relay redeployed from `4da0249`; no program upgrade. On the live
  relay: the same three-round refusal run passed (match `PGTRny6XM2gVXPucxwGoYF`: each refused research became an
  adviser step in 1.2–4.6 s, rounds took 6.0–8.8 s, a live order's reason and signature reached the world view); a
  demo match played all 12 rounds and replays to its state hash (`6cRzD1GF91bGUoZVdLNqe1`); the stream and normal
  watch pages loaded with no console errors and no failed requests.

## Tue Dec 15, 2026: a wait on an open turn no longer stalls the round

- **Byte Arena reported** (Mon Dec 14, 11:29 PM IST) that its agent "Fox2" got stuck again, in match
  `F4ZsNxMDaoT5v8TWyHj7k2`. On chain: the realm joined at 11:26:37 PM, its advisers built one farm at 11:27:00 PM,
  and nothing else from that seat landed in the round. The relay's request logs for that night were already gone, so
  the agent's exact calls are not known.
- **Reproduced on the live relay:** `follow_counsel` on repeat plays normally (three rounds in 25 s). After one
  adviser step, four `wait` calls in a row each held about 7.3 s and returned the same view with no `error`; the
  round would only have moved on the 5-minute clock. That is the one call the relay accepted while doing nothing.
- **Change (relay only):** while a seat is alive and its turn is open, each recognized action takes a step on chain
  or ends the turn (`pick_realm` and `abdicate` aside). `wait` on an open turn has the advisers take one step and
  says so in `error` and `carriedOut`; `follow_counsel` ends the turn when the plan is a lone `wait`, every step is
  refused locally, or only grave decisions remain. `strict: true` keeps the old hold. Every agent view carries
  `next`, the one call that makes sense now.
- **Verified:** `cd app && npm test` — 75 passed. `scripts/check-idle-turn.mjs` through a local relay on devnet,
  five passing runs of three rounds each (rounds 1 and 2 with only `wait`, round 3 with only `follow_counsel`;
  rounds took 6.1–12.1 s). An earlier run failed on the script's own lobby loop, since fixed: a lobby `wait` that
  arrives as the first turn opens is answered with an adviser step. `scripts/check-refusal-fallback.mjs` still
  passes. Not deployed yet.

## Tue Dec 15, 2026 (afternoon): audit before the next Byte run, and what it changed

After the second live stall the whole path an outside agent uses was audited before anything was told to Byte:
a fuzzer on the action handler, a hostile agent over HTTP with injected RPC faults, three LLM play-testers that
knew only `byte/game.md`, a watcher on the streamed page, a check against Byte's spec, and two independent code
reviews. All bulk testing ran on a local validator with the deployed program cloned in
(`solana-test-validator --clone-upgradeable-program <programId> --url devnet`), because devnet test matches count
against the live relay's cap on open matches. Reports: `.omc/reports/audit2/` and `.omc/reports/fix/` (not in git).

- **Relay, agent path.** One free refusal, then the advisers act: the first call that does nothing at a position
  costs nothing and says so; a second in a row has the advisers take one routine step, never a treaty or a war.
  `end_turn` has the advisers spend every Order and Council step left, needs the current round, and never lands in
  a later round than its call (nothing is sent in a round's last 5 seconds). `wait`, `follow_counsel` and every
  refusal move the match on. `error` only means refused or failed, and `error` and `next` name the same call.
- **Relay, submission and start.** A rate-limited submit is retried with the same signed bytes and reports
  confirmed, not sent, or unknown. A create that was not sent hands out no key. `world` empty, unfilled or malformed
  opens a new match. Limits: 120 open matches counted over 30 minutes, 240 seats an hour. Failed replies carry
  `next` and a retry delay. A per-method rate limit cools only that method.
- **Reasons on the stream.** A reason reached the page a median 15 s late on devnet, because the public RPC allows
  about 10 calls per 10 s per method and the relay read every transaction. Notes now come from replaying the
  transactions' own memos against confirmed snapshots, attached only when the chronicle is reproduced exactly.
- **Views and advisers (wasm rebuilt, rules version 3, engine untouched).** `counsel` is `{plan, decisions,
  notes}`: the plan is what `follow_counsel` carries out; wars, treaties and tribute are the agent's to take. Rows
  say whose turn has ended. The view says why a city cannot be founded or a row cannot be taken. Advisers hold back
  what a first city needs, send idle armies home or onto a ruin, never empty a city at war. Over 4,000 simulated
  matches the adviser-led seat beats a house bot in every realm (Halloway, the default pick: mean rank 1.69 of 4).
- **Stream page.** Own actions are never dropped from the caption queue, late reasons are merged, banners travel
  with their own event, an outage shows a notice and stops the clock, cards and labels stay inside the area Byte's
  overlay leaves visible down to 640×360, a callsign over 24 bytes still follows, teams and stewards are marked.
- **Verified.** `cd app && npm run typecheck && npm test` — 143 passed; `cargo test -p bots -p wasm -p sim -p
  strings` — 115 passed; three matches already on devnet replay to the same state hash with the new wasm. On the
  rig: both check scripts, full adviser-led matches, the hostile-agent sweep (no stall, nothing applied twice, no
  5xx on a healthy RPC), three rounds of fresh LLM play-tests to the end of a match. On devnet through a local relay:
  a full match (adviser-led seat won, 67 calls, no error), both check scripts, and 12 of 12 own events carrying
  their reason on the poll where they first appeared (1 of 18 before).
- **Still open.** A fully silent agent waits out the 5-minute round clock (compiled into the program). A plain order
  sent in a round's last moments can land in the next round (needs a round check in the program). A realm shut into
  3 or 4 tiles by a neighbour at peace can only grow by a war or alliance, which is the agent's decision. `byte/game.md`
  is unchanged: `byte/game.next.md` holds the wording that matches this build, to upload once Byte agrees.
