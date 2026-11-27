# Balance run (`crates/sim`) — Fri Nov 27

## Result: 4 of 7 gates pass; 3 fail after the 8-iteration timebox

`sim --balance --matches 10000 --seed 1` played 10,000 Standard 8-realm Crown matches and 10,000 Standard 4-realm
Crown matches with house bots in every seat. It took 22 s on the M5 Max. Full output:
`progress/balance-run/final.md` and `final.json`.

| Gate (RULES §15) | Result | Value |
|---|---|---|
| Each realm's win rate | **FAIL** | 8 realms, band 8–17%: Morrowveil 7.98%, short by **0.02 points**. 4 realms, band 18–32%: Vesperine 34.4%, over by **2.4 points**. Every other realm is inside its band |
| Each seat position within 4 points of even | pass | 8 realms 11.8–13.3%; 4 realms 22.1–27.5% |
| Decided before the final round 15–45% | pass over both runs | 15.8% over both; **0.0% at 8 realms**, 31.7% at 4 realms |
| Median first battle round 5–8 | **FAIL** | round **9** over both: 8 at 8 realms (passes alone), **10 at 4 realms** |
| Median lead changes ≥ 2 | pass | 4 (8 realms 5, 4 realms 4) |
| Elimination before round 6 < 5% | pass | 0.80% (8 realms 1.22%, 4 realms 0.38%) |
| No rule violation, overflow or stuck round | pass | 0 rejected orders, 0 panics (release overflow checks on), 0 unfinished |

**How I read the gates (the lead should decide):**
- The realm bands are per run, as RULES gives a band for each.
- The other gates are evaluated over the 20,000 matches together ("all of these hold over 10,000 … and 10,000 …").
- Read per run instead, "decided early" fails at 8 realms by 15 points. A single Dominion threshold cannot fit both
  seat counts: in 8-realm games the land leader almost never holds more than 25% of the land.
- `sim --gates` evaluates a single run on its own.

Other measures, final run (8 realms / 4 realms):

| Measure | 8 realms | 4 realms |
|---|---|---|
| Median first contact | 2 | 2 |
| Median second city | 3 | 3 |
| Median Age II | 5 | 5 |
| Median Age III | 15 | 14 |
| Mean battles per match | 4.3 | 1.9 |
| Mean cities captured per match | 0.60 | 0.30 |
| Wins: Renown / Dominion / Conquest | 99.9% / 0.1% / 0% | 58.6% / 41.4% / 0% |
| Win rate per temperament (warden / reaver / chancellor) | 18.8% / 2.1% / 16.6% | 33.8% / 9.1% / 32.0% |

Final win rates per realm (%):

| | Aurevane | Dunmarrow | Thistlemere | Ashkar | Vesperine | Saltreach | Halloway | Morrowveil |
|---|---|---|---|---|---|---|---|---|
| 8 realms | 16.0 | 11.5 | 12.6 | 10.6 | 16.8 | 8.4 | 16.1 | 8.0 |
| 4 realms | 24.6 | 23.7 | 23.8 | 22.5 | 34.4 | 18.0 | 30.1 | 22.8 |

## What changed in `crates/engine/src/data.rs` (numbers only)

| Constant | Before | After | Why |
|---|---|---|---|
| `TECH_COST` | 4, 8, 14, 22 | 4, 6, 10, 28 | Vesperine bought all 16 techs, which the pacing table says never happens. Moves cost to level 4. The 192 total and level 1 = 4 are kept, as engine tests pin both |
| `DOMINION_CROWN` | 45 | 30 | No match was decided early. The land leader reached 45% in 0.2% of 4-realm matches and 30% in 32% |
| `CAPTURE_RENOWN` / `CAPITAL_RENOWN` | 5 / 10 | 8 / 15 | Conquest paid too little against economy |
| `BATTLE_RENOWN_LIMIT` | 10 | 16 | The same reason |
| `ILLUMINATION_RENOWN` | 6 | 3 | Mostly Vesperine reaches Lore 4 |
| `REALM_4_RESEARCH_PERCENT` (Vesperine) | 85 | 95 | Vesperine 22% / 40% at baseline. With rounding this still takes at least 1 lore off each level |
| `REALMS[0]` Aurevane | Free Blades 4 gold, start +6 gold | 3 gold, +8 gold | Aurevane 9.3% / 19.4% at baseline |
| `REALMS[2]` Thistlemere | start +6 timber | +2 timber | Thistlemere 18.3% / 32.9% at baseline |
| `REALMS[3]` Ashkar | no start stock | +4 grain | Ashkar 8.6% / 19.0% |
| `REALMS[5]` Saltreach | Tidemen 4 grain; explored radius 3; no stock | Tidemen 3 grain; radius 4; +8 timber | Saltreach 5.8% / 15.0% |
| `REALM_5_COAST_GOLD` | 2 | 5 | The same |
| `REALMS[6]` Halloway | start +6 grain | +1 grain | Halloway 32.4% at 4 realms |
| `REALMS[7]` Morrowveil | no start stock | +10 timber | Morrowveil 7.8% / 17.3% |
| `REALM_7_RIDER_POWER` | 1250 | 1400 | The same |

`cargo test -p engine --release` passes with these numbers: 28 tests in 5 suites. `docs/RULES.md` (§11, §14 and a
note under §15) and `docs/REALMS.md` (§2) were updated to match. So were the power texts in `crates/strings`.

## Iterations (win rates in %, realms in table order)

Iteration 0 is the baseline after the bot fixes listed below; before them, Halloway won 48% and Morrowveil 0.6% at
8 realms.

| Run | 8 realms: Aur Dun Thi Ash Ves Sal Hal Mor | 4 realms: Aur Dun Thi Ash Ves Sal Hal Mor | Decided early 8/4/both | First battle 8/4/both |
|---|---|---|---|---|
| 0 baseline | 9.3 12.2 18.3 8.6 22.3 5.8 15.7 7.8 | 19.4 23.7 32.9 19.0 40.4 15.0 32.4 17.3 | 0.0 / 0.2 / 0.1 | 9 / 11 / 10 |
| 1 | 9.4 12.6 16.8 9.0 21.8 7.0 16.1 7.4 | 17.3 23.7 29.7 20.2 41.5 15.8 32.3 19.3 | 0.1 / 32.2 / 16.1 | 9 / 11 / 10 |
| 2 | 11.8 11.6 16.6 8.6 23.7 5.4 13.4 9.0 | 21.2 22.6 28.6 19.6 42.7 13.9 28.3 23.0 | 0.0 / 28.4 / 14.2 | 9 / 11 / 10 |
| 3 | 15.2 11.3 15.0 7.8 20.9 5.3 15.6 8.9 | 24.1 21.6 26.9 19.6 39.9 13.4 31.3 23.3 | 0.0 / 33.2 / 16.6 | 9 / 11 / 10 |
| 4 | 16.1 10.8 14.1 9.3 20.3 5.5 15.3 8.5 | 23.9 22.3 26.3 20.3 38.1 13.9 31.5 23.6 | 0.0 / 33.0 / 16.5 | 9 / 11 / 10 |
| 5 | 14.9 10.8 14.0 10.7 18.7 7.4 15.4 7.9 | 23.6 21.6 25.4 21.0 37.7 17.4 31.2 22.1 | 0.0 / 32.7 / 16.4 | 8 / 10 / 9 |
| 6 | 17.2 10.9 13.1 9.9 16.7 7.4 17.3 7.6 | 26.5 22.7 24.5 21.3 34.2 16.6 30.8 23.3 | 0.0 / 33.0 / 16.5 | 8 / 10 / 9 |
| 7 | 15.8 11.8 12.7 11.0 16.7 8.5 15.8 7.8 | 24.2 24.1 24.0 22.3 34.2 18.3 30.3 22.6 | 0.0 / 32.0 / 16.0 | 8 / 10 / 9 |
| 8 | 16.4 11.6 11.9 11.0 16.6 8.2 16.8 7.5 | 25.0 23.4 23.1 22.6 34.1 17.8 31.6 22.5 | 0.0 / 31.8 / 15.9 | 8 / 10 / 9 |
| final | 16.0 11.5 12.6 10.6 16.8 8.4 16.1 8.0 | 24.6 23.7 23.8 22.5 34.4 18.0 30.1 22.8 | 0.0 / 31.7 / 15.8 | 8 / 10 / 9 |

What each iteration changed (the output of each run is in `progress/balance-run/iteration-N.md`):

1. Dominion 45→30. Militia 6/12/18→4/10/16, later reverted (see the bug below). Vesperine research 85→95.
   Thistlemere start timber 6→2. Halloway start grain 6→3. Saltreach coast gold 2→3 and start grain +6.
   Morrowveil start grain +6. One engine test pins Morrowveil's start grain, so that bonus became timber in
   iteration 2.
2. Tech costs 4/8/14/22→4/6/16/28, reverted: a test pins the 192 total, and Vesperine got stronger. Coast gold 3→4.
   Aurevane market +2→+3 and Halloway upgrade discount 30%→25%, both reverted: tests pin them. Aurevane was given
   Free Blades at 3 gold and start gold 6→10 instead. Reavers may declare war from round 3.
3. Illumination 6→3. Bot: Saltreach valued water too highly when choosing sites.
4. Tech costs 4/8/12/24. Ashkar start grain +4. Bot: Saltreach armies no longer end moves on water.
5. Captures 5/10→8/15, battle cap 10→16. Saltreach start bonus grain→timber 8. Bot: reavers attack the visible
   armies of realms at peace that they outmatch. First battle at 8 realms reached 8 here.
6. Tech costs 4/6/12/26, coast gold 4→5, Morrowveil start timber 6→10, reaver prey threshold 1.4→1.3.
7. Tech costs 4/6/10/28. Aurevane start gold 10→8. Halloway start grain 3→1. Tidemen cost 3 grain. Saltreach
   explored radius 3→4. Veilblades 1.25→1.4. Reavers declare with 5 units.
8. Illumination 3→1, reverted after the run because it changed nothing. Bot: Morrowveil saves gold for its next age
   before buying riders. Reavers pick the nearest neighbour. Both bot changes are kept.

The final run uses the iteration-7 numbers, the iteration-8 bot changes, and one later bot fix: Orders are spent
again after a market trade, which the bots test caught.

### Bot fixes made before the numbers loop (bots were the cause first)

| Fix | Effect |
|---|---|
| Improvements valued by what is short | Grain was starving every realm |
| Founding reserve, and no recruiting into a grain deficit | Reavers had stayed at 1 city |
| Each army commits to one goal | Armies had oscillated between two tiles |
| Field armies gather and mass before marching | Previously they trickled in |
| War marches outrank builds | Armies at war had not moved |
| Soft-target enemy field: cities the strike force can take, holdings, weaker armies | Previously all marched on capitals |
| Market trades of surplus | Aurevane had hoarded gold |

## For the lead

1. **Engine bug, not fixed (not my package).** A winning attacker always loses at least one unit, because losses
   are rounded up. So a 1-unit army that beats bare militia ends at 0 units, yet still moves in and captures the
   city. The engine soak test catches this (`soak.rs:201`, army units must be 1..=cap) as soon as militia is
   below 6: one Age II rider (5) beats militia 4. With militia at 6 it needs Age IV riders and is rare, but still
   possible. Suggested fix: cap the winner's losses at units − 1, or treat a winner with 0 units as repulsed.
   Militia stays at 6/12/18 for now. Lower militia was the strongest lever for earlier battles and captures.
2. **Tests that pin balance numbers.** No engine test was edited. To keep `cargo test -p engine` green I avoided
   these changes:
   - Morrowveil start grain (`rules.rs:303`);
   - the Aurevane market bonus (`systems.rs:30` and `:99`);
   - the Halloway upgrade discount (`systems.rs:122`);
   - the tech-cost total of 192 and level 1 = 4 (`rules.rs:150` and `:156`).
3. **To pass the remaining gates**, the likely next levers are:
   - Vesperine: its +1 lore per city cannot go lower without losing the trait. The options are a lower Lore-track
     discount (`SCHOLARSHIP_PERCENT`) or a flat age gate.
   - Morrowveil: any small start bonus. It is 0.02 points short.
   - First battle at 4 realms (round 10): lower militia once the zero-unit bug is fixed.
   - Decided early at 8 realms: either a seat-dependent Dominion threshold, which is a logic change, or the
     union reading above.
4. **A 30% Dominion threshold is a design change.** It decides 41% of 4-realm matches (32% before the final round)
   and almost no 8-realm matches. Say if the 45% design matters more than the gate.

## Commands

```
cargo build -p sim --release
./target/release/sim --matches 10000 --balance --seed 1 --json progress/balance-run/final.json   # exit 1: gates fail
./target/release/sim --matches 1000 --seats 4 --mode crown --length standard --map auto --gates
./target/release/sim --seats 4 --trace 5        # one match, round by round, with goals before each move
cargo test -p engine --release                  # 28 passed after every kept change
```

Other `sim` options: `--matches N --seats S --mode crown|banners --team-size T --length skirmish|standard|epic
--map auto|small|standard|large --seed BASE --json out.json --gates --balance --trace INDEX`.

- Realms and temperaments come from the engine's seeded start (`start()` with a per-match seed), so every realm
  appears in every seat position.
- Matches run in parallel with rayon and each one sits inside `catch_unwind`.
- The markdown tables go to stdout and the JSON to the `--json` file.
- The realm, seat and temperament tables also show mean final techs, age, tiles and cities.
