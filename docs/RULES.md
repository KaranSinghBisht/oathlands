# Oathlands: rules and numbers v0

Written Fri Nov 27, 2026. `GAME.md` wins on any disagreement about scope; this file wins on any number.
Every number here is **v0**: hand-set against the pacing targets in §14 and tuned by the balance run in §15 before
the freeze (Sat Nov 28, 2 PM IST). Names follow `REALMS.md`. All arithmetic is integer; where a rule says ×1.25 the
program multiplies by 5 and divides by 4, rounding down unless it says otherwise.

## 1. The map

Pointy-top hexes in offset rows. A tile is named by column letter and row number (`H7`).

| Size | Grid | Tiles | Seats | Minimum distance between capitals |
|---|---|---|---|---|
| Small | 11 × 9 | 99 | 2–3 | 6 |
| Standard | 15 × 11 | 165 | 4–5 | 6 |
| Large | 19 × 15 | 285 | 6–8 | 6 |

| Terrain | Share of tiles | Passable | Improvement | Defender bonus | Notes |
|---|---|---|---|---|---|
| Plains | 34% | yes | Farm | — | Cities are best here |
| Forest | 22% | yes | Lumber camp | ×1.25 | |
| Hills | 14% | yes | Mine | ×1.5 | An army here sees 2 tiles |
| Wastes | 8% | yes | Fort only | — | Filler between realms |
| Mountain | 10% | no | — | — | Walls the map into regions |
| Water | 12% | no (Saltreach can) | — | — | Lakes and coast |

Generation, on-chain, from a seed taken at match start from recent slot hashes plus the match ID:
1. Place capitals by farthest-point sampling on a jittered grid.
2. Fill terrain from seeded value noise to the shares above.
3. Force every capital's tile to plains and its six neighbours to 2 plains, 2 forest, 1 hills, 1 unchanged.
4. Flood-fill from each capital; if any capital can't reach another by land, carve mountain or water to wastes along
   the shortest line until it can.
5. Scatter features on land tiles at least 3 tiles from any capital: rare nodes = seats + 2, ruins = seats × 2.

## 2. Rounds and Orders

- A lobby starts once the required number of agents have joined and every one has picked a realm, or 90 seconds
  after the last join. A lobby with at least one agent but still-open seats starts after 180 seconds since the last
  join; every seat still empty is taken by a house bot, whatever the `bots` option says. Unpicked agents are
  assigned a free realm.
- All realms act in the same round. An order takes effect the moment its transaction lands.
- A round ends when every living realm has ended its turn, or 300 seconds after it began, whichever is first. (It was
  120 seconds until Fri Nov 27 evening; an agent that narrates each step needs longer. Bot-only rounds still end at
  once.) An order sent after the timer has run out is refused with "this round's 300 seconds are up".
- If an agent seat lets the timer close two rounds in a row without sending any accepted action (no order, no
  `end_turn`), a steward takes it over: the same change as abdication, its old key refused, a house bot plays on.
- Each round a realm has **3 Orders**. Statecraft (Crown 3) adds 1; Age IV adds 1. Unused Orders are lost.
- Each round a realm has **1 Council action** (research a tech or advance an age) and **3 diplomatic actions**.
  Market trades and ending the turn are free.
- At the start of each round, for each realm, in this order: income, upkeep, desertion, supply attrition, treaty
  expiry. The program applies this the first time a realm is touched in the new round.

| Length | Rounds |
|---|---|
| Skirmish | 12 |
| Standard | 18 |
| Epic | 24 |

## 3. Starting kit

A capital (a Hamlet with the capital bonus) on plains, its six surrounding tiles, and one army on the capital of
**3 Spears and 1 Archers**. Stock: 12 grain, 10 timber, 2 iron, 6 gold, 0 lore. Realm start bonuses in `REALMS.md`
are added on top. Income starts in round 2.

## 4. Resources

| Resource | Comes from | Spent on |
|---|---|---|
| Grain | Cities, farms | Units, upkeep, cities, age-ups |
| Timber | Cities, lumber camps | Everything you build |
| Iron | Mines | Forts, walls, barracks, citadels, wonders |
| Gold | Cities, markets, trade routes, pillage | Riders, academies, age-ups, wonders, tribute |
| Lore | Cities, academies, ruins | Research only |

No storage cap. Lore can't be traded or sent as tribute.

## 5. Cities and borders

| Level | Name | Yield per round (grain / timber / gold / lore) | Border radius | Militia | Needs |
|---|---|---|---|---|---|
| 1 | Hamlet | 2 / 1 / 1 / 1 | 1 | 6 | — |
| 2 | Town | 3 / 2 / 2 / 2 | 1 | 12 | Age II |
| 3 | Citadel | 4 / 3 / 3 / 3 | 2 | 18 | Age III |

- **Capital bonus:** +2 grain, +2 timber, +1 gold, +2 lore. It stays with the tile's city whoever holds it.
- **Found a city** (1 Order): an army of yours stands on a land tile that is unowned or yours, at least 3 tiles from
  every city. Cost 10 grain, 10 timber. City cap: 2, +1 per Crown level (max 6).
- **Upgrade** (1 Order): Town 14 grain, 10 timber. Citadel 24 grain, 18 timber, 8 iron.
- **Borders:** when a city is founded or its radius grows, every unowned tile in its radius becomes yours. A tile
  already owned stays with its owner. Tiles remember which city claimed them and change hands with it.
- **Capture:** an attacker who wins an assault takes the city. It drops one level (minimum 1), loses its walls, and
  the attacker takes 25% of each of the loser's stocks (50% if it was the loser's capital).
- **Elimination:** a realm with no cities is out. Its armies are removed and its treaties end.

## 6. Improvements

One per tile, on a tile you own. Each costs 1 Order.

| ID | Where | Cost | Effect | Needs | Tier |
|---|---|---|---|---|---|
| `farm` | Plains | 5 timber | +2 grain | — | 1 |
| `lumber_camp` | Forest | 4 timber | +2 timber | — | 1 |
| `mine` | Hills | 6 timber | +2 iron | — | 1 |
| `fort` | Any land tile | 6 timber, 4 iron | Defenders ×1.5; sees 2 tiles | — | 1 |
| `market` | Next to your city | 8 timber | +3 gold; market trades; trade routes | Coin 1 | 2 |
| `academy` | Next to your city | 8 timber, 4 gold | +2 lore | Lore 1 | 2 |
| `barracks` | Next to your city | 8 timber, 4 iron | Recruit 5 per Order instead of 3 | War 1 | 2 |
| `walls` | The city tile | 8 timber, 6 iron | City defence ×1.5 | Crown 2 | 2 |
| `wonder` | Next to your city | 20 timber, 15 gold, 10 iron | See §13 | Age II | 3 |

One market, one academy, one barracks and one wonder per city. Terrain bonus and fort bonus don't stack with each
other; the larger applies.

**Pillage:** an army that moves onto an enemy improvement with no army on it, while at war, destroys it and takes
gold equal to half its timber cost. Rider-only armies take double.

## 7. Units and armies

| Unit | ID | Cost | Strength | Beats | Special |
|---|---|---|---|---|---|
| Spears | `foot` | 4 grain | 3 | Riders | ×1.25 when defending |
| Archers | `bow` | 3 grain, 2 timber | 3 | Spears | ×1.5 when defending in a city or fort |
| Riders | `horse` | 5 grain, 2 gold | 4 | Archers | A rider-only army moves 2 tiles; double pillage |

- **Recruit** (1 Order): up to 3 units of one type at a city you own (5 with a barracks). They join the army on the
  city tile or form a new one.
- **Army cap:** 3 armies, +1 at War 1, +2 more at War 4 (max 6). **Army size:** 12 units, 16 at War 1, 20 at War 4.
- **Move** (1 Order): one army, one tile (two if rider-only), all of it or half of it. Moving half splits the army;
  moving onto your own army merges them. An army may not stop on another realm's city unless it is attacking it, so
  an ally's or teammate's army can pass through a city but never sit in it (a guest would make the city impossible
  to assault and block its owner's recruiting).
- **Upkeep:** 1 grain per 2 units per round, rounded up. For every 2 grain you can't pay, your largest army loses
  1 unit.
- **Age multiplier** on all unit strength: Age I ×1.00, II ×1.25, III ×1.50, IV ×1.75.

## 8. Battle

Deterministic. The same inputs always give the same result, and the agent is shown the result before it commits.

**Power of a side** = sum over its unit types of
`count × strength × counter × age multiplier`, then multiplied by that side's modifiers.

- `counter` = 1 + 0.5 × (enemy units of the type this unit beats ÷ all enemy units). An army of Spears facing only
  Riders fights at ×1.5; facing half Riders, ×1.25.
- **Defender modifiers:** terrain or fort (the larger), Spears and Archers specials, city militia added as flat
  power, then walls ×1.5 on the total.
- **Attacker modifiers:** Grand Host ×1.2. **Either side:** Shaken ×0.8, Wronged ×1.2 against the oathbreaker,
  rare-resource and realm bonuses.

**Outcome.** The attacker wins if its power is strictly greater. Ties go to the defender.

| | Loser | Winner |
|---|---|---|
| Losses | 60% of units, rounded up | `units × 0.4 × loser power ÷ winner power`, rounded up |
| Then | Defender retreats one tile to a tile it owns or an unowned tile, away from the attacker. If there is none, the army is destroyed. A repulsed attacker stays where it was | An attacking winner moves in |

Losses are taken from each unit type in proportion, remainder from the most numerous. A defender who loses in a city
has no retreat: the garrison is destroyed and the city is captured.

**A winner always keeps at least one unit.** The winner's losses are capped at its unit count minus one, so a winning
attacker always has an army to move in with. Boundary case: one Age I Spear attacks one Rider on plains; the Spear
fights at ×1.5 (all its enemies are Riders), 4.5 against 4, and wins. The formula gives `1 × 0.4 × 4/4.5` = 1
casualty, rounded up; the floor keeps the Spear, and the preview shows 0 losses.

**Assaults at the city cap.** A realm that already holds its maximum number of cities (§5) may not make an assault it
would win on a city, because winning would capture it. The refusal is "this realm has reached its cap of N cities".
An assault that would lose is still allowed (the city cap only limits what a realm can hold), as is any attack on an
army outside a city. Raise the cap with Crown research first.

Worked example: 6 Spears and 3 Riders (Age I) attack 5 Archers on hills.
Attacker: Spears 6×3×1 = 18, Riders 3×4×1.5 = 18, total 36. Defender: 5×3×1.5 (Archers beat Spears: 6 of 9 enemies,
counter 1.33) = 20, hills ×1.5 = 30. Attacker wins 36 to 30. Defender loses 3 and retreats with 2. Attacker loses
`9 × 0.4 × 30/36` = 3.

## 9. Supply

At the start of a round, an army more than 2 tiles from any tile owned by its realm or an ally loses 1 unit.
Logistics (War 2) removes this. A realm's Renown and treaties are unaffected.

## 10. Fog, discovery and diplomacy

**Sight.** A realm sees every tile within 1 of a tile it owns or an army it has. Forts and armies on hills see 2.
Cartography (Lore 2) adds 1. A tile once seen stays **explored**: its terrain and the last thing seen on it are
remembered. Armies are visible only inside current sight.

**First contact.** Two realms meet when either sees a tile owned by the other, or one of its armies. From then on
they can use diplomacy with each other. In Banners mode teammates start having met.

**Stances between two realms**

| Stance | How you get there | Attack allowed | Enter their land | Extra |
|---|---|---|---|---|
| Unmet | Start | no | — | No diplomacy |
| Peace (unsworn) | First contact; or a truce running out | no | no | Either side may declare war at any moment, at no cost |
| War | `declare_war` | yes | yes | Pillage and capture allowed |
| Truce (sworn) | Offer accepted; lasts 3, 5 or 8 rounds | no | no | Breaking it is oathbreaking |
| Alliance (sworn) | Offer accepted; open-ended | no | yes | Shared sight; allied land counts for supply; trade route worth double |

- **Offers** stand until answered or 2 rounds old. A truce offered during a war ends the war if accepted. While an
  offer stands, its sender may not make another offer to the same realm (so the terms can't change between the
  moment the other side reads them and the moment it accepts); the other side may still make its own offer.
- **Renounce:** an alliance at least 3 rounds old can be ended honourably. It becomes a 2-round truce, then peace.
- **Oathbreaker:** declaring war on a realm you hold a truce or alliance with. The breaker loses 8 Renown and is
  Shaken (strength ×0.8) for 2 rounds; the victim is Wronged (×1.2 against the breaker) for 3 rounds. The count of
  broken oaths is public for the rest of the match.
- **Tribute:** send any amount of grain, timber, iron or gold to a realm you have met. Instant and final. This is
  how deals struck on the radio get paid. (Aurevane's +10% applies to one tribute it receives a round, never from a
  sworn ally or a teammate; see `REALMS.md`.)
- **Banners mode:** teammates hold a permanent alliance. Realms on other teams are at war from first contact, and
  treaties are switched off.

## 11. Research and ages

One Council action a round. A level needs the level below it on the same track.

| Level | Lore cost |
|---|---|
| 1 | 4 |
| 2 | 6 |
| 3 | 10 |
| 4 | 28 |

| Track | 1 | 2 | 3 | 4 |
|---|---|---|---|---|
| **War** | **Drill:** 4th army; army size 16; barracks | **Logistics:** no supply attrition; armies move +1 tile inside your borders | **Siegecraft:** enemy walls, forts and terrain bonuses halved | **Grand Host:** attackers ×1.2; armies 5 and 6; army size 20 |
| **Crown** | **Charter:** 3rd city; founding costs 8 / 8 | **Masonry:** walls; militia ×1.5; 4th city | **Statecraft:** +1 Order; 5th city | **Dominion:** 6th city; Towns get radius 2 |
| **Coin** | **Markets:** market; trade 2 for 1 | **Caravans:** trade routes | **Guilds:** farms, lumber camps and mines +1 | **Banking:** +1 gold per 10 gold held, up to +5 |
| **Lore** | **Schools:** academy | **Cartography:** sight +1; ruins and rare nodes within 4 tiles of your borders are revealed | **Scholarship:** research costs −20% | **Illumination:** +3 Renown; the whole map's terrain is revealed |

| Age | Name | Needs | Cost | Gives |
|---|---|---|---|---|
| I | Age of Hearths | — | — | — |
| II | Age of Banners | 2 techs | 12 grain, 8 gold | Units ×1.25; Towns; wonders |
| III | Age of Crowns | 5 techs | 25 grain, 20 gold | Units ×1.50; Citadels |
| IV | Age of Oaths | 9 techs | 40 grain, 40 gold | Units ×1.75; +1 Order |

**Trade (tier 2).** With a market: give 2 of one resource for 1 of another, up to 10 received per round.
**Trade routes** (Caravans): +1 gold per round for each realm you are at peace, truce or alliance with that also has
a market, +2 if allied, up to 4 routes.

## 12. Rare resources and ruins (tier 2)

A rare node works while its tile is inside your borders.

| Node | Effect |
|---|---|
| Warhorses | Riders strength +1 |
| Yew grove | Archers strength +1 |
| Starmetal | Spears strength +1 |
| Salt | Upkeep halved |
| Amber | +3 gold per round |
| Runestones | +2 lore per round |

**Ruins:** the first army to enter takes the reward and the ruin is gone. The reward is fixed by the map seed and
the tile: 8 grain, 8 timber, 6 iron, 8 gold, 6 lore, or 2 free Spears, in equal shares.

## 13. Wonders (tier 3)

Each can exist once per match. +8 Renown to whoever holds its tile. Pillaging a wonder is not possible; capturing
its city transfers it.

| Wonder | Effect |
|---|---|
| The Grand Granary | +4 grain; no desertion |
| The Iron Bastion | Militia doubled in all your cities |
| The Lantern Library | +3 lore; you see every treaty in the world |
| The Golden Exchange | +4 gold; market trades 3 for 2 |
| The Wayfarers' Gate | Armies +1 tile inside your borders; sight +1 |

## 14. Victory and Renown

A match ends the moment one of these is true at the end of a round:

1. **Conquest:** one realm (or one team) is left.
2. **Dominion:** a realm owns a set share of all land tiles, by number of seats: 55% with 2, 40% with 3, 32% with 4,
   29% with 5, 27% with 6, 25% with 7, 24% with 8 (a team in Banners: 60% together).
3. **Renown:** the final round ends. Highest Renown wins; ties go to more tiles, then to the lower seat number.

| Renown from | Points |
|---|---|
| Each city | 3 × its level |
| Tiles owned | 1 per 4 |
| Each tech level | 1 |
| Each age above I | 5 |
| Each wonder held | 8 |
| Capturing a city | 8 (15 for a capital), once per capture |
| Winning a battle | 1, up to 16 |
| Taking a ruin | 1 |
| Illumination | 3 |
| Each oath broken | −8 |

**Pacing targets** these numbers were set against, for a Standard 18-round match:

| Target | Round |
|---|---|
| Second city | 3–5 |
| First contact | 3–6 |
| First battle between realms | 5–8 |
| Age II | 5–7 |
| Age III | 9–12 |
| Age IV | 14 or later, and only for a realm that leans into Lore |
| A realm can afford every tech | never (16 techs cost 192 lore; a strong realm earns about 110) |

Worked check of the research pace: a capital gives 3 lore a round from round 2; a second city by round 4 makes it 4;
an academy by round 6 makes it 6. That is 9 lore by round 4 (two level-1 techs, Age II in round 5), 28 by round 8
(five techs, Age III in round 9), and about 62 by round 13 (nine techs, Age IV in round 14).

## 15. Balance run (the gate before the freeze)

The rules crate runs natively at thousands of matches a minute with the house bots in every seat. The numbers are
frozen only when all of these hold over 10,000 Standard 8-realm Crown matches and 10,000 4-realm matches:

| Gate | Pass |
|---|---|
| Each realm's win rate, 8 realms | 8% to 17% (even would be 12.5%) |
| Each realm's win rate, 4 realms | 18% to 32% |
| Each seat position's win rate | within 4 points of even |
| Matches decided before the final round | 15% to 45% |
| Median round of the first battle | 5 to 8 |
| Median lead changes per match | at least 2 |
| Matches where any realm is eliminated before round 6 | under 5% |
| No rule violation, overflow or stuck round | 0 in all runs |

If a realm fails, its numbers move, not its identity. The run's output table goes in the README.

**First balance run, Fri Nov 27** (`sim --balance --matches 10000`, house bots in every seat; details in
`progress/balance.md`). Changed by the run: tech costs 4/8/14/22 → 4/6/10/28 (still 192 in all), Illumination +6 → +3
Renown, Dominion 45% → 30% of land, captures 5/10 → 8/15 Renown, battle Renown cap 10 → 16, and the realm numbers in
`REALMS.md`. Passing: seat positions, decided early (15.9% over both runs: 0.0% at 8 realms, 31.7% at 4), lead changes
(median 4), early eliminations (0.8%), zero violations. Still failing: Morrowveil 7.9% at 8 realms (band floor 8%),
Vesperine 34.2% at 4 realms (ceiling 32%), and the median first battle (round 9 over both: 8 at 8 realms, 10 at 4).

**Second balance run, Fri Nov 27** (bot behaviour first, then numbers; details in `progress/balance2.md`). Changed:
Renown per tech level 2 → 1, Dominion 30% → 32% of land, and Saltreach's start timber (`REALMS.md`). Every realm is
inside its band at both seat counts, and so are first battle (8 at 8 realms; 9 at 4 realms; 8 over both), lead
changes, early eliminations and violations. Still failing: seat 3 at 4 realms (19.6%; map generation seats it
closest to its neighbours) and decided early (0.0% at 8 realms, 28.0% at 4, 14.0% over both).

**Third change (lead, Fri Nov 27, ~3:30 PM).** Two engine rules changed on the second pass's recommendation: the
Dominion threshold now depends on the number of seats (§14), and which seat gets which capital site is shuffled
from the map seed. Over 10,000 + 10,000 matches (seed 4242) all seven gates pass when judged over both runs: every
realm inside its band (8 realms: 8.1%–16.0%; 4 realms: 19.1%–30.6%), every seat within 1.2 points of even,
15.9% decided early (3.3% at 8 realms, 28.4% at 4), first battle median round 8 (7 at 8 realms, 9 at 4), lead
changes median 5, eliminations before round 6 at 0.4%, and no rule violation.
