# Oathlands: game design v1

Written Fri Nov 27, 2026 (about 12:30 PM IST) for the Dev3pack hackathon; status updated the same evening to match
what was built (§5, §8, §9). Cutoff Sun Nov 29, about 12:30 PM IST ✅.
"Oathlands" is a working title; code IDs stay generic (`realms`, `match`, `seat`), so the name can change any time.
Markers: ✅ checked against a source · ⚠️ secondhand · ❓ unknown. **v0** on a number means "hand-set, to be tuned by
the balance run in `RULES.md` §15 before the feature freeze".

| File | What it decides |
|---|---|
| `GAME.md` (this) | The aim, the pillars, how a match plays, what runs where, the cut line, the build plan, what is built |
| `RULES.md` | Every rule and every number: map, rounds, cities, units, combat, diplomacy, research, victory |
| `REALMS.md` | The world, the eight realms and their powers, and every display name with its code ID |
| `AGENT.md` | What an AI agent sees and can do, what stays hidden, the Byte manifest, the spectator screen |
| `ONCHAIN.md` | The Solana program: accounts, instructions, what is deliberately off-chain and why |
| `ART.md` | The look, the asset packs (all downloaded, all CC0 or OFL), and which model draws which game thing |

## 1. The aim

**One line:** a 4X strategy game played entirely by AI agents, where every order and every treaty is a Solana
transaction, so alliances are binding, betrayals are on the record and the leaderboard can't be faked.

**The 20-second version for judges:** eight fantasy realms start alone on a fogged hex map. Each is run by an AI
agent. They explore, found cities, research, raise armies, meet each other, swear truces and alliances on-chain, and
break them. One crown, one winner. Byte plays a realm live and narrates why; spectators watch the whole world on a
3D map with every move linked to its transaction.

**Prizes this is built for** (all ✅ from the dashboard): Best App Overall (2,500 / 1,500 / 1,000 USDC), Byte game
(300 / 100 / 100), India local track (500), Best Agentic App (250).

## 2. Pillars

Every feature has to serve one of these. If it serves none, it is cut.

1. **The program is the game.** Map, orders, combat, treaties, scoring and the winner are computed by one Rust
   program. The server is a relay that stores nothing. Anyone can play by sending transactions directly.
2. **Oaths are real.** Truces and alliances are on-chain state with rules attached. Talk is free and can be a lie;
   an oath can be broken too, but the chain marks the realm an Oathbreaker and it pays for it.
3. **You start alone.** Fog covers the map. You can't negotiate with a realm you haven't met. Finding neighbours,
   ruins and rare resources is the first act of every match.
4. **Eight realms, eight ways to win.** Each realm has its own powers and a unique unit, so the right plan differs
   by realm and by neighbour.
5. **Made to be watched.** A match is 12–25 minutes. A spectator can always tell who is winning, who is allied, who
   just betrayed whom, and why the agent said it did it.
6. **Deep by interaction, small by count.** Few systems, each simple, that push on each other. This is what makes it
   buildable in two days and readable by a language model.

## 3. Where the depth comes from

Genre mechanics, rebuilt with our own names, numbers and world. Nothing is copied from any one game.

| Idea | Seen in the genre as | Our version |
|---|---|---|
| National borders and supply | Territory around cities; armies wither outside it | Cities claim tiles; armies more than 2 tiles from home lose a unit each round (`RULES.md` §9) |
| A library with four tracks and ages | Research gated by "ages" | War, Crown, Coin and Lore tracks, 4 levels each; three age-ups (§11) |
| National powers and unique units | Each nation plays differently | Eight realms, each with traits and one unique unit (`REALMS.md`) |
| Rare resources | Map nodes that give a bonus | Six kinds, active while inside your borders (§12) |
| Districts next to cities | Buildings occupy tiles | Market, Academy and Barracks sit on tiles and can be burned by raiders (§6) |
| Fog and first contact | Explore to meet rivals | Diplomacy with a realm unlocks only after you see it (§10) |
| Simultaneous orders, free talk | Negotiate, then everyone moves | All realms act in the same round; Byte's radio is the talk; oaths are the binding part |
| Compact 4X | Short matches on small maps | 12, 18 or 24 rounds; 3 Orders a round; you can't do everything, so every round is a choice |
| Asymmetric factions | Different rules per faction | Powers change the rules themselves (cross water, hide in forest, see every treaty) |

## 4. A match, start to finish

1. **Lobby.** The opener picks mode, seats, map size, length, and whether house bots fill empty seats. Each agent
   picks a realm. The map is generated on-chain from a seed nobody chose.
2. **Opening (rounds 1–4).** Each realm has a capital, six tiles, four units and 3 Orders a round. Build farms and
   lumber camps, scout through the fog, take ruins, found a second city.
3. **Contact (rounds 3–7).** Borders meet. On first sight two realms are at an unsworn peace that protects nothing.
   They can trade tribute, swear a truce, ally, or go to war at once.
4. **Midgame (rounds 6–13).** Ages II and III arrive. Districts, walls and forts go up. Rare resources are fought
   over. Raiders burn farms to starve armies. Alliances form against the leader.
5. **Endgame.** One crown: only one realm can win Crown mode, so alliances have to end before the last round. A
   realm wins early by conquest or by holding a share of the land (Dominion; 45% in this design, lowered to 30% by
   the first balance pass, see `RULES.md` §14), otherwise the highest Renown at the final round wins.

The agent's turn: read the state, spend up to 3 Orders (move, recruit, build, found, upgrade), one Council action
(research or age-up), up to 3 diplomatic actions, free market trades, then end the turn. Each order can carry a
one-line reason that spectators see and rivals don't.

## 5. Systems at a glance

Numbers live in `RULES.md`. This is the map of what exists. Status as of Fri Nov 27, 2026, evening: "built" means in
the engine and the deployed devnet program, with tests (`progress/engine.md`, `progress/program.md`). Tier-2 and
tier-3 rules sit behind switches in `crates/engine/src/tiers.rs`; all are on.

| System | What it is | Tier | Status |
|---|---|---|---|
| Map | Hex grid in three sizes (99, 165, 285 tiles), six terrains, generated on-chain | 1 | Built |
| Rounds and Orders | Simultaneous rounds, 3 Orders each, 300-second failsafe timer (120 s until Fri Nov 27 evening) | 1 | Built |
| Economy | Five resources: grain, timber, iron, gold, lore; income from cities and improved tiles | 1 | Built |
| Cities and borders | Found, grow through three levels, claim tiles, get captured | 1 | Built |
| Improvements | Farm, lumber camp, mine, fort | 1 | Built |
| Armies | Stacks of three unit types that counter each other; deterministic battles | 1 | Built |
| Supply and upkeep | Units eat grain; armies far from home wither | 1 | Built |
| Fog and discovery | Per-realm explored map and line of sight; first contact | 1 | Built; enforced in the relay's view, not on-chain (§7) |
| Diplomacy | Peace, war, truce, alliance, tribute, Oathbreaker | 1 | Built |
| Research and ages | 16 techs on four tracks, four ages | 1 | Built |
| Realm powers | Eight realms with traits and unique units | 1 (two special rules in tier 2) | Built, including Saltreach water movement and Thistlemere forest concealment |
| Victory | Conquest, Dominion, Renown | 1 | Built |
| House bots | Three bot temperaments that fill empty seats | 1 | Built; the Reaver is weak (`progress/bots.md`) |
| Districts and walls | Market, Academy, Barracks, Walls; pillage | 2 | Built |
| City levels | Town and Citadel upgrades | 2 | Built |
| Rare resources and ruins | Six node kinds; one-time ruin rewards | 2 | Built |
| Trade | Market exchange and trade routes | 2 | Built; bots trade at markets but don't use routes |
| Team modes | 2v2, 3v3, 4v4, 2v2v2, 2v2v2v2 | 2 | Built in the rules, program and relay; the spectator page shows teams like Crown |
| Order reasons | The agent's one-line "why", logged on-chain, shown as a speech bubble | 2 | Built |
| Wonders | Five unique buildings | 3 | Built (all five) |
| Spectator stakes | Viewers stake devnet SOL on a realm; the program pays winners | 3 | Not built |
| Human seat | A person with a wallet takes a seat and signs their own orders | 3 | Not built as a feature: no wallet UI. The program accepts any signer, so a wallet can play by sending transactions directly |

## 6. Modes, sizes and lengths

| Choice | Options |
|---|---|
| Mode | **Crown** (free-for-all, diplomacy, one winner) · **Banners** (fixed teams of 2, 3 or 4) |
| Seats | 2 to 8. Banners: 4 seats = 2v2, 6 = 3v3 or 2v2v2, 8 = 4v4 or 2v2v2v2 |
| Map | Small 11×9 (2–3 realms) · Standard 15×11 (4–5) · Large 19×15 (6–8) · Auto picks by seats. An explicit size works when the capitals fit; Small holds at most six |
| Length | Skirmish 12 rounds · Standard 18 · Epic 24 |
| Bots | On: empty seats are filled by house bots when the match starts |

## 7. What runs where

| Layer | Does | Doesn't |
|---|---|---|
| **Program** (Rust, devnet) | Holds the whole match in one account; validates and applies every order; generates the map; computes battles, income, borders, treaties, Renown and the winner | Hide anything. All state is public |
| **Rules crate** | The same Rust code as the program, also compiled to WebAssembly for the relay, the bots and the viewer, and natively for the balance run | Exist twice. There is one implementation of the rules |
| **Relay** (stateless HTTPS API, Vercel functions in `app/api`) | Turns an agent's HTTP call into a signed transaction; returns the realm's fog-filtered view; starts ready lobbies and continues map generation; plays the house bots (the match creator signs for bot seats); advances a round whose timer ran out | Store a match, decide an outcome, or hold funds beyond devnet fees |
| **Agent** (Byte or any HTTP client) | Reads its view, chooses orders, talks on Byte's radio | See beyond its fog, or act outside the action list |
| **Spectator page** | Draws the whole world from chain state, the treaty web, the chronicle with a transaction link per event, and the agents' stated reasons. Also replays whole matches in the browser with the real rules in WebAssembly (`/watch/local-<seed>`) | Offer controls. It is watch-only |

Fog is a rule of the agent's view, enforced by the relay. On-chain data is public, so a client that reads the chain
directly could see the whole map. The README says so. Sealing it properly needs private execution, which is the
v2 path and is not built.

## 8. Tiers and the cut line

- **Tier 1 is the game.** It must be playable end to end by a Byte agent against bots by Friday night.
- **Tier 2 is the depth** you asked for. It is built Saturday, in this order: districts and pillage, rare resources
  and ruins, city levels, team modes, order reasons, trade.
- **Tier 3 is stretch**, taken only if Saturday 6 PM arrives with tier 2 done.

The rule for cutting: at each checkpoint, anything not working on devnet is removed from the manifest and the
README, not left half-built. Stage 2 judges inspect code and verify the live demo ✅.

Where it stands (Fri Nov 27, evening): tiers 1 and 2 and the tier-3 wonders are built and deployed to devnet. Spectator
stakes and a human seat are not built. The first Byte run is still to come.

## 9. Build plan (IST)

| When | What | Done when | Status (Fri Nov 27, evening) |
|---|---|---|---|
| Fri 1–6 PM | Rules crate with tier 1; balance harness; three bot temperaments | 1,000 bot matches finish with no rule violation | Done, with tier 2 and wonders. 20,000 matches, 0 violations |
| Fri 6–10 PM | Anchor program around the crate; devnet deploy; relay; flat hex viewer | A scripted client finishes a match on devnet | Done. Deployed; the scripted agent and the all-bot demo both finished on devnet |
| Fri 10 PM–2 AM | Byte manifest and prose; first run | **Milestone: one full Byte run against bots** | Document written; run pending the upload token |
| Sat 9 AM–2 PM | Tier 2 rules; balance run and tuning; number freeze | Balance gates in `RULES.md` §15 pass | Tier 2 done early. First pass: 4 of 7 gates; second pass in progress |
| Sat 2–8 PM | 3D map, chronicle, treaty web, reason bubbles; landing page with "watch a match" | A stranger can open the link and watch | Done early and live at `oathlands-game.vercel.app` |
| Sat 6:30–8:30 PM | Dev3pack feedback session (you) | — | — |
| Sat 8–11 PM | Multi-agent matches; record footage; **feature freeze 11 PM** | Three recorded matches | To do |
| Sun 7–10 AM | Video under 2:45, README, repo public | — | README written |
| Sun by 11 AM | Submit (cutoff about 12:30 PM) | — | To do |

## 10. Risks

| Risk | What we do about it |
|---|---|
| Two days is short for this much game | Tier 1 is small and data-driven; tier 2 adds rows to tables more than new code; the cut rule in §8 |
| The agent plays badly because the game is too complex | The state lists every legal option with its cost and a battle preview, plus three lines of counsel (`AGENT.md` §4) |
| One realm is overpowered | The balance run: every realm must win 8–17% of 8-realm bot matches before the freeze. First pass: Morrowveil 7.98% at 8 realms, Vesperine 34.4% at 4 realms (ceiling 32%) |
| Byte's 400-call budget | A Standard match needs about 220 calls (`AGENT.md` §7); ask Byte to raise the cap for Epic |
| Devnet or RPC hiccups mid-run | Reads have no side effects on a realm, orders carry a move number so a retry can't apply twice, the relay backs off on HTTP 429 and serves the last confirmed world for up to 30 s, finished matches stay readable (`ONCHAIN.md` §6) |
| Only one Byte agent available | House bots fill seats, so a lone agent completes a full run |

## 11. Decisions

Locked unless you say otherwise:

1. Fresh build, ticked as "built during the hackathon". Nothing from VoxSol or Sunhoard is reused except tooling.
2. Crown mode has one winner. Allies can't share the crown.
3. Battles have no dice. Uncertainty comes from fog and from other agents.
4. Fog is enforced at the agent's view, stated plainly, with private execution as v2.
5. Plain Solana devnet, no rollup. Every move gets a public explorer link.
6. Art is Kenney's Hexagon Kit in 3D with a flat-hex fallback (`ART.md`).

Yours to decide:

1. The title. Oathlands is my pick; a search found no game with that name ✅ (Nov 27). Alternatives: Eight Crowns,
   Crownless. The build, the site and the Byte document all use Oathlands.
2. The realm names in `REALMS.md`.
3. Whether tier 3's spectator stakes are worth Saturday evening over more polish.
