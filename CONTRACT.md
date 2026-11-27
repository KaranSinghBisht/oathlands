# Build contract

The interfaces every part of the build codes against. `docs/RULES.md` holds the rules and numbers; this file holds
shapes and signatures. If this file and a doc disagree about a shape, this file wins. If you need to change a shape,
change it here in the same edit and say so in your progress file.

## 0. Corrections to the design docs (re-check, Fri Nov 27)

These replace what `docs/ONCHAIN.md` and `docs/RULES.md` say:

1. **No lazy per-realm tick.** All round work (income, upkeep, desertion, supply attrition, treaty and offer expiry,
   timers, victory check) happens for every realm inside `advance_round`, in one pass. `end_turn` by the last living
   realm advances the round in the same call.
2. **Leaving closed borders.** An army may not *enter* a tile owned by a realm it is at peace or truce with, unless
   it is already standing on a tile owned by that realm (so it can always walk out).
3. **Lobby flow.** `start` (one HTTP call) creates or joins a match and returns `phase: "lobby"`. The match starts
   when the required number of agent seats are taken and either all of them have picked a realm or 20 seconds have
   passed since the last join. Starting fills bots, assigns unpicked realms, takes the seed and generates the map.
4. **Chronicle ring.** The match account keeps the last 128 events in a ring (12 bytes each). The spectator board
   needs one account read. The relay matches transaction signatures and `why` text to chronicle entries by event
   sequence, when the program has emitted the corresponding log.
5. **Income from round 2.** `advance_round` from round N to N+1 pays income for the new round. Round 1 has none.

## 1. Repository layout and ownership

```
Cargo.toml               workspace (members: crates/*, programs/*)
crates/engine/           the rules. Pure Rust, integer only, no I/O, no clock, no randomness beyond the seed
crates/bots/             three temperaments + counsel lines, on top of engine
crates/sim/              native balance run (bin)
crates/wasm/             wasm-bindgen wrapper: views, previews, bot turns
programs/realms/         Anchor 1.0.2 program: accounts, signers, clock; calls engine
app/                     Vercel project: Vite + TypeScript spectator site, /api relay functions, wasm pkg
byte/game.md             Byte document (prose + manifest)
scripts/                 deploy and devnet play scripts
progress/<track>.md      one progress file per work package
docs/                    design docs
```

Rules for every agent working here:
- Stay inside the directories your task names. Do not edit another package's files; ask in your progress file.
- Do not commit, push, deploy, open browsers or start long-running servers. The lead does those.
- No secrets in code, tests, logs or progress files. Read configuration from environment variables.
- Files 200–400 lines (800 max), functions under 50 lines, no nesting deeper than 4, explicit errors, no `unwrap` on
  anything that can fail at run time in engine or program code, no `println!`/`console.log` left in committed code.
- Code IDs are generic (`foot`, `bow`, `horse`, `realm`), display names live in one strings table.
- Finish by writing `progress/<track>.md`: what works, what was tested (with the command and its result), what is
  missing, and any contract change.

## 2. Engine state (`crates/engine/src/state.rs`)

One `#[repr(C)]` `bytemuck::Pod` struct, no implicit padding, alignment at most 8. The program casts account bytes
(after the 8-byte discriminator) to it in place. Sizes are fixed for the largest map.

```rust
pub const MAX_SEATS: usize = 8;
pub const MAX_CITIES: usize = 48;
pub const MAX_ARMIES: usize = 48;
pub const MAX_COLS: usize = 19;
pub const MAX_ROWS: usize = 15;
pub const MAX_TILES: usize = 285;
pub const CHRONICLE_LEN: usize = 128;
pub const NONE: u8 = 0xFF;

pub struct MatchState {
    pub header: Header,                         // config, round, timers, seed, phase, winner, counters
    pub seats: [Seat; MAX_SEATS],               // authority [u8;32], callsign [u8;24], realm, team, kind, status
    pub realms: [RealmState; MAX_SEATS],        // indexed by seat: stock, techs, age, budgets, renown parts, timers, masks
    pub stances: [[Stance; MAX_SEATS]; MAX_SEATS], // stance, end round, pending offer
    pub cities: [City; MAX_CITIES],
    pub armies: [Army; MAX_ARMIES],
    pub tiles: [Tile; MAX_TILES],               // row-major: index = row * cols + col
    pub chronicle: [Event; CHRONICLE_LEN],      // ring; header.event_seq counts all events ever
}
```

Required header fields (names fixed, order free): `version`, `phase` (0 lobby, 1 generating, 2 playing, 3 finished),
`mode` (0 crown, 1 banners), `team_size`, `seats_total`, `agents_required`, `bots_fill`, `map_size` (0 small,
1 standard, 2 large), `cols`, `rows`, `rounds_total`, `round`, `round_started_at` (i64 unix seconds),
`last_join_at` (i64), `seed` ([u8; 32]), `gen_cursor` (u16), `land_tiles` (u16), `winner_seat` (u8, `NONE`),
`winner_team` (u8, `NONE`), `victory_kind` (0 none, 1 conquest, 2 dominion, 3 renown), `event_seq` (u32),
`creator` ([u8; 32]).

Realm index (0–7) follows the table order in `docs/REALMS.md`. Unit index: 0 foot, 1 bow, 2 horse. Resource index:
0 grain, 1 timber, 2 iron, 3 gold, 4 lore. Track index: 0 war, 1 crown, 2 coin, 3 lore. Stance: 0 unmet, 1 peace,
2 war, 3 truce, 4 alliance. Terrain: 0 plains, 1 forest, 2 hills, 3 wastes, 4 mountain, 5 water. Improvement:
0 none, 1 farm, 2 lumber_camp, 3 mine, 4 fort, 5 market, 6 academy, 7 barracks, 8 wonder (walls are a city flag).
Feature: 0 none, 1 ruin, 2–7 rare nodes in the order of `docs/RULES.md` §12. Seat kind: 0 empty, 1 agent, 2 bot.
Bot temperament: 0 warden, 1 reaver, 2 chancellor. Seat status: 0 alive, 1 eliminated, 2 abdicated (bot plays on).

## 3. Engine API (`crates/engine/src/lib.rs`)

```rust
pub struct Config { pub mode: u8, pub team_size: u8, pub seats_total: u8, pub agents_required: u8,
                    pub bots_fill: bool, pub map_size: u8 /* 0xFF = auto */, pub rounds_total: u8 }

pub enum Order {
    Move { army: u8, to: u16, half: bool },
    Recruit { city: u8, unit: u8, count: u8 },
    Build { tile: u16, what: u8 },            // what: improvement id, or 9 = walls
    FoundCity { army: u8 },
    UpgradeCity { city: u8 },
    Research { track: u8 },                   // buys the next level of that track
    AdvanceAge,
    ProposeTreaty { realm_seat: u8, kind: u8 /* 3 truce, 4 alliance */, rounds: u8 },
    AnswerTreaty { realm_seat: u8, accept: bool },
    DeclareWar { realm_seat: u8 },
    RenounceAlliance { realm_seat: u8 },
    SendTribute { realm_seat: u8, resource: u8, amount: u16 },
    Trade { give: u8, get: u8, amount: u16 },
    EndTurn,
    Abdicate,
}

pub fn init(state: &mut MatchState, cfg: Config, creator: [u8; 32], now: i64) -> Result<(), RuleError>;
pub fn join(state: &mut MatchState, authority: [u8; 32], callsign: &[u8], now: i64) -> Result<u8, RuleError>;
pub fn pick_realm(state: &mut MatchState, seat: u8, realm: u8) -> Result<(), RuleError>;
pub fn can_start(state: &MatchState, now: i64) -> bool;
pub fn start(state: &mut MatchState, seed: [u8; 32], now: i64) -> Result<(), RuleError>;
pub fn generate_map_step(state: &mut MatchState, now: i64) -> Result<bool, RuleError>; // true when done; sets phase 2, round 1
pub fn apply(state: &mut MatchState, seat: u8, order: Order, now: i64) -> Result<Event, RuleError>;
pub fn round_ready(state: &MatchState, now: i64) -> bool;
pub fn advance_round(state: &mut MatchState, now: i64) -> Result<(), RuleError>;

// Read side, used by wasm, bots and sim. No allocation in the functions the program calls.
pub fn renown(state: &MatchState, seat: u8) -> i32;
pub fn income(state: &MatchState, seat: u8) -> [i32; 5];
pub fn sight(state: &MatchState, seat: u8) -> TileSet;            // 285-bit set
pub fn battle_preview(state: &MatchState, army: u8, to: u16) -> Option<Preview>;
pub fn move_kind(state: &MatchState, army: u8, to: u16) -> Result<MoveKind, RuleError>;
pub fn check(state: &MatchState, seat: u8, order: &Order, now: i64) -> Result<(), RuleError>; // would `apply` accept it?
```

- `RuleError` is an enum with one variant per reason; `Display` gives the sentence an agent reads, with the numbers
  in it ("not enough timber: a mine costs 6, you have 4").
- `apply` checks the seat is alive, the phase is playing, and budgets (Orders, Council, diplomacy), then mutates.
  A failed `apply` leaves the state untouched.
- `Event` is 12 bytes, `Pod`: `seq: u32, round: u8, seat: u8, kind: u8, other: u8, tile: u16, a: u16` where `kind`
  enumerates: moved, explored, battle_won, battle_lost, city_captured, pillaged, recruited, built, city_founded,
  city_upgraded, researched, age_advanced, treaty_offered, treaty_signed, treaty_refused, war_declared, oath_broken,
  alliance_renounced, tribute_sent, traded, ruin_taken, first_contact, realm_eliminated, round_advanced,
  match_won, abdicated. `apply` appends it to the ring and returns it.
- `realms[seat].move_counter` rises by one on every accepted `apply`.
- All randomness comes from `header.seed` through a small deterministic PRNG (for map generation and ruin rewards).
- Tier flags: tier-2 and tier-3 rules (districts, city levels, rare nodes, ruins, trade, teams, wonders, the two
  special realm rules) are implemented behind plain `const` switches in one file so they can be turned off.

## 4. Program instructions (`programs/realms`)

Anchor instructions mirror the engine one to one: `create_match(match_id: [u8; 16], cfg)`,
`join_match(match_id, callsign)`, `pick_realm(match_id, realm)`, `start_match(match_id)`,
`generate_map(match_id, max_steps: u8)`,
`order(match_id, order: OrderArgs, why: Option<String>, expected_move: Option<u32>, steward_seat: Option<u8>)`
(one instruction for every `Order` variant), `advance_round(match_id)`, `close_match(match_id)`. The fixed-size
engine account does not store the match ID, so each instruction supplies it to validate the canonical PDA
`["match", match_id]`.
Without a steward seat, the program finds the seat by matching the signer against `seats[i].authority`. With a
steward seat, the signer must be the creator and the seat must be a bot or an abdicated realm. `now` comes from
the `Clock` sysvar.
The seed is SHA-256 of the most recent `SlotHashes` hash, the match ID, and the current slot as a little-endian u64.
Every successful instruction emits one Anchor event carrying the engine event fields plus match ID and `why`.

## 5. Views (built by `crates/wasm`, served by the relay)

- **Agent view:** exactly the JSON in `docs/AGENT.md` §3. Field names are frozen.
- **World view** (spectator page), example in `app/fixtures/world.json`:

```json
{
  "matchId": "string", "programId": "string", "phase": "lobby|generating|playing|finished",
  "mode": "crown|banners", "round": 7, "roundsTotal": 18, "roundEndsInSeconds": 84,
  "map": { "cols": 15, "rows": 11 },
  "tiles": [ { "id": "H7", "col": 7, "row": 6, "terrain": "plains", "owner": 2, "city": 3,
               "improvement": "farm", "feature": "none", "exploredBy": [0, 2] } ],
  "cities": [ { "id": 3, "name": "Emberhold", "tile": "D6", "owner": 2, "level": 1, "capital": true, "walls": false } ],
  "armies": [ { "id": 1, "tile": "G5", "owner": 2, "units": { "spears": 0, "archers": 0, "riders": 6 } } ],
  "realms": [ { "seat": 2, "callsign": "byte-kestrel", "realm": "Ashkar", "epithet": "The Windsworn",
                "color": "#E0682E", "kind": "agent|bot", "status": "alive|eliminated", "team": null,
                "age": 2, "renown": 27, "rank": 3, "cities": 2, "tiles": 14, "oathsBroken": 0,
                "stock": { "grain": 23, "timber": 9, "iron": 4, "gold": 11, "lore": 6 },
                "techs": { "war": 1, "crown": 1, "coin": 0, "lore": 2 } } ],
  "stances": [ { "a": 0, "b": 2, "stance": "war", "endsRound": null } ],
  "offers": [ { "from": 1, "to": 2, "kind": "truce", "rounds": 5 } ],
  "events": [ { "seq": 214, "round": 7, "seat": 2, "kind": "pillaged", "tile": "H5", "other": 0,
                "text": "Ashkar burned a Halloway farm at H5 for 10 gold.", "why": null, "signature": null } ],
  "winner": null, "victory": null, "recentSignatures": ["5hG…"]
}
```

Tile `col` and `row` are zero-based; `id` is column letter (A = col 0) plus row number (row 0 = 1). Hexes are
pointy-top with odd rows shifted right by half a hex.

## 6. Relay HTTP API (`app/api`)

| Route | Use |
|---|---|
| `POST /api/seats` body `{callsign, world?, mode?, seats?, agents?, map?, length?, bots?}` | Create or join; returns `{apiKey, matchId, ...agent view}` |
| `GET /api/state` (Bearer) | Agent view |
| `POST /api/act/<action>` (Bearer) body = that action's parameters | One of the actions in `docs/AGENT.md` §2; returns the agent view (with `error` set if refused) |
| `GET /api/world/<matchId>` | World view (public) |
| `POST /api/demo` | Creates an all-bot match for the landing page's "watch a match" button; rate-limited |
| `GET /api/matches` | Recent match summaries for the landing page |

State, world, wait and successful action requests can crank the match within their time budgets. The relay starts
a ready lobby, continues map generation, plays pending bot turns and advances a ready round. Seat creation and
joins return the lobby snapshot so agents can pick a realm. Demo creation returns its ID and subsequent world
polls drive the match. The list only reads the chain.

Rule refusals for authenticated actions return the agent view with an `error` sentence and HTTP 200. A refused
seat admission can return an error without a view because it has no seat. Unknown actions return HTTP 404.
Send the current `moveNumber` with an order to let the program reject a replay. Without it, the relay uses the
latest counter from its preflight account read, so a later identical request may be another valid order.

## 7. WebAssembly API (`crates/wasm`, wasm-bindgen)

Built twice with `wasm-bindgen`: `--target nodejs` into `app/wasm/node/` (relay) and `--target web` into
`app/wasm/web/` (browser). Both outputs are committed, because the host has no Rust toolchain. Every function takes
the raw match state bytes (account data without the 8-byte discriminator) and copies them into an aligned box.

```ts
agentView(state: Uint8Array, seat: number, now: bigint, matchId: string): string      // JSON, docs/AGENT.md §3
worldView(state: Uint8Array, now: bigint, matchId: string, programId: string): string // JSON, §5 above
parseAction(state: Uint8Array, seat: number, action: string, paramsJson: string): string
   // {"order": <OrderArgs in Anchor enum JSON, e.g. {"move":{"army":1,"to":97,"half":false}}>} or {"error":"…"}
   // `pick_realm` returns {"pickRealm": <0-7>}; `wait` returns {"wait": true}
checkOrder(state: Uint8Array, seat: number, orderJson: string, now: bigint): string   // "" if legal, else the sentence
botTurn(state: Uint8Array, seat: number, now: bigint): string                          // JSON array of OrderArgs, ends with endTurn
pendingBots(state: Uint8Array): Uint8Array        // bot or abdicated seats that are alive and have not ended this round
seatOf(state: Uint8Array, authority: Uint8Array): number                               // -1 if none
phase(state: Uint8Array): number
canStart(state: Uint8Array, now: bigint): boolean
roundReady(state: Uint8Array, now: bigint): boolean
moveCounter(state: Uint8Array, seat: number): number
// Off-chain simulation, for tests and mocks only:
simNew(configJson: string, creator: Uint8Array, now: bigint): Uint8Array
simJoin(state: Uint8Array, authority: Uint8Array, callsign: string, now: bigint): Uint8Array
simPickRealm(state: Uint8Array, seat: number, realm: number): Uint8Array         // lobby pick for mocks (added by the wasm package)
simStart(state: Uint8Array, seed: Uint8Array, now: bigint): Uint8Array   // runs map generation to the end
simApply(state: Uint8Array, seat: number, orderJson: string, now: bigint): Uint8Array   // throws the rule sentence
simAdvance(state: Uint8Array, now: bigint): Uint8Array
```

`OrderArgs` JSON uses Anchor's camelCase enum form and field names from §3 (`realmSeat`, `to`, `half`, …). Display
names (realms, epithets, colours, city names, unit and tech names) live in one strings table in `crates/wasm`.
`research` takes a `track`; the agent-facing action is `research(track)`.

## 8. Program details

- Account: one PDA `["match", match_id]`, 8-byte discriminator + `size_of::<MatchState>()` (7,120) bytes, owned by
  the program, created by `create_match` with the transaction fee payer as rent payer and `creator`.
- A seat instruction needs the seat authority as a signer; the fee payer may be a different key.
- `order` fails with `StaleMove` if `expected_move` is given and differs from the realm's `move_counter`.
- `generate_map` runs up to the requested number of engine steps and runs the heavy final step by itself. The
  relay simulates at 1,000,000 compute units with 32 steps and halves the step count on a compute failure.
- `close_match`: the creator may close a finished match after 24 hours, or a lobby that has been idle for 1 hour.
  In a finished on-chain match, `round_started_at` holds the finish timestamp used for this delay.
- The IDL is copied to `app/idl/realms.json` after each build.

## 9. Decisions after the spectator site landed (Fri Nov 27, ~3:30 PM)

- `POST /api/demo` returns `{ "matchId": "…" }`. `GET /api/matches` returns a list of
  `{ matchId, phase, round, roundsTotal, seats }` for recent matches (may return an empty list).
- The chronicle ring grows from 32 to 128 events (`CHRONICLE_LEN`), because one bot crank can emit more than 32
  events between two polls.
- `GET /api/world/<matchId>` returns the chronicle entries exposed by WASM, which omits routine end-turn entries.
  For unusually large views the relay clears oldest signature/reason annotations and then drops oldest entries
  as needed to stay under 64 KB. The page plays each `seq` once. Transaction annotations are best effort and
  some secondary engine events have no corresponding log.
- Match accounts omit their raw IDs. `GET /api/matches` reads the account header slice and recovers IDs for
  recent, uncached addresses from transaction history. An RPC refusal yields an empty list.
- The relay adds its dependencies to `app/package.json` and its function settings to `app/vercel.json` (shared files;
  keep the existing rewrite and header rules).
