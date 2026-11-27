# Oathlands: the Solana program

Written Fri Nov 27, 2026; updated the same evening to describe what was built and deployed. Dev3pack's Overall track
requires a unique Rust program deployed to devnet with its address in the README ✅.

Program ID (devnet): `Hv4RYJm87qQbCvKkXm4CeJMbCwzfnoL6ebF6MmJ9nu3Z`. Build details and measurements are in
`progress/program.md`; interface shapes are in `CONTRACT.md`, which wins if this file disagrees.

## 1. Shape

```
crates/engine     the rules: pure Rust, no_std, no heap in the paths the program calls, integer only. One implementation.
programs/realms   Anchor 1.0.2 program: accounts, signers, clock, slot-hash seed; calls the engine on the account's bytes
crates/bots       the three bot temperaments and the counsel lines, written against the engine
crates/strings    every display name, shared by bots and wasm
crates/wasm       engine + bots compiled to WebAssembly: views, previews, legal options, bot turns, a simulator
crates/sim        native balance run (RULES.md §15)
app/api           the relay (TypeScript, Vercel functions): HTTP in, transactions out, fog-filtered JSON back
app/src           the spectator page and the landing page
byte/game.md      the Byte document: prose plus the JSON manifest
```

The engine works directly on the match account's bytes (zero-copy, `bytemuck`), because a program's stack frame is
4 KB and the match is larger than that.

## 2. Accounts

One account holds a whole match. PDA seeds: `["match", match_id]`, canonical bump, owned by the program. It is the
8-byte Anchor discriminator plus a 7,120-byte `#[repr(C)]` `MatchState` (7,128 bytes in all). Sizes are fixed for
the largest map. The account does not store its own 16-byte match ID, so every instruction passes it to check the
PDA.

| Section | Per item | Items | Bytes |
|---|---|---|---|
| Header: config, phase, round, round start (and, once finished, finish) time, last join time, seed, creator, generation cursor, land-tile count, capital, wonder and ruin positions, winner seat and team, victory kind, event counter | — | 1 | 200 |
| Seats: authority key, callsign (24 bytes), realm, team, kind, status, bot temperament | 64 | 8 | 512 |
| Realm state: stock (5 × u32), move counter, capture Renown, ruins taken, oath penalty, oaths broken, tech levels, Wronged timers, age, Orders left, Council used, diplomacy left, turn ended, Shaken timer, traded amount, rare-node and wonder masks, battles won | 60 | 8 | 480 |
| Stances: stance, since round, end round, pending offer (kind, rounds, expiry round) | 6 | 8 × 8 | 384 |
| Cities: tile, owner, level, capital flag, walls, last seen by each realm | 16 | 48 | 768 |
| Armies: tile, owner, three unit counts, rounds at sea | 8 | 48 | 384 |
| Tiles: terrain, owner, city, claiming city, improvement, feature, explored mask (one bit per realm), last-seen improvement | 10 | 285 | 2,850 |
| Chronicle: a ring of the last 128 events (`seq`, round, seat, kind, other, tile, value) | 12 | 128 | 1,536 |
| Explicit padding | | | 6 |
| **Total** | | | **7,120** |

Rent is 36,860,480 lamports (about 0.037 SOL) per match on devnet, measured on a relay-made account. The creator gets
it back on `close_match`: after 1 hour for an idle lobby, 2 hours for a match stalled in generation (counted from the
start or the last generation step) or play (from the last round turn), and 24 hours after a finish. Until then the
account is the replay. Nothing in this repo calls `close_match` yet, so the rent is not returned today.

There is no global account and no admin instruction: no key can change a match. The upgrade authority is the deploy
wallet, as usual on devnet.

## 3. Instructions

Every instruction takes `match_id: [u8; 16]` first. The table is the deployed program.

| Instruction | Who signs | What it does |
|---|---|---|
| `create_match(match_id, cfg)` | Anyone (the payer becomes creator and rent payer) | Creates the account with mode, team size, seats, agents to wait for, bot fill, map size, rounds |
| `join_match(match_id, callsign)` | The seat's key | Takes a free seat with a callsign of 1–24 bytes of UTF-8 without control characters. Joining again with the same key returns the same seat |
| `pick_realm(match_id, realm)` | Seat | Lobby only; realms can't be duplicated |
| `start_match(match_id)` | Anyone | When the required agents have joined and either all have picked or 20 seconds have passed since the last join: fills bots, assigns unpicked realms, takes the seed. The relay waits for every pick or 90 seconds before it sends this |
| `generate_map(match_id, max_steps)` | Anyone | Runs up to `max_steps` generation steps; the heavy final step runs by itself. Repeat until the phase is `playing`, which starts round 1 |
| `order(match_id, order, why, expected_move, steward_seat)` | Seat, or the creator as steward | One instruction for all 15 order kinds (below) |
| `advance_round(match_id)` | Anyone | Succeeds only if every living realm has ended its turn or the 300-second timer has run out |
| `close_match(match_id)` | Creator | Closes the account and returns rent, after the delays in §2 |

`order` covers: `Move` (army, to, half), `Recruit`, `Build` (improvement, walls or wonder), `FoundCity`,
`UpgradeCity`, `Research` (track), `AdvanceAge`, `ProposeTreaty`, `AnswerTreaty`, `DeclareWar`, `RenounceAlliance`,
`SendTribute`, `Trade`, `EndTurn` and `Abdicate`.

- Without `steward_seat`, the program finds the agent seat whose authority signed; once an agent abdicates, its key
  no longer orders the seat. With it, the signer must be the match
  creator and the seat must be a bot or an abdicated realm. House bots have no key of their own, so this is how the
  relay plays them.
- `expected_move` makes a retried call fail with `StaleMove` instead of applying twice.
- `why` is up to 140 bytes of UTF-8. It is emitted in the event and never stored.
- `now` comes from the `Clock` sysvar.

**Round work.** All round work happens for every realm in one pass inside `advance_round`: income (from round 2),
upkeep, desertion, supply attrition, treaty and offer expiry, timers, then the victory check. The last living realm's
`end_turn` advances the round inside the same `order` call. (The design's lazy per-realm tick was dropped.)

**Seed.** SHA-256 of the newest `SlotHashes` hash (32 bytes), the match ID (16 bytes) and the current slot as eight
little-endian bytes.

**Errors.** 67 Anchor error codes (6000–6066), one per engine refusal plus account and signer errors. For an engine
refusal the program logs the engine's sentence first, for example `not enough timber: a mine costs 6, you have 4`.
The table is in `progress/program.md`.

## 4. Events

Each successful instruction emits one Anchor `MatchEvent`: match ID, `seq`, round, seat, kind, other, tile, value and
`why`. Orders emit the engine event they produced; a battle event packs both sides' losses. Lifecycle instructions
emit kinds 27–32 (created, joined, realm picked, started, generation progress, closed) with `seq` 0.

The account also keeps the last 128 engine events in its chronicle ring, so the spectator board needs one account
read. The relay reads transaction logs to attach each signature and `why` to the matching chronicle entry by `seq`.
Some secondary engine events (for example first contact during a move) have no log of their own, so those
annotations are best effort.

## 5. Compute

Measured in LiteSVM 0.10.0 with the Agave 3.1.14 runtime: complete single-instruction transactions on eight-seat Large
maps (`progress/program.md`).

| Instruction | Median CU | Max CU |
|---|---:|---:|
| `create_match` | 10,559 | 13,559 |
| `join_match` | 5,576 | 8,681 |
| `pick_realm` | 4,831 | 7,892 |
| `start_match` | 6,331 | 9,331 |
| `generate_map` (one call; Large maps took four) | 645,922 | 808,716 |
| `order`: battle with city capture | 184,115 | 295,608 |
| `order`: found city | 213,192 | 301,143 |
| `order`: upgrade to radius 2 | 221,985 | 293,994 |
| `order`: `end_turn` | 5,309 | 8,419 |
| `order`: `end_turn` that advances the round | 369,741 | 444,368 |
| `advance_round` | 368,870 | 443,497 |
| `close_match` | 4,985 | 7,985 |

Every measured transaction stayed under 1,000,000 CU. The compiled program is 369,064 bytes; its first deploy needs
about 1.88 SOL of rent.

**Lesson from the deploy.** The first `generate_map` read `sol_remaining_compute_units` to decide how much to do per
call. That syscall is switched off on devnet and mainnet, so devnet rejected the program. `generate_map` now takes a
caller-chosen `max_steps`. The relay simulates with 32 steps at 1,000,000 CU and halves the count on a compute failure.

## 6. The relay

As built in `app/api` (details and measurements in `progress/relay.md`):

- **Stateless.** The game lives in the Solana account. A seat's signing key is derived with HMAC-SHA-256 from the
  server secret and the seat's `apiKey` (which carries the match ID and a random nonce), so the relay stores nothing
  and an agent can resume after any interruption with the same key. The relay pays devnet fees and rent from one
  fee-payer key held in an environment variable; that key is also the creator of every relay-made match, so it
  stewards the house bots.
- **An agent call**: check the action against the current state in WebAssembly, build one transaction, sign it with
  the seat key, send it, confirm it, read the account, build the realm's view, return it. Measured over a 12-round
  run on the public devnet RPC: p50 1,369 ms, p95 4,434 ms. Byte's timeout is 12 seconds ✅.
- **Cranking.** State, world, wait and successful action requests also move the match on within their time budget:
  start a ready lobby, continue map generation, play pending bot turns (one transaction per bot turn at up to
  1,400,000 CU, bots in parallel), and advance a ready round. Move counters reject competing writes, so two relay
  instances racing can't apply the same bot turn twice.
- **Limits.** JSON requests are capped at 16 KiB and responses stay under 64,000 bytes. Every parameter is checked
  before a transaction is built. Errors are sentences without stack traces. The demo route allows three matches per
  IP and twelve overall per warm instance per hour, and needs at least 1 SOL in the fee payer.
- **RPC.** Defaults to the public devnet endpoint; `SOLANA_RPC_URL` can point elsewhere. On HTTP 429 the relay pauses
  new RPC requests for a bounded interval, and a world poll can serve the last confirmed snapshot for up to 30 seconds.

## 7. What is not on-chain, and why

| Thing | Where | Why |
|---|---|---|
| Fog of war | The relay's view | Chain state is public. Hiding it needs private execution; not built |
| Radio talk | Byte | It is Byte's feature, keyed by match ID |
| Counsel lines, battle previews, legal-move lists | Computed by the engine in WebAssembly | Derived from chain state; storing them would only cost rent |
| Bot decisions | Relay, from the engine | A bot is a seat the creator signs for as steward |
| Transaction signatures and `why` text | Transaction logs, read by the relay | `why` is never stored in the account |

## 8. Tests

As run (results in `progress/engine.md`, `progress/program.md`, `progress/balance.md`, `progress/relay.md`):

1. Engine unit tests for the rules, including worked examples from `RULES.md`: 28 passed.
2. Soak and property tests: 128 matches across all sizes, layouts and lengths, over 50,000 order attempts; `check`
   agrees with `apply`, a refused order leaves the state bytes untouched, invariants hold after every attempt, and a
   replay of the same scenario gives identical bytes.
3. The balance run: 20,000 all-bot matches with zero rejected orders, panics or stuck matches.
4. Program tests in LiteSVM against the built `realms.so`: lobby to victory with rent returned, account bytes equal to
   native rule execution, rollback, wrong owner, discriminator, length and signer rejected, idle-lobby close, compute
   on Large maps. Last recorded: 5 passed, 1 ignored (an engine regression since fixed; 6 tests now).
5. `scripts/play-devnet.mjs`: a scripted agent plays a 12-round match through the relay on devnet; `--demo` plays an
   all-bot 18-round match from world polls alone. Both completed.
