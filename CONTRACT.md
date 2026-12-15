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
   **The relay waits longer (Fri Nov 27 evening):** it sends `start_match` only when every agent has picked, or 90
   seconds after the last join (`lobbyReady` in wasm), because an agent's first narrated step can take more than
   20 seconds. The program's rule is unchanged; any other caller may still start the match after 20 seconds.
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
Without a steward seat, the program finds the seat by matching the signer against `seats[i].authority` among agent
seats that have not abdicated (`engine::signer_seat`); after `Abdicate` the former key is refused. With a
steward seat, the signer must be the creator and the seat must be a bot or an abdicated realm. `now` comes from
the `Clock` sysvar.
The seed is SHA-256 of the most recent `SlotHashes` hash, the match ID, and the current slot as a little-endian u64.
Every successful instruction emits one Anchor event carrying the engine event fields plus match ID and `why`.

## 5. Views (built by `crates/wasm`, served by the relay)

- **Agent view:** exactly the JSON in `docs/AGENT.md` §3. Field names are frozen. Added Fri Nov 27 evening, so the
  budget left this round is impossible to miss: `you.councilLeft` (0 or 1) and `you.turnEnded` (bool), beside
  `you.ordersLeft`, `you.diplomacyLeft` and the top-level `roundEndsInSeconds`; `council.note` is null, or a
  sentence when the Council action is spent (then `council.research` is empty and `council.nextAge` null).
  `council.research` lists the next level of every track, including one the realm cannot pay for: `affordable` is
  false then, and when the gap is lore the relay adds `cannotAfford` (`need N more lore`). `canBuild` and
  `canRecruit` list only options the realm can pay for now. A top-level `seating` is `"open"` while the match is in
  the lobby and at least one agent seat is free, `"closed"`
  otherwise. In the lobby the view adds
  `lobby: {seats, agents, agentsJoined, bots, teamSize, map, rounds, startsInSeconds}` (`startsInSeconds` is null
  before any agent has joined, counts down the 90-second pick wait once the lobby is full, and the 180-second fill
  wait while seats are still open). Once a match is finished, the winner (or every member of the winning team) has
  `rank` 1 in both views, then the rest by Renown.
  **Adviser actions (Sat Nov 28, 8:40 PM, relay only):** `POST /api/act/follow_counsel` carries out the first
  delegable entry of `counsel.plan`. An explicit `end_turn` can include one routine Order or Council action
  immediately before the turn ending in the same transaction. Each instruction checks its expected move counter.
  `"hold": true` spends zero adviser actions. Confirmed adviser steps appear in `carriedOut: [{action, params, because}]`. `army`
  and `city` parameters also accept `army:0` / `City #2`.
  **`counsel` became an object (Fri Nov 27, late evening):** `{ "plan": [Step], "notes": [string] }`, where
  `Step` is `{ "action": "<manifest action>", "params": {<name>: "<string>"}, "because": "<under 90 chars>" }` plus
  `"grave": true` on `declare_war`. `plan` is the advisers' rest of the turn (`bots::advise`: the house planner,
  Warden temperament, run on `bots::knowledge::fogged`), each entry read back through `parseAction` and applied on the
  state after the entries before it, ending with `end_turn` `{round}`; in the lobby `pick_realm` (most forgiving free
  realm) then `wait`; `wait` while generating or once the turn is ended; empty when the seat is out or the match is
  finished. `notes` is the old list of up to three sentences. A view over 15,000 bytes has its lists shortened in
  this order until it fits: `armies[].moves` to 8, `cities[].canBuild` to 4, `chronicle` to 5, `opportunities` to 6,
  `moves` to 5, `canBuild` to 2 (`agent::budget`).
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
| `GET /api/replay/<matchId>` | The match's replay log from its transaction history (§10); public, cacheable |

State, world, wait and successful action requests can crank the match within their time budgets. The relay starts
a ready lobby, continues map generation, plays pending bot turns and advances a ready round. Seat creation and
joins return the lobby snapshot so agents can pick a realm. Demo creation returns its ID and subsequent world
polls drive the match. The list only reads the chain.

Rule refusals for authenticated actions return the agent view with an `error` sentence and HTTP 200. A refused
seat admission can return an error without a view because it has no seat. Unknown actions return HTTP 404.
Send the current `moveNumber` with an order to let the program reject a replay. Without it, the relay uses the
latest counter from its preflight account read, so a later identical request may be another valid order.

During play, while the seat is alive and its turn is open, each recognized action takes a step on chain or
ends the turn. This excludes `pick_realm` and `abdicate`. A locally refused Order, Council action, trade or
diplomatic action delegates one step from `counsel.plan`. So does `wait` on an open turn. War and grave steps
stay with the agent. A refused diplomatic action delegates only a routine Order, a Council action or the turn
ending. If the advisers have no usable step, they end the turn. This also applies to `follow_counsel` when the
plan says only `wait`, every step fails the local check or only grave decisions remain.

`carriedOut` names the confirmed adviser step or a wait. An open-turn `wait` reports the refusal and what
the advisers did instead in `error`. A successful `follow_counsel` leaves `error` null. In the lobby, during map
generation and after the turn ends, `wait` holds for up to 7 seconds. So does `follow_counsel` when the next
step there is `wait`. `"strict": true` (also `"yes"` or `"1"`) keeps refusals side-effect free and makes
`wait` hold even on an open turn. With less than 2.2 seconds to submit and confirm an adviser step, the relay
returns a plain refusal asking the agent to call `follow_counsel` now.

Every agent view includes a top-level `next` sentence. It names `pick_realm` before the lobby pick and `wait`
after the pick, during map generation or after the turn ends. On an open turn it invites the agent to call
`follow_counsel` or give an order. Once the match is finished or the seat is no longer alive, it points to
`GET /api/state` for the result.

The relay checks the signer, optional `round` and optional `moveNumber` before delegation. Stale inputs direct
the agent to `GET /api/state` to choose a fresh action. An abdicated key can read that view. Every recognized action from
that seat, including `wait` and `follow_counsel`, returns the abdication notice. The program checks the signer and
move number when an order lands. The round comparison uses the relay's confirmed snapshot.

After uncertain submission the relay checks the original signature. An unconfirmed reply directs the caller to
`GET /api/state`. If the receipt is confirmed but its snapshot is unavailable, the reply says the action
confirmed, includes any confirmed adviser step, and directs the caller to the same GET.

Creates and joins share the per-instance seat limit of 60 admissions attempted per hour. Only creates check the
balance floor and open-match cap. An unavailable safeguard read permits creation to proceed. Once admission is
confirmed, a delayed view returns HTTP 200 with `{apiKey, matchId, error: null, notice}`. Use that key on
`GET /api/state` to obtain the view. All routes answer CORS preflight with 204 and their allowed methods and
headers. If both submission confirmation and recovery are unavailable, the 503 carries the same key and ID
so the agent can check `GET /api/state`. GET routes also accept HEAD and return the GET status and headers with an empty body.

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
signerSeat(state: Uint8Array, authority: Uint8Array): number   // the agent seat this key may order directly; -1 after abdication
phase(state: Uint8Array): number
canStart(state: Uint8Array, now: bigint): boolean
lobbyReady(state: Uint8Array, now: bigint): boolean   // the relay's start rule: every agent picked, or 90 s after the last join
roundReady(state: Uint8Array, now: bigint): boolean
moveCounter(state: Uint8Array, seat: number): number
// Off-chain simulation. The relay also uses simApply to check an optional order before bundling end_turn:
simNew(configJson: string, creator: Uint8Array, now: bigint): Uint8Array
simJoin(state: Uint8Array, authority: Uint8Array, callsign: string, now: bigint): Uint8Array
simPickRealm(state: Uint8Array, seat: number, realm: number): Uint8Array         // lobby pick for mocks (added by the wasm package)
simStart(state: Uint8Array, seed: Uint8Array, now: bigint): Uint8Array   // runs map generation to the end
simApply(state: Uint8Array, seat: number, orderJson: string, now: bigint): Uint8Array   // throws the rule sentence
simAdvance(state: Uint8Array, now: bigint): Uint8Array
// Replay log (§10):
eventSeq(state: Uint8Array): number                    // header.event_seq; 0 on undecodable bytes
memoEncode(stepsJson: string): string                  // {"nonce": n, "steps": [Step]} -> "oath1:…"; throws on a bad step
memoDecode(memo: string): string                       // "oath1:…" -> {"nonce": n, "steps": [Step]} or {"error": "…"}
replayStep(state: Uint8Array, memo: string, index: number, now: bigint, seed: Uint8Array): ReplayStep
   // applies step `index` of the memo; `state` is empty before the match exists, `seed` empty or 32 bytes;
   // returns {state: Uint8Array, seq: number} (seq: the event the program published, 0 for lifecycle steps;
   // call .free()); throws the rule sentence
replayApply(state: Uint8Array, memo: string, now: bigint, seed: Uint8Array): Uint8Array    // every step, all or none
rulesVersion(): number                                 // engine::RULES_VERSION (currently 3)
memoRulesVersion(memo: string): number                 // the version a memo's create step records (1 if unrecorded); 0 if it creates nothing
outdatedRules(version: number): string                 // the sentence a replay shows for a log under other rules
```

`Step` JSON (one key each): `{"create":{"cfg":<ConfigArgs, snake_case as in the IDL>,"creator":"<hex32>","rulesVersion":3}}`
(`rulesVersion` missing means 1),
`{"join":{"authority":"<hex32>","callsign":"…"}}`, `{"pick":{"seat":0,"realm":3}}`, `{"start":{}}`,
`{"generate":{"maxSteps":32,"seed":"<hex32>"}}`,
`{"order":{"seat":2,"steward":true,"order":<OrderArgs>,"why":"…"|null,"whyDropped":false}}`, `{"advance":{}}`.
A replayed step does what the program instruction does around the engine: the same phase, lobby and seat checks,
the `generate_map` step loop, the callsign check, and the finish timestamp (`record_finished_at`).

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
- `close_match`: the creator may close a finished match after 24 hours, a lobby that has been idle for 1 hour, or a
  match whose map generation or rounds have made no progress for 2 hours. In a finished on-chain match,
  `round_started_at` holds the finish timestamp used for this delay; while the map is generated it holds the time of
  `start` or of the last generation step (Fri Nov 27 evening; before, the generating delay counted from the last join).
- The IDL is copied to `app/idl/realms.json` after each build.

## 9. Decisions after the spectator site landed (Fri Nov 27, ~3:30 PM)

- `POST /api/demo` returns `{ "matchId": "…" }`. `GET /api/matches` returns a list of
  `{ matchId, phase, round, roundsTotal, seats }` for recent matches (may return an empty list).
- The chronicle ring grows from 32 to 128 events (`CHRONICLE_LEN`), because one bot crank can emit more than 32
  events between two polls.
- `GET /api/world/<matchId>` returns the chronicle entries exposed by WASM, which omits routine end-turn entries.
  For unusually large views the relay clears oldest signature/reason annotations and then drops oldest entries
  as needed to stay under 64 KB. A poll spends at most one second on the signature index and logs together.
  Warm polls request signatures since the last known signature, keeping a 24-signature window per match.
  A batch of up to four unseen transactions prioritizes memos carrying a reason. Concurrent polls share the
  archival read. The instance retains up to 128 event annotations per match for up to 120 matches. Rows match
  on match ID and event sequence, and links use the signature inside the transaction. An unavailable archive
  leaves cached reasons visible. A pending log or a secondary event with no program log can have null fields.
- Match accounts omit their raw IDs. `GET /api/matches` reads the account header slice and recovers IDs for
  recent, uncached addresses from transaction history. An RPC refusal yields an empty list.
- The relay adds its dependencies to `app/package.json` and its function settings to `app/vercel.json` (shared files;
  keep the existing rewrite and header rules).

## 10. Replay log (Fri Nov 27, evening)

The match account is overwritten in place, so a finished match is replayed from its transactions.

- **Memo.** Every relay transaction that changes a match carries exactly one SPL Memo **v1** instruction
  (`Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo`, about 400 CU at any length; Memo v2 costs about 355 CU per byte)
  describing its program instructions in order: `oath1:` + unpadded base64url of `nonce: u32 LE` then operations.
  Tags: `0` create (mode, team_size, seats_total, agents_required, bots_fill, map_size, rounds_total, creator 32),
  `1` join (authority 32, length, callsign), `2` pick (seat, realm), `3` start, `4` generate (max_steps, seed 32),
  `5` order (seat, flags, order, then length and `why` when flag 2 is set; flags 1 steward, 2 why, 4 why dropped),
  `6` advance, `7` stewarded orders (seat, count, orders), `8` create under a rules version (the `0` fields, then the
  version byte, 2 or more; a `0` create is rules version 1, so old logs still parse). An order is its `OrderArgs` Borsh encoding (variant index,
  then the fields little-endian). The nonce keeps otherwise identical transactions apart under a cached blockhash
  (generation cursor, round, move counter, or slot), which the old `purpose:revision` memo did.
- **What carries it.** `seats` (create + join, or join), `demo` (create), the crank (`start`, each `generate_map`
  with the seed read from the account after `start`, each `advance_round`, each bot turn), and agent `pick_realm` and
  orders. An agent order whose full memo would push the transaction past 1,232 bytes is sent with a memo without the
  reason (flag 4) instead; the worst case measured is 830 bytes. If encoding ever fails, the transaction goes out with
  the old revision memo and the replay later reports a gap.
- **Order.** `getSignaturesForAddress(matchPda)` lists newest first with `transactionIndex`; the log is sorted by
  `(slot, transactionIndex)`. Failed transactions are skipped. A successful transaction without an `oath1:` memo is
  counted as `unlogged`. The RPC joins several memos as `[length] text; [length] text` (length in UTF-8 bytes).
- **Clock.** A transaction reads the `Clock` as it was when its block began: on devnet that is the block time of the
  **parent** block, not the transaction's own `blockTime` (18 of 18 stored timestamps; 23 of 75 entries in one match
  differ). The relay finds each entry's parent with `getBlocks` and reads the parent block times with one JSON-RPC
  batch of `getBlockTime`, and sends that value as the entry's `time`. Cold loads read the account and history
  concurrently, allow up to four seconds for an RPC read, and group nearby slots into bounded parent lookups.
- **Route.** `GET /api/replay/<matchId>` returns
  `{ matchId, programId, finished, account: "open"|"closed", stateHash, seed, entries: [{signature, slot, time,
  blockTime, memo}], unlogged, failed, rulesVersion, engineRulesVersion, notice }`. `rulesVersion` is the first
  entry's create version (null when the log does not start with the creation); when it differs from the relay's
  `engineRulesVersion`, `notice` is the plain sentence that the match was played under earlier rules and cannot be
  replayed, the relay does not replay it, and the page shows that sentence instead of a replay. `finished` is true when the account is finished or closed. `stateHash` is the
  hex SHA-256 of the account's 7,120 state bytes (after the discriminator), null when closed. `seed` comes from the
  first `generate` memo, else the account. Responses can exceed the usual 64 KB (cap 3 MB). Cache: a finished match
  whose log the relay itself replays to `stateHash` is `public, max-age=31536000, immutable`; a closed account or a
  match with no log, one hour (one day at the CDN); a finished match that does not yet reproduce, 5 s; a live match,
  2 s. Uncached loads are limited per warm instance (20 a minute per IP, 120 overall).
- **Site.** `/replay/<matchId>` replays the log in a worker with the web build, keeps a snapshot at the lobby and each
  round start, and shows "Verified against on-chain state" only when the replayed final state hashes to `stateHash`.
