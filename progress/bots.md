# House bots (`crates/bots`) and the strings table (`crates/strings`)

Written Fri Nov 27 by the bots/sim/wasm package. Nothing committed; the lead commits.

## What works

- `bots::plan_turn(state, seat, now, &mut [Order; 12]) -> usize`. It returns the seat's whole turn. The last order
  is always `Order::EndTurn`. The planner copies the state into a private box and applies each chosen order with
  `engine::apply` before it picks the next, so the emitted sequence is legal when replayed in order on the real
  state. It is a pure function of the state: ties are broken by a hash of `header.seed`, the round and the seat.
- Turn shape: diplomacy (answers, at most one declaration, proposals, rare tribute; nothing in Banners) →
  the Chancellor's betrayal check → Council → market trade → Orders one at a time → trade again → any Orders that
  trade made possible → Council again if still unused → `EndTurn`.
- Orders are chosen by score from these candidates:
  - **found_city**: whenever an army stands on a good site.
  - **upgrade_city**.
  - **build**: farm, lumber camp and mine are valued by the yield at the current worth of each resource. The
    districts (academy, market, barracks), walls, forts and wonders are added on top.
  - **recruit**: garrisons that hold up against the visible threat, plus a field army whose size depends on
    temperament. Never recruits into a grain deficit unless a city is threatened.
  - **moves**: each army commits to one goal: defend, settle, war (only when massed: 5 units, or 3 riders),
    gather, ruin, or explore. It then steps along a breadth-first distance field toward that goal. Before this
    commitment, armies stepped back and forth between two goals.
  - **attacks**: only when `battle_preview` says the attack wins. Pillage of holdings.
- Temperaments (REALMS.md §3):
  - **Warden**: truces with everyone, walls and forts. Declares war only when far ahead (round 8+, 1.4× the next
    realm's Renown).
  - **Reaver**: field army of 2 units per round from round 3. Declares on the nearest weak neighbour from round 3
    with 5+ units. Pounces on a visible army of a realm at peace that it outmatches 1.3:1. Accepts a truce only
    when losing or when paid tribute.
  - **Chancellor**: weights research toward Lore and Coin. Offers an alliance to the second-strongest realm and
    refuses truces from the leader. In the last three rounds it breaks one oath, if a simulated strike on a sworn
    partner captures a city and leaves it leading on Renown.
- Realm awareness:
  - Ashkar: Windriders, raiding, barracks.
  - Thistlemere and Vesperine: archer uniques.
  - Dunmarrow: hill forts, walls, Holdguard.
  - Halloway: farms, upgrades, Levy.
  - Aurevane: markets, Free Blades paid in gold, and trading its surplus gold.
  - Saltreach: values coastal sites but never ends a move on water. Earlier, its armies disbanded at sea.
  - Morrowveil: Veilblades, but saves gold for its next age first.
- All three temperaments: research every round they can afford it, advance ages with a grain buffer, keep grain
  income non-negative, respect city, army and size caps, and push for Dominion or war when far ahead.
- `bots::counsel(state, seat, &mut Vec<String>)` (default `std` feature). It gives up to three sentences built from
  the same heuristics:
  - the threat: the nearest hostile army, the war, or the leader;
  - the opportunity: a winning attack, a holding to burn, the nearest ruin, or a city site;
  - the nearest goal: an age you can enter or are short for, or the next research.
- `bots::names`: tile IDs (`H7` ↔ index) and stable city names. A capital takes its realm's first name. Any other
  city takes the next name of the realm whose starting capital is nearest its tile, in founding order, so names
  never change on capture.
- `crates/strings` is the one strings table shared by bots and wasm:
  - realm names, epithets, colours, emblems, unique units and powers;
  - eight city names per realm, capital first;
  - unit, tech (ID, name, effect), age, improvement, terrain, feature and wonder names;
  - stance, phase, victory and temperament IDs.
- `bots::explain(state, seat, now)` gives a one-line trace of goals and the top candidates, used by `sim --trace`.

## Tests (all pass)

```
cargo test -p strings -p bots --release
  strings: tables_are_complete, city_names_are_unique              2 passed
  bots unit: names::tile_ids_round_trip (every tile on 19×15, bad ids) 1 passed
  bots tests/play.rs                                                 4 passed (0.95 s)
    bot_orders_are_legal_in_sequence   12 seeds × 2–8 seats × all three lengths: every order passes
                                       engine::check when applied in sequence (0 rejected); in rounds 1–6 no
                                       seat ends its turn with Orders left while a farm/lumber camp/mine is legal
    banners_matches_finish             6 seeds × teams 2/3/4 layouts finish with 0 rejected orders
    plan_turn_is_deterministic         same state → same orders
    counsel_gives_up_to_three_sentences
cargo clippy -p strings -p bots -p sim -p wasm --all-targets -- -D warnings   clean
```

The sim run also checks legality at scale: 20,000 matches applied every bot order without one rejection (see
`progress/balance.md`).

## Known limits

- **The Reaver is weak**: 2.1% of wins at 8 realms and 9.1% at 4, against 17–34% for the other temperaments. City
  defence (militia, garrisons, archers at ×1.5 in cities) beats armies that have to walk in. Reavers win battles
  and Renown from them, but fall behind on economy. It is the main source of battles, so making it stronger needs
  number changes for offence (see the zero-unit engine bug in `progress/balance.md`).
- **Information**: bots respect fog for armies (sight and concealment) and for cities and improvements (last seen).
  Two exceptions:
  - To find a war target when no enemy city or holding is in view, a bot reads the current owner of tiles it has
    explored.
  - An unseen garrison is estimated at 12 power.
- **Not used deliberately**: trade routes, Saltreach water movement, tribute beyond the rare "pay for a truce", and
  team coordination in Banners (the stances are fixed and the bots simply fight enemies).
- **Contract deviation**: CONTRACT §7 says the strings table lives in `crates/wasm`. It lives in `crates/strings`
  instead, so the bots' counsel can use the same names. The wasm crate depends on it and nothing is duplicated.
