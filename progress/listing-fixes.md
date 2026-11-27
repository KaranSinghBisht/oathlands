# Listing fixes (rules version 3)

Sat Nov 28, 2026 (early). The six tested defects from `progress/multi-agent.md`, fixed for listing. Committed
locally on `main`; nothing was deployed, upgraded, pushed or published. **The devnet program still runs rules
version 2** until the lead upgrades it, so the byte-equality checks were not run.

`MatchState` stays 7,120 bytes. The account layout and instruction set are unchanged; the regenerated
`app/idl/realms.json` differs only in one new error code (`CallsignTaken`). `RULES_VERSION` is now **3**, because a
lobby that fills with house bots replays differently.

## Deploy order (for the lead)

1. Upgrade the program first, then redeploy the relay and site. The new relay writes rules version 3 into every
   create memo; against the old program a version-3 create memo would label a match whose replay cannot be rebuilt.
2. Then re-run the devnet checks below (they need the new rules on chain).

## Fixes

| # | Fix | Files | Test |
|---|---|---|---|
| 1 | A lobby with fewer than `agents` still starts: once at least one agent has joined and 180 s (`FILL_WAIT`) have passed since the last join, `can_start` is true and `start` fills every empty seat with a house bot (whatever the `bots` option). The existing full-lobby rule (picks, or the relay's 90 s wait) is unchanged. `RULES_VERSION` 2 → 3. The lobby view's `startsInSeconds` now counts down honestly, `counsel.notes` names the agents still awaited and says house bots take the empty seats, and `counsel.plan` stays `pick_realm` then `wait` | `crates/engine/src/data.rs`, `lobby.rs`, `lib.rs`, `crates/wasm/src/sim.rs`, `agent/mod.rs`, `agent/counsel.rs`, `docs/RULES.md`, `docs/AGENT.md`, `CONTRACT.md`, `README.md`, `byte/game.md` | engine `a_lobby_with_one_agent_starts_after_the_fill_wait_with_a_house_bot`; wasm `a_lobby_that_is_not_full_counts_down_the_fill_wait`; SVM `a_two_agent_lobby_with_one_agent_starts_after_the_fill_wait` |
| 2 | A refused join is an HTTP error, not 200 without a key. `POST /api/seats` pre-checks an existing match (phase, free seats, callsign) and returns 409 (404 for an unknown match) with `{error}` that ends "Open a new match by leaving world empty.", before a transaction goes out; the same-instant race for the last seat falls back to 409 on the transaction refusal | `app/api/seats.ts`, `crates/wasm/src/sim.rs`, `lib.rs` | relay `fix 2` in `app/api/_lib/listing.test.ts`; wasm `join_error` exercised through it |
| 3 | A top-level `seating: "open" | "closed"` in the agent view: `open` only while the match is in the lobby with a free agent seat. `byte/game.md`'s `multi.lobby.waiting` now points at `{"path":"seating","equals":["open"]}` | `crates/wasm/src/agent/mod.rs`, `crates/wasm/tests/views.rs`, `byte/game.md`, `CONTRACT.md`, `docs/AGENT.md` | wasm `the_agent_view_reports_seating_open_only_in_the_lobby_with_a_free_seat`; relay `fix 3` |
| 4 | The per-IP create cap is 60 an hour for `/api/seats` and 6 for `/api/demo` (Byte's servers share one IP). The balance floor and the open-match cap are unchanged | `app/api/_lib/limits.ts`, `app/api/_lib/fixes.test.ts`, `README.md` | relay `fix 4` in `listing.test.ts` (and the re-aimed `C5`) |
| 5 | An agent seat that lets the round timer close two rounds in a row with no accepted action is handed to a steward (the same state change as abdication, with a distinct `silenced` chronicle sentence). It fits in the Seat struct's spare bytes (`missed`, `acted`), so `MatchState` stays 7,120 bytes; the old key is refused as for abdication | `crates/engine/src/state.rs`, `orders/mod.rs`, `round.rs`, `event.rs`, `crates/wasm/src/events.rs`, `docs/RULES.md`, `byte/game.md` | engine `a_silent_seat_is_taken_over_after_two_timed_out_rounds`; SVM `a_silent_seat_is_taken_over_after_two_timed_out_rounds_and_its_key_refused` |
| 6 | A join whose callsign equals one already seated is refused (409, `CallsignTaken`); a taken realm is named in the pick error ("Aurevane is already taken", not "realm 0…"); the lobby `wait` reason no longer says "starts after 90 seconds" while seats are open; callsigns are documented as cut to 24 bytes on a character boundary | `crates/engine/src/lobby.rs`, `error.rs`, `programs/realms/src/errors.rs`, `crates/wasm/src/agent/counsel.rs`, `sim.rs`, `app/api/_lib/agent.ts`, `README.md` | engine `a_join_with_a_callsign_already_seated_is_refused`; wasm `a_pick_of_a_taken_realm_names_the_realm`; relay `fix 6` |

### Not done, and why

- **Not deployed, not upgraded, not pushed.** The hosted relay and the devnet program still run rules version 2;
  the new `joinError`/`pickRealmError`/`seating` behaviour only appears after the relay and program are redeployed.
- **The devnet byte-equality checks were not run** (`scripts/check-chain-replay.mjs`): the on-chain program has the
  old rules, so a match it plays would not reproduce under version 3. Run them after the upgrade.
- **Fix 6 of `multi-agent.md` (a retried `start` taking a second seat via `{{runId}}`)** was **not** done, per the
  brief ("Not to do: do not add `{{runId}}` or change how api keys are derived").
- **Callsigns are still cut to 24 bytes** (fix 8 of `multi-agent.md`): widening needs a state-layout change, out of
  scope; documented in the README instead.

## Results

| Check | Result |
|---|---|
| `cargo test --workspace --exclude realms` (and `--release`) | passed, 0 failed (engine, wasm, bots, strings) |
| `cargo clippy --workspace --exclude realms --all-targets --release -- -D warnings` | clean |
| `programs/realms/tests-svm/run.sh` | 10 passed (2 compute, 8 match flow; the two new cases included) |
| `cargo run -q --release -p sim -- --balance --matches 10000 --seed 4242` | all 7 gates pass, 0 rejected orders, 0 panics, 0 unfinished |
| `cargo run --release -p wasm --example counsel_check -- 200 100 200` | 0 refusals in every run |
| `npm --prefix app test` | 26 passed (4 new in `listing.test.ts`) |
| `npm --prefix app run build` | passed (typecheck + Vite) |
| `scripts/build-wasm.sh` | rebuilt; `oathlands_bg.wasm` 758,170 bytes |

## Post-upgrade commands (run the lead, after the program upgrade)

```sh
# Live relay (deployed site), the scenarios re-aimed at the new behaviour:
node scripts/check-multi-agent.mjs free s1 s2 s4 s6

# Byte-equality against the chain, through a local relay on devnet:
npm --prefix app run dev:api &          # then, in another shell:
node --disable-warning=ExperimentalWarning scripts/check-chain-replay.mjs --seats 4
node --disable-warning=ExperimentalWarning scripts/check-chain-replay.mjs --seats 8
```
