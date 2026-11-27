# Oathlands engine handoff

The engine implements tier 1 and tier 2 rules and all five tier 3 wonders. The switches are in `crates/engine/src/tiers.rs` and the balance tables are in `crates/engine/src/data.rs`. The default crate is `no_std` with bytemuck as its only dependency. The `alloc` and `std` features expose an aligned zeroed box for off-chain account decoding.

## Account layout

`MatchState` is **5,968 bytes**, aligned to 8 bytes. The byte slice begins immediately after the Anchor discriminator. Size assertions and bytemuck derives check the layout in both 32-bit and 64-bit builds.

| Struct or section | Offset in state | Bytes | Fields in declaration order |
|---|---:|---:|---|
| Header | 0 | 200 | `round_started_at`, `last_join_at`, `seed`, `creator`, `event_seq`, `gen_cursor`, `land_tiles`, `gen_capitals`, `wonder_tiles`, `ruin_tiles`, `wonder_seen_by`, `ruin_seen_by`, `ruin_gone_by`, `version`, `phase`, `mode`, `team_size`, `seats_total`, `agents_required`, `bots_fill`, `map_size`, `cols`, `rows`, `rounds_total`, `round`, `winner_seat`, `winner_team`, `victory_kind`, `_pad[2]` |
| Seat × 8 | 200 | 512 | `authority[32]`, `callsign[24]`, `realm`, `team`, `kind`, `status`, `temperament`, `_pad[3]` |
| RealmState × 8 | 712 | 480 | `stock[5]` (u32), `move_counter` (u32), `capture_renown`, `ruins_taken`, `oath_penalty`, `oaths_broken` (u16), `techs[4]`, `wronged_until[8]`, `age`, `orders_left`, `council_used`, `diplomacy_left`, `ended`, `shaken_until`, `traded_in`, `node_mask`, `wonder_mask`, `_pad[3]`, `battles_won` (u16), `_pad_end[2]` |
| Stance × 64 | 1192 | 384 | `kind`, `since_round`, `ends_round`, `offer_kind`, `offer_rounds`, `offer_expires_round`. Only the offer fields are directional. |
| City × 48 | 1576 | 768 | `tile` (u16), `owner`, `level`, `capital`, `walls`, `last_seen[8]`, `_pad[2]`. Each sighting packs owner, level and walls into a byte. |
| Army × 48 | 2344 | 384 | `tile` (u16), `owner`, `units[3]`, `water_since`, `_pad[1]` |
| Tile × 285 | 2728 | 2850 | `terrain`, `owner`, `city`, `claim`, `improvement`, `feature`, `explored_by`, `last_improvement[3]`. The city at the center and the city that holds a border claim are explicit. Districts use the tile's claim for their city. |
| `_pad_before_chronicle` | 5578 | 2 | Explicit chronicle alignment |
| Event × 32 | 5580 | 384 | `seq` (u32), `round`, `seat`, `kind`, `other`, `tile` (u16), `a` (u16) |
| `_pad_end` | 5964 | 4 | Explicit account alignment |

Unoccupied IDs use `NONE` (255). Unset tile positions use `NO_TILE` (65535). Positions in the header for capitals, wonders and ruins are u16. The tile array uses row-major positions and its entries beyond the configured map dimensions are unused. Values of `Tile.feature` are temporarily used for terrain sampling during generation. Read the fully initialized map once the phase reaches `PLAYING`.

## Public API

The crate root exports every signature in contract section 3 with its declared parameters and return type.

```rust
init(&mut MatchState, Config, [u8; 32], i64) -> Result<(), RuleError>
join(&mut MatchState, [u8; 32], &[u8], i64) -> Result<u8, RuleError>
pick_realm(&mut MatchState, u8, u8) -> Result<(), RuleError>
can_start(&MatchState, i64) -> bool
start(&mut MatchState, [u8; 32], i64) -> Result<(), RuleError>
generate_map_step(&mut MatchState, i64) -> Result<bool, RuleError>
apply(&mut MatchState, u8, Order, i64) -> Result<Event, RuleError>
round_ready(&MatchState, i64) -> bool
advance_round(&mut MatchState, i64) -> Result<(), RuleError>
renown(&MatchState, u8) -> i32
income(&MatchState, u8) -> [i32; 5]
sight(&MatchState, u8) -> TileSet
battle_preview(&MatchState, u8, u16) -> Option<Preview>
move_kind(&MatchState, u8, u16) -> Result<MoveKind, RuleError>
check(&MatchState, u8, &Order, i64) -> Result<(), RuleError>
is_concealed(&MatchState, u8 /* army */, u8 /* viewer */) -> bool
bytes(&MatchState) -> &[u8]
from_bytes_mut(&mut [u8]) -> Result<&mut MatchState, bytemuck::PodCastError>
boxed_zeroed() -> Box<MatchState> // alloc or std
```

- `MoveKind` has `Move`, `Explore`, `Merge`, `Attack` and `Pillage`. `Preview` includes both integer and milli-unit power, casualties, remaining units, retreat and any ruin loot. `battle::battle_preview_half` uses the half-move validator.
- `sight` is current line of sight. `sight::terrain_known`, `feature_known`, `last_seen_city`, `last_seen_improvement` and `last_seen_feature` support fogged views. The realm visibility helpers cover treaty and offer access, met stock and army-size access, and initial capital bearings. The initial positions are in `header.gen_capitals`.
- `orders` exposes caps, recruit limits and build costs. `round` exposes upkeep and supply. `research` exposes the next tech cost and age requirements. `map::hex` exposes distance and the six neighbors.
- Chronicle sequence starts at 1 and uses slot `(seq - 1) % CHRONICLE_LEN`. Kinds 0–25 follow contract order. Kind 26 is `TURN_ENDED` so the accepted EndTurn always returns its own event even when it also advances the round. Battle events pack attacker losses in the low byte of `a` and defender losses in the high byte. Supplemental events have their own sequence and all state events share one ring.

## Rule decisions

- Automatic maps follow the seat brackets in RULES. Explicit map choices work whenever the capital spacing fits. The 11 × 9 map can hold at most six capitals at distance six. Requests for seven or eight on that map return `MapCapacity`. Banners requires equal teams of two, three or four and at least two teams.
- Farthest-point placement tries interior jittered candidates first and falls back to seeded seat permutations of a valid layout if the search runs out of candidates. Edge capitals in those explicit oversized configurations shape only existing neighbors. Terrain is ranked against the target percentiles before capital and connectivity edits. If feature placement runs short of eligible land, it converts an eligible blocker to wastes.
- Joining with the same authority returns its original seat. All-bot games start with zero required agents. Crown has no team assignment. Banners fills teams round-robin and assigns every bot a seeded temperament without running bot policy.
- An army with a multi-tile move needs a path through passable and permitted tiles. It cannot pass through other armies or hostile cities. Logistics and the Gate increase range on paths entirely in owned land. Half-moves use the lower half of a unit count and the same proportional allocation as losses.
- Founding and capturing enforce the city cap. An assault that would take a city at cap returns `CityCap` before spending the order. Capture transfers all original claims even if the city's new level would claim a smaller radius. A realm that loses its last city is eliminated immediately and the next round boundary settles victory.
- For battle, terrain and fort strength use the larger bonus, militia is flat before walls, and Siegecraft halves the bonus above baseline. Forest attackers use the tile they start on. Retreat chooses the lowest available tile index strictly farther from the attacker. Any retreat or advance onto an unclaimed ruin takes it and the preview includes any unit reward.
- A district must be adjacent to its claiming city. Wonders are selected in table order among the five unbuilt wonders because `Build` carries a generic wonder ID. Pillage uses the listed timber cost and rounds down after applying mounted and realm multipliers. Ashkar riders take 10 gold from a farm.
- Each rare-node type grants one benefit per realm even when several copies are held. Salt divides the upkeep cost for each resource again and rounds up. Aurevane tracks grain upkeep and gold upkeep separately, and desertion uses the combined shortfall. Banking uses the stock immediately before income.
- Saltreach traversal only uses water adjacent to land. An army may stay aboard into the following round, then disbands at the next boundary if still aboard. Swapping between water tiles or merging at sea preserves the oldest water timer.
- Peace declarations of war cost no diplomatic action per RULES §10. Sworn declarations, offers, replies, renunciation and tribute use diplomatic actions. An alliance offer has duration zero. A new offer replaces the previous outgoing offer to that seat. A stance change clears offers between the pair. Treaty timers are exclusive and expire after the new round's income and supply work.
- Market `amount` is the amount received. Lore is excluded and the cap of 10 is shared across trades. The Exchange charges the rounded-up 3:2 rate. Route capacity is spent on allied partners first.
- A round's budgets refresh at its start. Council and diplomacy can still be used when Orders run out, until an explicit EndTurn or the timer closes the round. The relay can decide when to issue EndTurn automatically. Conquest and Dominion are evaluated before starting another round. Dominion counts land claims. Renown uses all claimed tiles and Banners aggregates living teammates' scores. Team winners set `winner_team` and the event identifies the lowest living seat of that team.
- The research pacing paragraph lists 28 lore by round 8. Paying income from round 2 and using the listed second-city and academy rounds gives 32 lore by round 8 and 62 by round 13. The engine uses the per-round yields and listed tech costs, including the 192-lore total before discounts.

## Verification

The mandated workspace manifest includes `programs/*`. The program directory was empty at handoff, so Cargo exited 101 before compiling for both root commands.

```sh
cargo build -p engine --release
cargo test -p engine
```

Both commands ended with `failed to read …/game/programs/*/Cargo.toml` and `No such file or directory (os error 2)`. A temporary standalone manifest pointed at the actual engine source and test files and used the same release overflow checks.

| Command | Final result |
|---|---|
| `cargo +1.89.0 build -p engine --release --manifest-path /tmp/oathlands-engine.1cUb3K/Cargo.toml` | Passed. Release build finished in 0.37s. |
| `cargo +1.89.0 test -p engine --manifest-path /tmp/oathlands-engine.1cUb3K/Cargo.toml` | 28 passed, 0 failed. The soak suite finished in 1.57s. |
| `cargo +1.89.0 test -p engine --all-features --manifest-path /tmp/oathlands-engine.1cUb3K/Cargo.toml` | 29 passed, 0 failed. The soak suite finished in 1.50s. |
| `cargo +1.89.0 build --manifest-path /tmp/oathlands-engine.1cUb3K/Cargo.toml --target wasm32-unknown-unknown --release --features alloc` | Passed in 0.32s. |
| `cargo +1.89.0-sbpf-solana-v1.52 build --manifest-path /tmp/oathlands-engine.1cUb3K/Cargo.toml --target sbpf-solana-solana --release` | Passed in 0.78s. |
| `cargo +1.89.0 clippy --manifest-path /tmp/oathlands-engine.1cUb3K/Cargo.toml --all-targets --all-features -- -D warnings` | Passed in 0.26s. |
| `cargo +1.89.0 test --offline --manifest-path /tmp/oathlands-tiers.1fEUkG/Cargo.toml --lib` | Compiled a scratch copy with every tier switch off and passed the core battle unit test. |

Each soak run played 128 matches across four seeds, all map sizes, all supported seat and team layouts, and all three round lengths. It also replayed one scenario twice and compared the complete state bytes. The test checks over 50,000 order attempts, compares `check` to applying on an aligned clone, and checks the failed state bytes and game invariants after every attempt.

## Integration status

The on-chain instruction and view wrappers, bots, and the 20,000-match balance gate belong to other packages. The engine was compiled for SBF. A real transaction compute-unit measurement still needs the program wrapper.
