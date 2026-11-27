# Audit fixes (rules version 2)

Fri Nov 27, 2026, evening. The fixes from `progress/audit-rust.md` and `progress/audit-web.md`, the pacing change from
the first Byte runs, and a rules version for replays. Committed locally from `6f3647a`; nothing was deployed,
upgraded, pushed or published. **The devnet program still runs the old rules** until the lead upgrades it.

`MatchState` is still 7,120 bytes. The instruction set and account layout are unchanged; the regenerated
`app/idl/realms.json` differs only in two error messages (`InvalidCallsign`, `CreatorRequired`). The new engine
refusals map onto existing program error codes (`OfferPending` → `InvalidTreaty`, `GuestInCity` → `Occupied`,
`RoundOver` → `TurnEnded`), and the program logs the engine sentence before the code as before.

## Deploy order (for the lead)

1. Upgrade the program first, then redeploy the relay and site. The new relay writes rules version 2 into every
   create memo and sends non-ASCII callsigns (fix 21). Against the old program, a non-ASCII callsign makes the join
   fail, and a match the new relay creates would be labelled version 2 while the old program plays version 1 rules,
   so its replay would not verify.
2. A match already running when the program is upgraded switches rules mid-match. Its log says version 1 (old
   relay) or 2 (new relay); either way its replay will not reproduce it. Finished version 1 matches are shown as
   "played under earlier rules", which is the intended behaviour.
3. The devnet byte-equality checks (`scripts/check-chain-replay.mjs`) were **not** run: the program has the old rules.
   Run them after the upgrade.

## Fixes

| # | Fix | Files | Test |
|---|---|---|---|
| 1 | The direct order path takes only an agent seat that has not abdicated (`engine::signer_seat`, used by the program's `seat_for`, the replay and the relay). The creator's steward path is unchanged. The relay tells an abdicated key "You have abdicated: a steward plays this realm now…" without sending | `crates/engine/src/orders/mod.rs`, `programs/realms/src/state.rs`, `crates/wasm/src/replay.rs`, `crates/wasm/src/lib.rs`, `app/api/_lib/agent.ts` | engine `an_abdicated_seat_no_longer_answers_to_its_former_key`; wasm `an_abdicated_seat_is_replayed_only_through_the_steward`, `an_abdicated_key_signs_for_no_seat`; SVM `steward_seat_serves_only_…`; relay `an abdicated agent's key is told plainly…` |
| 2 | An army may not end a move on another realm's city unless it attacks it (`GuestInCity`). `moves` in the agent view and the bots go through `check`, so they agree (sims: 0 rejected orders) | `crates/engine/src/orders/movement.rs`, `error.rs` | engine `an_allied_army_cannot_stop_in_a_city_so_the_city_stays_assailable` |
| 3 | Aurevane's +10% applies to the first tribute it receives each round (and only if the bonus is at least 1), never from a sworn ally or a teammate. Uses a spare padding byte (`RealmState.tribute_bonus_used`), reset with the other budgets | `crates/engine/src/diplomacy.rs`, `state.rs`, `round.rs`, `docs/REALMS.md`, `docs/RULES.md`, `crates/strings/src/realms.rs` | engine `aurevane_gains_its_bonus_once_a_round_and_never_from_an_ally`, `aurevane_gains_no_bonus_from_a_teammate` |
| 4 | A sender may not make another offer to the same realm while its offer stands (`OfferPending`: "…wait for an answer or for it to lapse"); the other side may still make its own | `crates/engine/src/diplomacy.rs`, `error.rs`, `docs/RULES.md` | engine `a_standing_offer_cannot_be_rewritten_before_it_is_answered`; sim 0 rejected orders, so no bot relied on overwriting |
| 5 | Realm targets resolve an exact realm name first (a name never falls through to a callsign), then a seat number, then a callsign held by exactly one seat; a shared callsign is an error | `crates/wasm/src/actions.rs` | wasm `realm_names_and_seat_numbers_win_over_lookalike_callsigns` |
| 6 | Third-party `moved`/`explored` chronicle lines need the moving army to be visible (not concealed); if it has moved on, a march into terrain that could have hidden it is left out. The move-list inferences are listed under "Known limits" in the README's honest limits | `crates/wasm/src/agent/intel.rs`, `README.md` | wasm `a_march_hidden_in_the_forest_leaves_no_line_in_the_chronicle` |
| 7 | Done (small): just before a ruin is taken, every realm that knows of it (explored or through Cartography) gets its seen bit, so it stays on that realm's map until the realm sees it gone. Runs only when a ruin is taken | `crates/engine/src/sight/memory.rs`, `sight.rs`, `ruins.rs` | engine `a_ruin_known_through_cartography_stays_on_the_map_when_taken_out_of_sight` |
| 8 | `start` sets `round_started_at` and every generation step refreshes it; the generating close delay counts from it | `crates/engine/src/lobby.rs`, `map/gen.rs`, `programs/realms/src/instructions/close.rs` | engine `starting_and_generating_the_map_refresh_the_progress_clock`; SVM `a_generating_match_closes_two_hours_after_its_last_progress` |
| 9 | Survivor floor and the city-cap assault rule documented next to the battle table | `docs/RULES.md` §8 | engine `a_winner_keeps_at_least_one_unit` (1 Spear vs 1 Rider: 4,500 vs 4,000 millipower, 0 losses) |
| 10 | The SBF match flow plays one house bot per round through `steward_seat`; new cases for a live agent seat (refused), a non-creator (refused), an abdicated seat (stewarded; old key refused). `CreatorRequired` reads "Only the match creator may sign this instruction" | `programs/realms/tests-svm/tests/*`, `programs/realms/src/errors.rs` | SVM `full_match_and_native_replay`, `steward_seat_serves_only_…` |
| 11 | Round timeout 300 s; a late order gets "this round's 300 seconds are up; end_turn or wait for the next round" (`RoundOver`) instead of "has ended its turn" | `crates/engine/src/data.rs`, `error.rs`, `orders/mod.rs`, docs, `byte/game.md`, `app/src/replay/driver.ts` | engine `a_timed_out_round_says_so` |
| 12 | `end_turn` takes an optional `round`; a past round is refused with "Round N has already begun and you have fresh orders; read the state." and nothing is sent. `byte/game.md` sends `{"round": "{{round}}"}` (required string param) | `app/api/_lib/input.ts`, `agent.ts`, `byte/game.md` | relay `12: an end_turn meant for an earlier round is refused without a transaction` (counts RPC calls: 0) |
| 13 | Prose: 5-minute rounds that end early, act rather than re-read, `end_turn` as soon as orders are spent, `wait` only after ending the turn or in the lobby. Lobby `length` default `skirmish` (the relay's own default stays `standard`, so the landing demo is unchanged). Prose is 2,361 characters | `byte/game.md` | manifest parses (17 actions) |
| 14 | `lobbyOptions` clamps: team sizes go to the nearest seat count that splits into two or more teams (ties up), agents ≤ seats, bots off with fewer agents shrinks the seats (or turns bots on for one agent), a small map over 6 seats becomes standard. Only malformed values are refused. The lobby view's new `lobby` field shows what was used | `app/api/_lib/input.ts`, `crates/wasm/src/agent/mod.rs` | relay `C1: any lobby the form allows…` (10 combinations, each accepted by the engine) |
| 15 | After the finish, the winner (or the winning team) ranks first in the agent and world views | `crates/wasm/src/text.rs`, `agent/mod.rs` | wasm `the_winner_ranks_first_whatever_its_renown` |
| 16 | `actionParams` skips null and unfilled `{{placeholders}}`, turns numbers and booleans into text; `trimWhy`, `expectedMove`, lobby options and callsigns treat placeholders as absent too. Any non-empty body is read as JSON whatever its Content-Type; a literal `null` body is empty; a list, a bare value or bad JSON gets a 400 with a plain sentence | `app/api/_lib/input.ts`, `http.ts` | relay `C3/P1 …`, `C4 …` |
| 17 | Before a create (seats and demo): fee-payer floor (`RELAY_MIN_BALANCE_SOL`, default 1 SOL, 503), 10 creates an hour per IP for seats and 3 for demos (429), and a cap on open matches (`RELAY_MAX_OPEN_MATCHES`, default 24, 503) counted from the program-account listing (not finished, active in the last 2 h) plus this instance's creates since the listing was read. README says what it does not stop | `app/api/_lib/limits.ts`, `matches.ts`, `seats.ts`, `demo.ts`, `README.md` | relay `C5: matches are created only above the balance floor…` (stubbed RPC) |
| 18 | The relay starts a lobby only when every agent has picked, or 90 s after the last join (`lobbyReady` in wasm; the program's 20 s rule is unchanged, so no upgrade is needed for this). The lobby view shows `lobby.startsInSeconds` | `crates/wasm/src/sim.rs`, `lib.rs`, `agent/mod.rs`, `app/api/_lib/crank.ts`, `app/src/strings.ts`, `CONTRACT.md` | wasm `the_lobby_shows_its_options_and_waits_for_picks_or_ninety_seconds`; relay `C6 …` (crank sends nothing) |
| 19 | Handler deadline 9 s (was 10.5), `wait` 7 s (was 8.95); `byte/game.md` and docs say 7 seconds | `app/api/_lib/http.ts`, `agent.ts` | covered by the build; no cold-start measurement (not deployed) |
| 20 | `moveNumber` is already in the state, and the `StaleMove` sentence is clear ("That move number is stale. Read the latest state before trying again."). **Not solved for Byte:** the manifest sends no `moveNumber` (the brief says not to add a required param), so a retried order still uses the latest counter and can apply twice. Closing that needs either a `moveNumber` param in every order body or relay-side memory of recent orders | — | — |
| 21 | Header: the source chip, mode and caption hide under 700 px wide or 400 px high, and the round title stops being absolutely centred. Victory card: realm name `clamp()`, a compact layout under 420 px, and it steps aside after 12 s. Callsigns keep every non-control character and are cut at 24 bytes on a character boundary; the program and engine now accept any UTF-8 without control characters (shared `engine::valid_callsign`). Also P6: the 3D scene calls `forceContextLoss` on dispose | `app/src/styles/watch.css`, `app/src/watch/WatchPage.tsx`, `app/api/_lib/input.ts`, `crates/engine/src/lobby.rs`, `programs/realms/src/instructions/lobby.rs`, `app/src/map3d/scene.ts` | headless Chromium screenshots at 540×360 and 390×700 of the lobby, round-9 and finished fixtures (local `vite preview`, stopped afterwards; `/tmp/oath-shots`); engine `callsigns_are_utf8_without_control_characters`; relay `callsigns keep every printable character…` |
| 22 | README: the creator key's powers stated instead of "No key can change a match"; rent is returned only by `close_match`, which nothing in the repo calls yet | `README.md`, `docs/ONCHAIN.md` | — |
| 23 | Every refused agent action writes one JSON line to stdout through `app/api/_lib/log.ts` (`event: "action-refused"`, match ID, seat, action, round, sentence; no keys) | `app/api/_lib/log.ts`, `agent.ts` | relay `23: every refused action leaves one log line without keys`, and the line asserted in test 12 |
| 24 | `you.councilLeft` and `you.turnEnded` added beside `ordersLeft`, `diplomacyLeft` and `roundEndsInSeconds`. When the Council action is spent, `council.research` is empty, `nextAge` null and `council.note` says so (the list stays a list so `scripts/*.mjs` keep working) | `crates/wasm/src/agent/you.rs`, `intel.rs`, `CONTRACT.md` §5, `docs/AGENT.md` | wasm `the_budget_left_this_round_is_spelled_out`, `agent_view_field_names_are_frozen` |
| 25 | Prose: "When unsure, carry out `counsel` in the order given." and "If `error` is set, your last action was refused: do not repeat it this round." | `byte/game.md` | — |
| 26 | `engine::RULES_VERSION = 2`. The create memo gains tag `8` (the tag-0 fields plus the version byte); tag `0` still decodes, as version 1. The relay's create steps record `rulesVersion`; wasm exports `rulesVersion`, `memoRulesVersion` and `outdatedRules`; the replay refuses a log of another version with "This match was played under earlier rules (version 1; these rules are version 2), so it cannot be replayed."; `GET /api/replay/<id>` returns `rulesVersion`, `engineRulesVersion` and `notice` (and caches such a log for an hour without replaying it); `/replay` shows a "Played under earlier rules" card | `crates/engine/src/lib.rs`, `crates/wasm/src/memo.rs`, `replay.rs`, `lib.rs`, `app/api/_lib/memo.ts`, `replay.ts`, `app/src/replay/*`, `app/src/strings.ts`, `CONTRACT.md` §7 and §10, `README.md` | wasm `create_steps_carry_the_rules_version_and_old_logs_still_parse`, `a_log_from_earlier_rules_is_refused_plainly`; relay `26: create memos carry the rules version…` |

### Before and after

Each new engine and wasm test was run against the old sources (a throwaway worktree at `6f3647a`, with only name
shims that keep the old behaviour: `signer_seat` accepting any non-empty seat, the three new error variants unused,
the old ASCII callsign rule). Engine: 9 of 10 failed; the survivor-floor test passes on both, since it documents
existing behaviour. Wasm: 4 of 4 failed (`realm_names…`, `a_march_hidden…`, `the_winner_ranks_first…`,
`the_budget_left…`). SVM against the old program: `steward_seat_serves_only_…` (the abdicated key's order went
through) and `a_generating_match_closes_…` (closed at once) failed; the creator-signed bot turn in
`full_match_and_native_replay` passes on both, because that path already worked and only lacked coverage.

## Results

| Check | Result |
|---|---|
| `cargo test --workspace --exclude realms --release` | 79 passed, 0 failed (engine 39, wasm 33, bots 5, strings 2) |
| `cargo clippy --workspace --exclude realms --all-targets --release -- -D warnings` | clean |
| `programs/realms/tests-svm/run.sh` | 8 passed (2 compute, 6 match flow) |
| `sim --balance --matches 10000 --seed 4242` | all 7 gates pass, unchanged to the decimal: decided early 15.9% (3.3% / 28.4%), first battle median 8 (7 / 9), lead changes 5, eliminations before round 6 0.40%, every realm and seat in band; 0 rejected orders, 0 panics, 0 unfinished |
| same rules, old vs new, 2,000 eight-seat matches | a few results differ (for example Morrowveil 182 → 178 wins), so the rules do change bot play, by too little to move a gate |
| `sim --matches 500 --seats 4 --mode banners --team-size 2` and `--seats 6 --map large` | 0 rejected orders, 0 panics, 0 unfinished in both |
| `scripts/build-wasm.sh`, `scripts/wasm-smoke.mjs` | built (709,947-byte wasm); smoke: 402 orders applied, 0 rejected |
| `npm --prefix app test` (relay) | 22 passed (10 new) |
| `npm --prefix app run build` | passed |
| `app/scripts/check-replay.ts` | 5 matches finished, 0 refused orders |
| `node app/scripts/check-world.mjs fixtures/*.json` | 11 of 11 ok |
| Devnet byte-equality (`scripts/check-chain-replay.mjs`) | **not run**: the devnet program has the old rules |

SVM compute maxima (LiteSVM, eight-seat Large maps), before → after: `generate_map` 955,641 → 955,801,
`advance_round` 443,497 → 443,659, `end_turn` with the tick 444,368 → 444,604, found city 301,143 → 301,210,
battle with capture 295,608 → 295,618. Everything stays under 1,000,000 CU.

## Not done, and why

- **Fix 20** (retried orders without `moveNumber`): see the table. Needs a manifest param on every order or relay
  memory.
- **Audit C8's manifest `moveNumber`**: not added, per the brief.
- **P2, call budget**: only the Skirmish default; asking Byte to raise the 400-call cap is still the open question.
- **P4, a second agent's join refused after the lobby fills**: only the `agents` help text says no more can join; the
  window is short now that the lobby waits only for picks.
- **P5, move-list fog inference**: documented, not changed (the brief said to leave it).
- **P7, a hostile lobby squatter**: accepted by the design.
- **`VITE_REPO_URL`** is a deployment setting for when the repo is public (lead).
- **The watch page at 390 px wide** still gives most of the width to the standings rail, so the map is small. The
  header overlap and the victory card, which the audit named, are fixed; the rail layout is older and was left alone.
- **No close script.** README and ONCHAIN.md now say that nothing calls `close_match`; writing that script was out of
  scope.
- **Cold-start timing** of the 9 s deadline was not measured (nothing deployed).
