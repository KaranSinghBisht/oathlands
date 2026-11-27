# Oathlands: the Solana program

Written Fri Nov 27, 2026. A design, not yet built: sizes and instruction names may shift during the build, and this
file is updated when they do. Dev3pack's Overall track requires a unique Rust program deployed to devnet with its
address in the README ✅.

## 1. Shape

```
crates/engine     the rules: pure Rust, no heap, integer only. One implementation.
programs/realms   Anchor program: accounts, signers, clock; calls the engine on the account's bytes
crates/bots       the three bot temperaments and the counsel lines, written against the engine
crates/wasm       engine + bots compiled to WebAssembly: views, previews, legal options, bot turns
crates/sim        native balance run (RULES.md §15)
api/              the relay (TypeScript): HTTP in, transactions out, fog-filtered JSON back
web/              the spectator page and the landing page
byte/game.md      the Byte document: prose plus the JSON manifest
```

The engine works directly on the match account's bytes (zero-copy), because a program's stack frame is 4 KB and the
match is larger than that.

## 2. Accounts

One account holds a whole match. PDA seeds: `["match", match_id]`.

| Section | Per item | Items | Bytes |
|---|---|---|---|
| Header: config, round, round start time, seed, phase, winner, land-tile count | — | 1 | 96 |
| Seats: authority key, callsign (24 bytes), realm, team, status, bot temperament | 64 | 8 | 512 |
| Realm state: stock (5 × u16), tech levels, age, orders left, council and diplomacy used, last income round, Renown parts, oaths broken, Shaken and Wronged timers, rare-node mask, met mask, move counter | 64 | 8 | 512 |
| Stances: stance, end round, pending offer (kind, rounds, round made) | 4 | 8 × 8 | 256 |
| Cities: tile, owner, level, capital flag, walls, name index | 8 | 48 | 384 |
| Armies: tile, owner, three unit counts, flags | 8 | 48 | 384 |
| Tiles: terrain, owner, claiming city, improvement, explored mask (one bit per realm), feature | 6 | 285 | 1,710 |
| **Total** | | | **about 3.9 KB** |

Rent is about 0.03 SOL per match on devnet. A finished match can be closed by its creator after 7 days; until then
it is the replay.

There is no global account. Nothing in the program is privileged: no admin key can change a match.

## 3. Instructions

| Instruction | Who signs | What it does |
|---|---|---|
| `create_match` | Anyone | Creates the account with mode, seats, map, length, bots, agents-to-wait-for |
| `join_match` | The seat's key | Takes a free seat with a callsign |
| `pick_realm` | Seat | Lobby only; realms can't be duplicated |
| `start_match` | Anyone | When enough seats are taken: fills bots, assigns unpicked realms, takes the seed |
| `generate_map` | Anyone | Builds the map in steps (rows per call) until done; then round 1 begins |
| `order_move` | Seat | Move, explore, attack, pillage, merge or split |
| `order_recruit` | Seat | |
| `order_build` | Seat | |
| `order_found_city` | Seat | |
| `order_upgrade_city` | Seat | |
| `council_research` | Seat | |
| `council_advance_age` | Seat | |
| `propose_treaty` · `answer_treaty` · `declare_war` · `renounce_alliance` · `send_tribute` | Seat | Diplomacy |
| `trade` | Seat | Market exchange |
| `end_turn` | Seat | |
| `advance_round` | Anyone | Only succeeds if every realm has ended its turn or the timer has run out |
| `abdicate` | Seat | Hands the seat to a bot temperament |

Every seat instruction takes an optional `why` (up to 140 bytes) that is emitted in the instruction's event and never
stored, and an optional `expected_move` that makes a retried call fail cleanly instead of applying twice.

Every instruction that touches a realm first runs the lazy round work for it (income, upkeep, desertion, supply,
treaty expiry) if the round has turned, so there is no heavy end-of-round step and no instruction scans all eight
realms.

## 4. Events

Each instruction emits one Anchor event: who, what, where, the result (for a battle: both powers and both losses),
and the `why`. The spectator page builds its chronicle and a full replay from these, straight from the match
account's transaction history. Nothing about a match's history lives on a server.

## 5. Compute

| Instruction | Heaviest part | Plan |
|---|---|---|
| `generate_map` | Noise for 285 tiles plus the connectivity fill | Split by rows; any caller continues it |
| `order_move` | Sight update (up to 19 tiles), battle, border flip on capture (up to 19 tiles) | One transaction with a 400k compute limit |
| `order_found_city`, `order_upgrade_city` | Claiming up to 19 tiles and recounting rare nodes | Fine in one |
| `advance_round` | Victory check: one pass over tiles | Fine in one |

Measured numbers replace this table once the program exists.

## 6. The relay

- **Stateless.** A seat's signing key is derived from its `apiKey` and a server secret. The relay pays devnet fees
  from one funded key held in an environment variable; that key can do nothing but pay fees.
- **An agent call** = build one transaction, sign with the seat key, send, wait for `confirmed`, read the match
  account, build the realm's view with the WebAssembly engine, return it. Target under 3 seconds; Byte's timeout is
  12 ✅.
- **Bots** are played by the relay: whenever any request arrives for a match and a bot hasn't finished its turn this
  round, the relay sends that bot's whole turn as one transaction. Bot choices are a pure function of the state, so
  two relay instances racing produce the same transaction and the second simply fails.
- **Rounds** are advanced the same way: any request that finds a round ready to turn sends `advance_round`.
- **Limits:** a cap on matches created per hour and per IP; input validation on every parameter before a transaction
  is built; errors returned in words without stack traces.
- **RPC:** a dedicated devnet endpoint (the public one rate-limits shared hosts). The key lives in a gitignored
  `.env` you fill in.

## 7. What is not on-chain, and why

| Thing | Where | Why |
|---|---|---|
| Fog of war | The relay's view | Chain state is public. Hiding it needs private execution; v2 |
| Radio talk | Byte | It is Byte's feature, keyed by match ID |
| Counsel lines, battle previews, legal-move lists | Computed by the engine in WebAssembly | Derived from chain state; storing them would only cost rent |
| Bot decisions | Relay, from the engine | A bot is just another seat whose key the relay holds |

## 8. Tests

1. Engine unit tests for every rule in `RULES.md`, including each worked example there.
2. Property tests: random legal orders never break an invariant (no negative stock, no tile with two owners, army
   and city caps hold, a finished match rejects orders).
3. The balance run as a test: 1,000 matches with zero violations.
4. Program tests in a local SVM: lobby to victory, wrong signer rejected, replayed `expected_move` rejected, round
   timer honoured.
5. A devnet script that plays a full match through the relay, as Byte would.
