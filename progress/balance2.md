# Balance run 2: drama and bot behaviour (`crates/bots`, `crates/sim`), Fri Nov 27

Nothing committed. All runs use `--seed 1`, Standard length, Crown mode. Raw output for every run is in
`progress/balance2-run/` (`iter-N-*.md/json` at 2,000 + 2,000 matches; `baseline-10k.*` and `final-10k.*` at
10,000 + 10,000).

## Result in one paragraph

Bot matches now have about twice the fighting. At 8 realms the median match has 9 battles (was 4). A city falls in
62% of matches (was 43%) and a capital in 26% (was 14%). Alliances went from a web to rare: the mean alive per round
fell from 1.74 to 0.08, and no realm holds more than one. An oath is broken in 27% of matches. The Reaver went from
2.1% to 7.8% of wins at 8 realms and from 9.0% to 19.0% at 4, which is within a factor of 2 of the others. Every realm
is now inside its RULES §15 band at both seat counts. These still miss:
- eliminations: 6.1% of 8-realm matches, target 20–50%;
- 8-realm matches decided early: 0.0%, target 10%;
- the 4-realm first battle: round 9 (8 over both runs, which passes);
- the seat-3 gate at 4 realms: 19.6%, 0.6 points short. The cause is map generation (see below).

## Gates (RULES §15), 10,000 + 10,000 matches

| Gate | Before (first-pass bots and numbers) | After |
|---|---|---|
| Realm win rates, 8 realms (8–17%) | FAIL: Vesperine 17.2% | **pass**: 8.4% (Saltreach) to 16.1% (Dunmarrow) |
| Realm win rates, 4 realms (18–32%) | FAIL: Vesperine 34.5% | **pass**: 19.5% (Saltreach) to 31.6% (Vesperine) |
| Seat positions within 4 points, 8 realms | pass (11.8–13.2%) | pass (11.1–13.5%) |
| Seat positions within 4 points, 4 realms | pass (22.1–27.5%) | **FAIL**: seat 3 at 19.6% (5.4 under even, 1.4 past the limit); seats 0–2 at 27.9 / 26.9 / 25.5% |
| Decided before the final round (15–45%) | 8 realms 0.0%, 4 realms 31.7% (15.9% over both) | 8 realms **0.0%**, 4 realms 28.0% (14.0% over both) |
| Median first battle (5–8) | 8 realms 8, 4 realms 10 (9 over both: FAIL) | 8 realms 7, 4 realms 9 (8 over both: pass) |
| Median lead changes (≥ 2) | 5 / 4 | 6 / 4 |
| Elimination before round 6 (< 5%) | 1.22% / 0.38% | 0.52% / 0.22% |
| Rule violations, panics, stuck matches | 0 | 0 (0 rejected orders in 20,000 matches; release overflow checks on) |

Decided early, judged per run as the brief asks: 4 realms passes at 28.0%; 8 realms fails at 0.0% (the aim was 10%).
This cannot be reached by bots under one Dominion threshold for every seat count. In the final 8-realm run the land
leader reached 25% of the land before the last round in only 1.75% of matches, and 30% in 0.02%. See "Engine rule
changes I recommend".

## Watchability (10,000 + 10,000)

| Measure | 8 realms before | 8 realms after | 4 realms before | 4 realms after | Target (8 realms) |
|---|---:|---:|---:|---:|---|
| Median round of first war | 4 | 5 | 5 | 6 | |
| Median round of first battle | 8 | 7 | 10 | 9 | 5–8 ✓ |
| Median round of first capture | 11 | 12 | 12 | 13 | |
| Battles per match, median / mean | 4 / 4.3 | **9 / 9.7** | 1 / 1.9 | 3 / 3.8 | ≥ 6 ✓ |
| Matches with a city captured | 43.4% | **61.6%** | 24.2% | 31.2% | ≥ 60% ✓ |
| Matches with a capital captured | 14.2% | 26.2% | 6.5% | 10.7% | |
| Mean cities captured | 0.60 | 1.02 | 0.30 | 0.40 | |
| Matches with a realm eliminated | 2.7% | **6.1%** | 1.0% | 2.0% | 20–50% ✗ |
| Matches with an oath broken | 35.1% | **27.2%** | 26.5% | 14.0% | 15–40% ✓ |
| Wars declared per match (mean, oath breaks included) | 7.4 | 7.2 | 3.2 | 3.0 | |
| Pillages per match (mean) | 14.7 | 14.6 | 6.2 | 5.9 | |
| Treaties signed per match (mean) | 13.3 | 5.1 | 4.3 | 2.0 | |
| Alliances alive per round, median / mean | 1 / 1.74 | **0 / 0.08** | 0 / 0.69 | 0 / 0.03 | median 0–2 ✓ |
| Most alliances one realm held (median) | 2 | 0 | 1 | 0 | ≤ 1 (2 at 7–8) ✓ |
| Truces alive per round (median) | 2 | 1 | 0 | 0 | |
| Warring pairs per round (median) | 3 | 2 | 1 | 1 | |
| Realms at war in 3+ of rounds 5–14 (all / not last) | 68.6% / 65.5% | 72.7% / 70.4% | 66.2% / 62.6% | 66.4% / 61.2% | "every bot" ✗ |
| Late-betrayal chance (share of matches) | 64.6% | 24.8% | 37.8% | 12.7% | |
| Betrayal fired when it had the chance | 4.5% | 2.5% | 3.8% | 2.5% | "noticeable" ✗ |
| Betrayer then won | 71.0% | 24.8% | 75.7% | 35.2% | |
| Median match length (rounds) | 18 | 18 | 18 | 18 | |
| Won on Renown / Dominion / Conquest | 100 / 0 / 0% | 100 / 0 / 0% | 58.8 / 41.2 / 0% | 65.3 / 34.7 / 0% | |
| Median round Age II / Age III | 5 / 15 | 5 / 13 | 5 / 14 | 5 / 12 | |

Definitions (`crates/sim/src/tracker.rs`, `watch.rs`):
- **Betrayal chance:** at the end of round `rounds − 3`, a Chancellor that has not broken an oath, holds a truce or
  alliance, and trails the leader by at most 15 Renown (one capital).
- **Betrayal:** a Chancellor's oath break in the last three rounds.
- **"Betrayer won":** the share of matches with a betrayal that the betrayer went on to win.

Most baseline oath breaks were a bug, not a choice (see change 1).

### Win rates

| | 8 before | 8 after | 4 before | 4 after |
|---|---:|---:|---:|---:|
| Aurevane | 15.8% | 14.8% | 24.5% | 25.9% |
| Dunmarrow | 11.7% | 16.1% | 23.7% | 24.6% |
| Thistlemere | 12.7% | 12.8% | 23.9% | 23.8% |
| Ashkar | 10.4% | 10.8% | 22.1% | 21.1% |
| Vesperine | 17.2% | 14.7% | 34.5% | 31.6% |
| Saltreach | 8.4% | 8.4% | 18.1% | 19.5% |
| Halloway | 15.7% | 13.6% | 30.4% | 28.7% |
| Morrowveil | 8.0% | 8.6% | 22.9% | 24.9% |
| **Warden** | 18.8% | 15.6% | 33.9% | 30.1% |
| **Reaver** | 2.1% | **7.8%** | 9.0% | **19.0%** |
| **Chancellor** | 16.6% | 14.1% | 31.9% | 25.8% |

The Reaver is now within a factor of 2 of the best temperament: 7.8 vs 15.6 (×2.0) at 8 realms and 19.0 vs 30.1
(×1.6) at 4. At 8 realms it sits right on the line.

## What changed, and why

### Bot behaviour (all in `crates/bots`)

| # | Change | Reason (from traces) | Effect (2,000 + 2,000, vs the run before) |
|---|---|---|---|
| 1 | **Diplomacy rewritten around reasons** (`diplomacy.rs`, new `rivals.rs`). Each bot scores a "motive" against every met neighbour: shared border, a coveted rare node, weaker or distracted, runaway Renown leader, oathbreaker or wronged, ally of its enemy. It declares when the motive clears its temperament's bar and it is ready. **Alliances** are capped at 1 (2 at 7–8 seats), need a common cause (a shared war, or a runaway leader one of them borders), and are renounced when the cause is gone. **Truces** go only to realms the bot has no wish to fight. **War-time truces:** the loser asks, and the winner refuses until it stops winning. The declaration is chosen before offers are answered, so a bot never accepts a truce and breaks it in the same turn | The baseline accepted every truce and alliance (one realm held 3 alliances by round 9). Reavers often accepted a truce and then declared through `easy_prey` in the same turn; that bug was most of the 35% oath breaks | 8 realms: alliances alive 1.80 → 0.13 mean, most held 3 → 0, oath breaks 35% → 0.3%, captures 43% → 52%. First battle got later (7 → 9). Morrowveil fell out of band until the military fixes |
| 2 | **Age-up reserve:** once a realm has (or nearly has) the techs for the next age, recruits may not eat into that age's grain and gold unless a city is threatened. **Front-line muster:** at war, the city closest to the enemy. **A massed army may march out of a safe city;** its garrison is re-recruited | Reavers stayed in Age I all match (units at ×1.0 against ×1.25) because recruits ate the age cost. Field units were raised at the capital, far from the front. Field stacks sat merged with garrisons, held there by the leave penalty | Reaver 3.8% → **8.3%** (8 realms) and 10.7% → **19.2%** (4 realms). Age III median 15 → 12 |
| 3 | **One main army:** at war, the strongest field army leads and the others join it within 5 steps. Tried first: the main army also waited at a camp next to the front city until it could beat the softest known city (+15%) | Several 2–3 unit armies trickled in and turned back one tile from the enemy | Waiting made armies passive: battles fell (3 → 3, mean 3.7 → 3.0). The wait was removed in 4; the main army, join and camp stayed |
| 4 | **March when massed** (5 units, or 3 riders). The target field picks siege or raid. **A garrison can strike with half its units** when half wins (`battle_preview_half`). Winning attacks pay a third of the leave penalty | In traces, both sides sat in border cities and garrisons never sortied against raiders | 8 realms: battles median 3 → **7**, eliminations 2.0% → 4.0% |
| 5 | **Two economy bugs:** the founding reserve blocked *every* recruit while timber was short, even for units that cost none. Timber-starved realms did not value lumber camps, so settlers waited for many rounds on a site | Traced: a Halloway Reaver had 1 city, 0 recruits and 65 grain until round 9 | Small at scale; removes a dead-stall pattern |
| 6 | **War bars lowered:** Reaver motive 4 → 3, Chancellor 6 → 5, Warden 7 → 6. A Reaver is ready to raid with 5 units and strike ≥ 12 | War came late | First war 6 → 5 (8 realms); first battle 8 → 7; battles 7 → 8 |
| 7 | **Raiding party:** a Reaver's first 8 units ignore the age reserve | First war at 4 realms was round 7 | Little effect (kept: Reavers raid earlier) |
| 8 | **Treachery:** a Reaver (motive ≥ bar + 3) or a Morrowveil bot (≥ bar + 2) may break a truce for a target it is ready to strike. **Chancellors** swear 8-round flank truces with neighbours other than the leader, and in the last 5 rounds stage their field army next to the softest city of a sworn partner, with a field target of 10 | Oath breaks were 0.3% | Oath breaks 0.5% → 54% at 8 realms: too many |
| 9–10 | One break per match, with bars raised: Morrowveil + 4, Reaver + 5 | Over the 40% ceiling | Oath breaks 54% → 44% → **24%** (8 realms) and 10% (4 realms) |
| 10 | **Siege target:** the war field aims at takeable cities first and raids only when no city is takeable. At war the field-army target grows with the defence of the softest enemy city. Siegecraft (War 2→3) is weighted up at war | Measured: the softest enemy city was on average 1.5× the attacker's strongest army | No measurable change. Armies are grain-limited (`feedable`) |
| 12 | **Defend only against war:** only armies of realms at war trigger the defend goal (truce and peace armies no longer do). The main army comes home only if a city is truly outmatched (`peril`) | Most stacks sat in "defend" all game because peaceful armies walked past | Captures 55% → 58.5%, eliminations 5.2% → 6.5% (8 realms) |
| 13 | **War bars again:** Warden 6 → 5, Chancellor 5 → 4 | About a third of realms had no mid-game war | Captures 58.5% → **62.5%**, mid-game rivals 66% → 72% |
| 19 | **Saltreach site choice:** count the coast once (+6, its coast gold) instead of every water tile | Saltreach settled cities with many dead water tiles | Within noise |

`plan_turn` is still a pure function of the state; there is still no memory between turns. Rivals, the main army,
the camp and the betrayal mark are all derived from the state each turn. Fog is respected the same way as before:
- armies are seen only in sight;
- cities are known as last seen;
- standings are public;
- wars between other realms count only when this bot has met both.

`their_force` is new: it estimates another realm's army as what is in sight, but at least 3 units per city at its
age.

### Numbers (`crates/engine/src/data.rs`, tables only)

| Constant | Before | After | Reason | Effect |
|---|---|---|---|---|
| `TECH_RENOWN` | 2 | **1** | Vesperine wins by out-teching (14.3 techs vs ~12.3). One less Renown per tech also makes fighting count for relatively more | Vesperine 36.2 → 34.8% (4 realms) and 19.6 → 17.8% (8 realms). Lead changes 5 → 6 at 8 realms |
| `DOMINION_CROWN` | 30 | **32** | 52% of 4-realm matches ended by Dominion, Vesperine most (51 of its 82 wins in a 400-match sample). Its tech lead reaches Crown 4 first, and Towns there have radius 2 | Vesperine 34.8 → 32.5% (4 realms). 4-realm decided early 44% → 28%. 8 realms unchanged (0%) |
| `REALMS[5]` Saltreach start stock | +8 timber | **+16 timber** | Saltreach at 7–8% / 16–18%. Timber is what it lacks: +12 grain instead dropped it to 6.1% / 13.4% | Saltreach 8.4% / 19.5% at 10k (in band) |

Tried and reverted (each was measured):
- militia 6/12/18 → 6/10/14 (iteration 11): captures +1.6 points. Hamlet militia stayed at 6, clear of the zero-unit
  engine bug;
- Scholarship 80 → 90% (iteration 15): Vesperine unchanged;
- Saltreach coast gold 5 → 6 → 7 (iterations 15 and 17): no effect;
- Tidemen at 2 grain (iteration 18): Saltreach worse;
- Saltreach +12 grain instead of timber (iteration 20): worse;
- Vesperine starting with 4 lore instead of knowing Schools (iteration 20): no effect;
- Dominion 31% (iteration 17): Vesperine 33.9%.

The engine tests that pin numbers were left alone (Morrowveil start grain, Aurevane market bonus, Halloway upgrade
discount, tech costs 192 / 4). Docs updated to match:
- `docs/RULES.md`: §14 Renown table and Dominion, plus a note under §15;
- `docs/REALMS.md`: Saltreach start, and the §3 temperament table with the new treaty and war rules.

The strings table needed no change: no power text quotes these three numbers.

### Iteration log (2,000 + 2,000 each; realms out of band per run)

| Run | 8: battles med · capture · elim · oath · alliances mean | 8: reaver / warden / chancellor | 4: first battle · battles med · capture | 4: reaver / warden / chancellor | Realms outside band (8 · 4) |
|---|---|---|---|---|---|
| 0 baseline | 4 · 43% · 2.9% · 35% · 1.80 | 2.2 / 18.4 / 16.7 | 10 · 1 · 22% | 9.1 / 32.7 / 32.4 | none · Vesperine 34.9%, Saltreach 17.1% |
| 1 diplomacy | 4 · 52% · 1.5% · 0% · 0.13 | 3.8 / 16.9 / 16.6 | 12 · 1 · 29% | 10.7 / 32.7 / 30.9 | Aur 17.3, Sal 7.0, Hal 20.0, Mor 5.5 · Sal 16.0, Hal 36.8, Mor 17.6 |
| 2 military | 3 · 54% · 2.8% · 0% · 0.11 | 8.3 / 15.3 / 13.8 | 11 · 1 · 25% | 19.2 / 30.8 / 24.8 | none · Ves 36.2 |
| 3 strike | 3 · 43% · 2.0% · 1% · 0.11 | 7.9 / 15.6 / 13.9 | 11 · 1 · 21% | 19.2 / 31.4 / 24.2 | Dun 17.3, Ves 17.1 · Ves 36.6 |
| 4 raid | 7 · 48% · 4.0% · 0% · 0.12 | 8.1 / 16.1 / 13.3 | 11 · 2 · 23% | 19.3 / 31.5 / 24.0 | Ves 19.3 · Ves 38.8 |
| 5 economy | 7 · 49% · 3.9% · 0% · 0.12 | 7.8 / 15.6 / 13.9 | 10 · 2 · 23% | 19.5 / 31.6 / 23.7 | Ves 18.8 · Ves 37.0, Sal 15.7 |
| 6 bars | 8 · 54% · 4.4% · 1% · 0.09 | 8.2 / 15.6 / 13.5 | 9 · 3 · 25% | 19.2 / 31.3 / 24.2 | Sal 7.7 · Ves 34.7, Sal 16.0 |
| 7 raiders | 9 · 55% · 5.2% · 0% · 0.09 | 8.1 / 15.9 / 13.5 | 9 · 3 · 25% | 19.3 / 30.8 / 24.7 | none · Ves 34.9, Sal 15.8 |
| 8 oaths | 9 · 56% · 5.6% · 54% · 0.10 | 6.6 / 16.1 / 14.6 | 9 · 3 · 26% | 17.5 / 31.5 / 25.7 | Ves 17.8, Sal 7.0 · Ves 35.3, Sal 17.0 |
| 9 oaths2 | 8 · 56% · 5.3% · 44% · 0.10 | 7.0 / 15.9 / 14.5 | 9 · 2 · 26% | 17.8 / 31.3 / 25.6 | Ves 17.9, Sal 6.8 · Ves 35.6, Sal 16.5 |
| 10 siege (+ oath bars +5/+4) | 8 · 55% · 5.7% · 24% · 0.09 | 7.4 / 15.5 / 14.5 | 9 · 3 · 25% | 18.4 / 31.2 / 25.1 | Ves 18.4, Sal 7.1 · Ves 35.7, Sal 15.7 |
| 11 militia 6/10/14 (reverted) | 8 · 57% · 5.2% · 25% · 0.09 | 7.4 / 15.3 / 14.7 | 9 · 3 · 26% | 19.3 / 30.7 / 24.8 | Ves 18.2, Sal 7.3 · Ves 36.0, Sal 15.8 |
| 12 defend | 9 · 58% · 6.5% · 24% · 0.10 | 7.6 / 15.7 / 14.2 | 9 · 3 · 27% | 18.6 / 31.5 / 24.6 | Ves 19.7, Sal 6.8 · Ves 36.8, Sal 15.0 |
| 13 bars2 | 9 · 63% · 6.8% · 26% · 0.08 | 7.9 / 15.9 / 13.5 | 9 · 3 · 30% | 18.9 / 30.9 / 24.9 | Ves 19.6, Sal 7.2 · Ves 36.2, Sal 15.6 |
| 14 tech Renown 1 | 9 · 63% · 6.8% · 27% · 0.08 | 7.8 / 15.8 / 13.8 | 9 · 3 · 29% | 19.0 / 31.0 / 24.8 | Ves 17.8, Sal 7.6 · Ves 34.8, Sal 16.2 |
| 15 Scholarship 90, coast 6, Sal timber 12 | 9 · 62% · 6.2% · 27% · 0.07 | 7.5 / 15.1 / 14.7 | 9 · 3 · 29% | 18.4 / 30.1 / 26.2 | Ves 17.2, Mor 7.5 · Ves 36.4, Sal 16.1 |
| 16 Dominion 32 | 9 · 62% · 6.3% · 27% · 0.07 | 7.6 / 15.4 / 14.4 | 9 · 3 · 32% | 18.2 / 29.8 / 26.7 | Sal 7.5 · Ves 32.5 |
| 17 Dominion 31, coast 7 | 9 · 61% · 6.3% · 27% · 0.07 | 7.6 / 15.3 / 14.5 | 9 · 3 · 31% | 18.4 / 29.9 / 26.3 | Sal 7.5 · Ves 33.9 |
| 18 Dominion 32, Tidemen 2 | 9 · 60% · 6.0% · 27% · 0.07 | 7.7 / 15.6 / 14.0 | 9 · 3 · 32% | 18.0 / 30.3 / 26.4 | Aur 17.2, Sal 7.5 · Ves 32.7, Sal 16.1 |
| 19 Saltreach sites | 9 · 61% · 6.2% · 27% · 0.07 | 7.6 / 15.8 / 14.0 | 9 · 3 · 32% | 18.3 / 30.1 / 26.3 | Sal 7.8 · Ves 32.8, Sal 17.7 |
| 20 Sal grain, Ves lore (reverted) | 10 · 62% · 5.7% · 27% · 0.09 | 7.6 / 16.0 / 13.8 | 9 · 3 · 31% | 18.1 / 30.8 / 25.8 | Aur 17.3, Sal 6.1 · Ves 33.2, Sal 13.4 |
| 21 Sal timber 16 (final) | 9 · 61% · 6.2% · 27% · 0.07 | 7.5 / 15.5 / 14.3 | 9 · 3 · 32% | 18.5 / 29.8 / 26.3 | Aur 17.2, Mor 7.8 · Ves 32.8, Sal 17.7 |
| **final, 10k + 10k** | 9 · 62% · 6.1% · 27% · 0.08 | 7.8 / 15.6 / 14.1 | 9 · 3 · 31% | 19.0 / 30.1 / 25.8 | none · none |

That is 21 iterations against a timebox of about 10. Iterations 15–21 were number nudges. The last few runs moved
realms by about 1 point at 2,000 matches, which is close to the noise (±0.6–1.4 points per realm).

## Two match stories (`sim --story 1`, the first match of each run, not picked)

### 4 realms (a quiet one: three Wardens and one Reaver)

```
Story of a 4-realm 18-round match on a 15×11 map: Ashkar (warden), Dunmarrow (warden), Vesperine (warden), Thistlemere (reaver).
  ---- after round 1: Vesperine 5, Ashkar 4, Dunmarrow 4, Thistlemere 4
  r 3  Vesperine enters the Age of Banners.
  r 5  Dunmarrow enters the Age of Banners.
  r 5  Thistlemere enters the Age of Banners.
  r 5  Ashkar enters the Age of Banners.
  ---- after round 5: Ashkar 21, Dunmarrow 21, Vesperine 19, Thistlemere 17
  ---- after round 6: Vesperine 24, Ashkar 22, Dunmarrow 22, Thistlemere 18
  r 7  Thistlemere (reaver) declares war on Vesperine (warden).
  r 8  Thistlemere burns a holding of Vesperine (+2 gold).
  r 9  Dunmarrow and Vesperine swear a truce until round 14.
  ---- after round 10: Dunmarrow 37, Vesperine 36, Ashkar 32, Thistlemere 25 | at war: Vesperine–Thistlemere
  r11  Thistlemere burns a holding of Vesperine (+2 gold).
  r12  Vesperine beats Thistlemere at K9: loses 3, kills 2.
  r12  Vesperine burns a holding of Thistlemere (+2 gold).
  ---- after round 12: Ashkar 44, Dunmarrow 44, Vesperine 40, Thistlemere 27 | at war: Vesperine–Thistlemere
  r13  Vesperine burns 2 holdings of Thistlemere (+4 gold).
  ---- after round 13: Dunmarrow 50, Ashkar 45, Vesperine 41, Thistlemere 28 | at war: Vesperine–Thistlemere
  r14  Thistlemere beats Vesperine at M7: loses 1, kills 3.
  r14  Thistlemere beats Vesperine at N7: loses 1, kills 2.
  r14  Ashkar enters the Age of Crowns.
  r14  Vesperine burns 2 holdings of Thistlemere (+4 gold).
  r14  Thistlemere burns a holding of Vesperine (+2 gold).
  ---- after round 15: Dunmarrow 63, Ashkar 55, Vesperine 43, Thistlemere 32 | at war: Vesperine–Thistlemere
  ==== Dunmarrow (warden) wins by dominion in round 15.
```

**Reading:** there is a story, the Reaver against the scholar while the fortress realm grows, and an early Dominion
finish. But it is thin: three battles, no capture, and the two realms that never fought take first and second. This
is the typical shape of a 4-realm match now (median 3 battles). 4-realm drama is the weakest part.

### 8 realms

```
Story of a 8-realm 18-round match on a 19×15 map: Ashkar (warden), Dunmarrow (warden), Vesperine (warden), Thistlemere (reaver), Aurevane (warden), Saltreach (reaver), Halloway (chancellor), Morrowveil (reaver).
  ---- after round 5: Saltreach 21, Morrowveil 21, Aurevane 19, Dunmarrow 18, Vesperine 18, Ashkar 17, Thistlemere 16, Halloway 16
  r 6  Morrowveil (reaver) declares war on Thistlemere (reaver).
  r 6  Aurevane (warden) declares war on Saltreach (reaver).
  r 6  Aurevane beats Saltreach at Brinehold (H3): loses 1, kills 0.
  r 6  Aurevane CAPTURES Brinehold from Saltreach (+8 Renown).
  ---- after round 6: Aurevane 36, Vesperine 24, Thistlemere 22, Morrowveil 22, ... | at war: Thistlemere–Morrowveil, Aurevane–Saltreach
  r 7  Thistlemere burns a holding of Morrowveil (+2 gold).
  r 8  Dunmarrow (warden) declares war on Ashkar (warden).
  r 8  Dunmarrow beats Ashkar at Greystone (G11): loses 2, kills 2.
  r 8  Dunmarrow CAPTURES Greystone from Ashkar (+8 Renown).
  r 9  Morrowveil beats Thistlemere at S8: loses 2, kills 5.
  r11  Halloway (chancellor) declares war on Dunmarrow (warden).
  r12  Aurevane and Saltreach swear a truce until round 15.
  r12  Saltreach (reaver) declares war on Morrowveil (reaver).
  ---- after round 12: Aurevane 61, Dunmarrow 46, Vesperine 46, Halloway 41, Morrowveil 34, ... | at war: Ashkar–Dunmarrow, Dunmarrow–Halloway, Thistlemere–Morrowveil, Saltreach–Morrowveil
  r13–14  Thistlemere burns Morrowveil holdings each round.
  r15  Aurevane (warden) declares war on Saltreach (reaver).      [the truce ran out that round]
  r15  Halloway and Dunmarrow swear a truce until round 20.
  r15  Dunmarrow burns 3 holdings of Halloway (+6 gold).
  r16  Halloway (chancellor) declares war on Ashkar (warden).
  r16  Halloway beats Ashkar at C11; Morrowveil beats Saltreach twice (K6, K5).
  r17  Saltreach beats Morrowveil at J6; Ashkar beats Halloway at A12; Halloway burns 4 holdings of Ashkar (+13 gold).
  r18  Thistlemere and Morrowveil trade two battles each; Aurevane beats Saltreach twice (I6, J6); Saltreach pays
       Aurevane 23 gold in tribute and still wins back K5; Halloway–Ashkar and Dunmarrow–Ashkar truces.
  ---- after round 18: Aurevane 85, Dunmarrow 77, Vesperine 74, Halloway 55, Ashkar 50, Morrowveil 46, Saltreach 45, Thistlemere 38
  ==== Aurevane (warden) wins by renown in round 18.
```

(Condensed here: ages, wonders and some pillage lines are left out, and rounds 13–18 are summarised in my own words.
The full output is in `progress/balance2-run/story-8-realms-match1.txt`.)

**Reading:** this one is good to watch:
- two early captures that set the leaders (Aurevane, Dunmarrow);
- three running feuds (Thistlemere–Morrowveil, Aurevane–Saltreach, Halloway against Dunmarrow and then Ashkar);
- a truce that lapses into a second war at once;
- a desperate tribute;
- a crowded final round.

The weak spots are a dull stretch in rounds 9–14 and the leader never being seriously threatened.

## Commands

```
cargo build -p sim --release
./target/release/sim --balance --matches 10000 --seed 1 --json progress/balance2-run/final-10k.json \
    > progress/balance2-run/final-10k.md          # 27 s on the M5 Max; exit 1 (seat 3 at 4 realms; decided early)
./target/release/sim --balance --matches 2000 --seed 1 --json progress/balance2-run/iter-N.json   # each iteration, ~5 s
./target/release/sim --seats 8 --story 1         # story of match #1 (its seed comes from --seed BASE and the index)
./target/release/sim --seats 4 --trace 1         # round-by-round trace, now with each seat's rivals line and plan
cargo test --workspace --exclude realms          # all green (debug; also --release): 0 failed
cargo clippy -p strings -p bots -p sim -p wasm --all-targets -- -D warnings   # clean
./scripts/build-wasm.sh                          # run once at the end: app/wasm/{node,web}/oathlands_bg.wasm rebuilt (634,018 bytes)
```

The baseline (`baseline-10k`) is the first-pass bots and numbers measured with the new sim metrics. To reproduce it,
stash `crates/bots/src`, `crates/engine/src/data.rs` and `crates/sim/src/trace.rs`, and set `rivals.rs` aside.

`sim` additions:
- the watchability table in every report;
- `--story INDEX`: key events, one line per pillage group per round, standings when the lead changes and every
  sixth round, wars and alliances alive, and the result;
- `rivals:` and `plan:` lines in `--trace`;
- `bots::assess` (pub) and a fuller `bots::explain`: main army, need, muster, units and field power.

## Still failing, and by how much

| What | Value | Target | Gap |
|---|---|---|---|
| Seat position, 4 realms | seat 3 19.6% | 21–29% | 1.4 points below the limit. Map placement, see below |
| Decided early, 8 realms | 0.0% | ≥ 10% (gate 15–45%) | All of it. Needs an engine rule (below) |
| Decided early, over both runs | 14.0% | 15–45% | 1.0 point. The per-run reading passes at 4 realms (28.0%) |
| Eliminations, 8 realms | 6.1% | 20–50% | 14 points. Captures happen (1.02 per match), but nobody is finished off |
| Realms with a mid-game rival | 72.7% | "every bot unless far behind" | Wardens on safe maps still never fight |
| Late betrayal | fires in 2.5% of chances; the betrayer won 25% of those | "noticeable" | It needs an army next to a partner's city that can take it in one turn *and* the lead afterwards. Staging helped little. Loosening "leads after" would break the REALMS rule ("if that wins it the crown") |
| Alliances | mean 0.08 alive per round at 8 realms | scarce but present | Now possibly too scarce: most matches have none. A looser "runaway leader" (now 15% and 6 points ahead) would add some |
| 4-realm drama | median 3 battles, first battle round 9, 31% with a capture | (8-realm targets) | 4-realm matches are short of fights |

## Engine rule changes I recommend (not made)

1. **Dominion threshold by seat count.** Today one constant (`DOMINION_CROWN`) covers every seat count. In the final
   runs the land leader reached 25% of the land before the last round in 1.75% of 8-realm matches, but in 81.7% of
   4-realm matches (30%: 0.02% vs 42.4%). So no single number gives both runs 15–45% early finishes.
   - Proposal: threshold = `max(20, 40 − 2 × seats)`%, i.e. 32% at 4 seats and 24% at 8. This needs a logic change in
     `victory.rs`, plus a second table entry or formula.
   - From the reach table, 24% at 8 realms would give roughly 2–5%. The bar may need to go to 22%, or a "two-thirds
     of the capitals" conquest rule could be added, for the 10% aim.
2. **Shuffle which seat gets which capital.** Measured over 2,000 4-seat maps, seat 3's capital is the closest to its
   neighbours:

   | Seat | Nearest capital (tiles) | Summed distance to the others |
   |---|---:|---:|
   | 0 | 6.70 | 27.0 |
   | 1 | 6.96 | 29.1 |
   | 2 | 7.10 | 27.2 |
   | 3 | 6.47 | 25.4 |

   Farthest-point sampling seems to place the last capital in the middle. With more war, the central seat loses:
   seat 3 fell from 22.1% to 19.6%. A seeded permutation of `gen_capitals` before seats take them would fix it
   (in `map/gen.rs`).
3. **Eliminations.** Captures are no longer rare, but a realm's last city is its capital. That capital has the most
   militia, often walls, Masonry ×1.5 on militia, and archers at ×1.5. Bot armies are limited by grain upkeep. One
   option: Masonry's ×1.5 applies to militia *or* walls, not both.
   - Evidence: lowering Town/Citadel militia from 12/18 to 10/14 moved captures by only 1.6 points.
   - So the stacking multipliers are the lever, not the base militia.
4. **The zero-unit capture bug from the first pass is still open:** a winning attacker always loses at least one unit,
   so a 1-unit army can win, drop to 0 units and still take the city. It is why Hamlet militia must stay ≥ 6.

## For the lead

- **Devnet program is now out of date with the numbers.** `data.rs` is compiled into `programs/realms`. The rebuilt
  `app/wasm` now uses Renown 1 per tech, Dominion 32% and Saltreach +16 timber. The deployed program still has
  2 / 30% / +8. Orders stay legal; none of the three numbers changes what an order may do. But:
  - spectator and agent views will show different Renown from what the program uses for the winner;
  - the program would end on Dominion at 30%.

  Rebuild and redeploy the program, or revert the three numbers, before the next devnet match.
- `app/wasm/{node,web}/oathlands_bg.wasm` were rebuilt once (wasm-bindgen 0.2.130). The JS glue did not change.
- No contract shape changed. New file `crates/bots/src/rivals.rs`; new sim files `tracker.rs`, `story.rs` and
  `watch.rs`. Every file is under 300 lines.
