# Counsel: the advisers' plan

Fri Nov 27, 2026, late evening. Committed locally on `main` after `5c7d375`; nothing was deployed, upgraded, pushed
or published. No change to `crates/engine` or `programs/realms`; `RULES_VERSION` is still 2, so the devnet program
needs no upgrade and replays still verify.

## Why

In two Byte runs the Byte agent finished last by a wide margin: one city all game, units it could not pay for,
15 lore never spent, no second city. `counsel` was three sentences of commentary, and one of them told a realm
ranked 4th of 4 in round 1 that it led (a tie broken by seat order).

## What was built

`counsel` is now `{ "plan": [...], "notes": [...] }` (CONTRACT §5, docs/AGENT.md §4).

- **`plan`**: what the advisers would do with the Orders, Council action and diplomatic actions left this round, in
  order, each `{action, params, because}` with params as strings exactly as the manifest and `parseAction` take
  them, ending with `end_turn {round}`. `"grave": true` marks `declare_war` (every war, and the only order that can
  break an oath). Lobby: `pick_realm` with the most forgiving free realm (Halloway, Dunmarrow, Vesperine, Saltreach,
  Thistlemere, Morrowveil, Ashkar, Aurevane; reasons in `strings::NEWCOMER_REALMS`), then `wait`. Generating or
  turn ended: `wait`. Out of the match or finished: empty.
- **`notes`**: the old sentences, now written from the same fogged knowledge. A realm is told it leads only when
  strictly ahead; when level it reads "You are level with X on Renown at N."

| File | Role |
|---|---|
| `crates/bots/src/knowledge.rs` | `fogged(state, seat)`: the state with foreign armies out of sight or hidden in forest removed, unexplored tiles masked to bare plains (mountains and water stay), unknown features removed, and the stock of realms the seat may not inspect zeroed |
| `crates/bots/src/advice.rs` | `advise(state, seat, now)`: plans on the fogged copy with the Warden temperament; checks each entry in order on the real state; an entry the engine refuses, or an attack or pillage on a tile the seat does not see at read time, is banned and the turn planned again (up to 8 times, then unfit entries are dropped) |
| `crates/bots/src/reasons.rs`, `reasons_diplomacy.rs` | One sentence per entry from the planner's own goals at that step (settle, war, ruin, defend, gather, join, explore; garrison or field recruits; build yields; tech and age effects; treaty, war, tribute reasons). Names a tile only if known at read time and a realm only if met; cut to 89 bytes |
| `crates/bots/src/lib.rs` | `Planner.banned` and `plan_without`; house bots pass an empty list |
| `crates/wasm/src/agent/counsel.rs` | Order to manifest action and string params; every entry is read back through `parse_action` and applied on a copy before it is listed |
| `crates/wasm/src/agent/budget.rs` | A view over 15,000 bytes has its lists shortened until it fits: `moves` to 8 per army, `canBuild` to 4, `chronicle` to 5, `opportunities` to 6, then `moves` to 5 and `canBuild` to 2. The plan, sightings, offers and realms are never cut |
| `crates/wasm/examples/counsel_check.rs` | The offline check below |
| `scripts/play-devnet.mjs --counsel` | A relay agent that only makes `counsel.plan[0]` each step, with its reason as `why` |
| `scripts/wasm-smoke.mjs` | Seat 0 now plays from `counsel.plan[0]` through the Node build |
| `byte/game.md` | The counsel sentence replaced as briefed; the `error` line kept. Prose 2,494 characters (two other sentences shortened to fit) |

**Temperament.** One per realm was briefed; measured, the Warden's plan was best or within noise of the best for every
realm, so all eight use it (`profile::ADVISER_TEMPERS`). 800 four-seat and 400 eight-seat matches, seat 0 advised:

| Adviser temperament | 4 seats: wins, mean rank | 8 seats: wins, mean rank |
|---|---|---|
| Warden | 27.4%, 2.40 | 13.0%, 4.39 |
| Chancellor | 23.1%, 2.47 | 11.8%, 4.44 |
| Reaver | 19.1%, 2.71 | 5.5%, 5.75 |

## The offline check

`cargo run --release -p wasm --example counsel_check -- 200 100 200`. Seat 0 is driven only by building its agent view
(`agent_view_json`, a 22-character match ID), taking `counsel.plan[0]`, passing it through `actions::parse_action`
and applying the order, one call per fresh view; `wait` or `end_turn` ends its turn. House bots play the other seats.
Seat 0's realm is `index % 8`, so every realm is tried equally. The same seeds are then played with a house bot (its
random temperament) in seat 0. Each view's plan is also checked against `you.ordersLeft`, `councilLeft` and
`diplomacyLeft`. 8-seat matches with the `auto` map get the Large map (19 × 15).

| Matches | Seat 0 | Wins | Mean rank | Mean Renown | Mean cities | Refused | Plans over budget | Turns that looped | Calls |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 200 × 4 seats, Skirmish | advised | **25.0%** | **2.44** | 37.7 | 2.92 | 0 | 0 | 0 | 12,291 |
| | house bot | 21.5% | 2.54 | 36.8 | 2.80 | — | — | — | — |
| 100 × 8 seats, Standard | advised | **13.0%** | **4.29** | 57.1 | 3.07 | 0 | 0 | 0 | 10,415 |
| | house bot | 13.0% | 4.39 | 55.7 | 2.94 | — | — | — | — |
| 200 × 8 seats, Standard, Large | advised | 15.5% | 4.18 | 58.5 | 3.00 | 0 | 0 | 0 | 20,771 |
| | house bot | 12.0% | 4.60 | 54.2 | 2.85 | — | — | — | — |
| 800 × 4 seats, Skirmish | advised | 27.4% | 2.40 | 38.5 | 2.96 | 0 | 0 | 0 | 49,004 |
| | house bot | 22.2% | 2.52 | 37.2 | 2.85 | — | — | — | — |
| 400 × 8 seats, Standard | advised | 13.0% | 4.39 | 56.5 | 2.96 | 0 | 0 | 0 | 40,801 |
| | house bot | 9.2% | 4.70 | 53.7 | 2.87 | — | — | — | — |

The advised seat is a little ahead of the random-temperament house bot because it always plays the Warden. By realm
(800 + 400), advised against house bot, wins: Aurevane 39/26% and 20/12%, Morrowveil 30/19% and 10/10%, Saltreach
10/13% and 6/2%, Ashkar 21/17% and 10/14%; every realm is within noise of, or ahead of, the house bot. The longest plan
was 11 entries. No plan said `wait` while the turn was open.

## Fog

- `tests/counsel.rs::every_plan_is_legal_in_order_within_budget_and_blind_to_the_fog`: 8 seeds × (4 seats, and 8 seats
  on a Large map) × every seat. Every entry parses through `parse_action` and is applied in order; an attack or
  pillage targets only a tile in sight with no concealed army; every tile in `params.tile` and every tile ID in
  `because` is explored (or its feature is known, as `opportunities` already shows); every realm named is met;
  `grave` is on `declare_war` and only there; the plan fits the budget left and ends with `end_turn` for this round.
- `a_hidden_army_the_house_bot_would_strike_never_appears_in_the_plan`: plants a Thistlemere army hidden in forest two
  tiles from one of seat 0's armies (made rider-only so it can reach), at war, where the unfogged house planner
  attacks it. The counsel must not mention the tile. Mutation check: with the fogged copy and the "seen" screen both
  disabled, the test fails ("plan aims at the hidden army at L6"); restored, it passes.
- The old view-wide fog test now leaves `counsel` to these tests (a plan `move` may explore an unknown tile without
  being labelled "explore").
- **Not hidden** (documented in docs/AGENT.md §4): ownership and cities of tiles the seat explored earlier are as they
  are now (the engine keeps no last-seen owner); Renown, techs, land and ages are public standings; a ban caused by a
  hidden army changes the plan, just as a missing entry in `moves` does. Rivals' techs stay in the copy so attack
  previews match the view's `preview` exactly.

## Sizes and speed

| Measure | Bytes |
|---|---:|
| Largest view before the budget (8 seats, round 18, from the check) | 16,155 |
| Largest view with the budget: 8 seats Large, 200 matches, every step of seat 0 | 14,976 |
| `late_eight_seat_large_views_stay_under_sixteen_kilobytes` (round 16, 6 seeds, all seats) | 13,826 |
| Largest view, 4 seats Skirmish | 11,655 |
| Largest response in the devnet run | 8,362 |
| `counsel` alone in the largest 8-seat view | about 1,200–1,450 |

`agentView` with the plan in the Node wasm build: p50 0.4 ms, max 3.5 ms over 113 views (`node scripts/wasm-smoke.mjs`).
The wasm binary is 752,814 bytes (was 709,947).

## Devnet run

Local relay (`npm --prefix app run dev:api`, stopped afterwards), `node scripts/play-devnet.mjs --counsel`:
match `KVottr2Y3NphHGqf7Gqzv6`, 4 seats Skirmish, the agent took Halloway from the lobby plan and made only
`counsel.plan[0]` each step. **12 rounds, 59 HTTP calls, 0 refusals**: pick_realm 1, build 11, move 8, end_turn 12,
research 8, recruit 5, upgrade_city 4, advance_age 2, found_city 2, trade 2, answer_treaty 1, plus 1 wait and 1 state
read. It **won** with 48 Renown (Morrowveil 41, Aurevane 39, Dunmarrow 25). p50 1,244 ms, p95 5,434 ms, max 7,241 ms,
4 RPC 429s, 117 s wall time.

The script reported 0.186 SOL spent, but that is the fee payer's balance, and 115 of its 213 transactions in the
window belonged to other matches running on the same key at the same time. This match: 98 transactions and
0.03686 SOL of rent; `check-chain-replay` puts it at 0.0372 SOL, in line with earlier runs.

`node scripts/check-chain-replay.mjs --match KVottr2Y3NphHGqf7Gqzv6` (local relay again, stopped afterwards):
**byte-identical**, 98 entries, 249 steps, 241 events and 41 reasons compared, 1 failed transaction skipped (not one
of the agent's: none was refused).

## Other checks

| Check | Result |
|---|---|
| `cargo test --workspace --exclude realms --release` | 85 passed, 0 failed (6 new in `tests/counsel.rs`; the frozen-field test now pins `counsel.plan`/`notes`) |
| `cargo clippy --workspace --exclude realms --all-targets --release -- -D warnings` | clean |
| House bots unchanged | `sim --matches 2000 --seed 4242` on `5c7d375` and on this work: identical reports |
| `scripts/build-wasm.sh` and `node scripts/wasm-smoke.mjs` | built; bots 293 orders and counsel 113, 0 rejected |
| `npm --prefix app test` | 22 passed |
| `npm --prefix app run build` | passed |
| `byte/game.md` manifest | parses, 17 actions, unchanged |

## Not done

- **Not deployed.** Byte sees `counsel.plan` only after the relay is redeployed with the new `app/wasm/node` and the new
  `byte/game.md` is uploaded (`POST /api/my-games/gp_bhu6gyf06lsq`). No program upgrade is needed.
- **No real Byte run with the plan.** The numbers above are a scripted copier; how the Byte model uses `plan` and
  `grave` is untested.
- The `wait` while the turn is open (`"nothing can be done until the round turns"`) never occurred in the runs; it is a
  fallback for a round that timed out between reads.
- A retried order can still apply twice (fixes.md, fix 20); following the plan does not change that.
- `scripts/check-multi-agent.mjs` appeared untracked in the tree during this work; it is not part of it and was left
  alone.
