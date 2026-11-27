# WebAssembly package (`crates/wasm`, `app/wasm/{node,web}`)

Written Fri Nov 27. Nothing committed; the lead commits. Both built packages are in the tree, ready to commit.

## What works

All of CONTRACT §7 is exported under its camelCase JS name. The bindings in `lib.rs` are thin; the logic lives in
plain Rust functions that return `String` or `Vec<u8>` and are tested natively.

| Export | Notes |
|---|---|
| `agentView(state, seat, now, matchId)` | docs/AGENT.md §3 shape, field names frozen (a test snapshots the key sets). See "Agent view" below |
| `worldView(state, now, matchId, programId)` | CONTRACT §5 shape, omniscient. `events` are rendered from the chronicle ring with `why` and `signature` null; `recentSignatures` is `[]` |
| `parseAction(state, seat, action, paramsJson)` | Agent action and string parameters → `{"order": OrderArgs}`, `{"pickRealm": n}`, `{"wait": true}` or `{"error": "…"}`. Never panics |
| `checkOrder(state, seat, orderJson, now)` | `""` if `engine::check` accepts the order, otherwise the rule sentence |
| `botTurn(state, seat, now)` | JSON array of OrderArgs from `bots::plan_turn`, ending with `{"endTurn":{}}` |
| `pendingBots(state)` | Bot or abdicated seats that are alive and have not ended the round (only while playing) |
| `seatOf(state, authority)`, `phase`, `canStart`, `roundReady`, `moveCounter` | As specified. `seatOf` returns -1 if no seat matches. `phase` returns 255 on undecodable bytes |
| `simNew(configJson, creator, now)` | `configJson` = `{mode: "crown"\|"banners", teamSize, seats, agents, bots, map: "auto"\|"small"\|"standard"\|"large", length: "skirmish"\|"standard"\|"epic"}`, or `rounds`. Numbers are accepted too |
| `simJoin`, `simStart` (runs map generation to the end), `simApply` (throws the rule sentence), `simAdvance` | As specified |
| **`simPickRealm(state, seat, realm)`** | **Added.** Lobby picks for mocks. Recorded in CONTRACT §7 |

- Every function takes the account bytes without the discriminator. Only the first 5,968 bytes are used, so trailing
  bytes are ignored and shorter input is an error.
- OrderArgs JSON is Anchor's camelCase enum form, e.g. `{"move":{"army":1,"to":97,"half":false}}`,
  `{"proposeTreaty":{"realmSeat":2,"kind":3,"rounds":5}}`, `{"advanceAge":{}}`. It matches
  `programs/realms/src/args.rs`.

### Agent view (who knows what, AGENT.md §1)

The fields of §3, in order:
`matchId, phase, mode, round, roundsTotal, roundEndsInSeconds, moveNumber, you, cities, armies, council, realms,
offers, treaties, sightings, opportunities, map, chronicle, counsel, error`.

- **`you`**:
  - `status` is alive, then victory, defeat or eliminated. Abdicated is reported as defeat. In Banners, every
    member of the winning team gets victory.
  - `outcome` is null while alive.
  - `income` is net of upkeep.
  - `caps` reads "2 of 3", "2 of 4" and the army size.
  - `powers` comes from the strings table.
- **`cities[]`** (own only): `garrison`; `canRecruit` (`max` is the largest count `check` accepts, with `costEach`);
  `canBuild` (at most 8, in relevance order, each passing `check`); `canUpgrade`, which is null or
  `{next, cost, gives}`.
- **`armies[]`** (own only): `supplied`, `canFoundCity`, and `moves`. `moves` holds at most 12 legal destinations
  for a whole-army move, each passing `check`, sorted by relevance: winning attacks, pillage, ruins, explore,
  losing attacks, merges, moves.
  - An attack carries the exact `engine::battle_preview` as
    `{result, yourLosses, theirLosses, power: "36 vs 22"}`.
  - A pillage carries `loot` ("10 gold").
  - Attack and pillage moves appear only for targets in current sight and not concealed (Thistlemere in forest), so
    the list never reveals a hidden army.
- **`council`**: `research` lists the next level of each track with `track, tech, name, cost, affordable, gives`.
  `nextAge` is `{age, name, needsTechs: "3 of 5", cost, ready, gives}`, or null at Age IV.
- **`realms[]`**: every realm's standings (public). `stance` and `treatyEndsRound` are the viewer's own. Morrowveil
  also gets `stock` and `armyUnits` for realms it has met.
- **`offers`**: offers to or from the seat, or all of them for Morrowveil and holders of the Lantern Library.
- **`sightings`**: foreign armies in current sight and not concealed.
- **`opportunities`**: known ruins and rare nodes. Includes what Cartography reveals.
- **`chronicle`**: the last 8 events that involve the seat or happened on a tile in its sight, as
  "Round N: …" sentences.
- **`counsel`**: from `bots::counsel`.
- **`phase`** is lobby, generating, playing or finished.
- Tile IDs are the column letter plus a one-based row (`A1` is tile 0).

Fields added (AGENT.md says the state "may gain fields"):

| Field | Holds |
|---|---|
| `treaties` | Wars, truces and alliances among realms the seat has met; all of them for Morrowveil or the Library |
| `map` | Row strings for explored terrain, current owners in sight, and last-seen improvements, plus `knownCities` (last seen) and a legend. Large map: about 1 KB |
| `freeRealms` | Lobby only |
| `capitals` | Morrowveil only: the direction and distance of each starting capital |
| `cities[].walls` | Whether the city has walls |
| `canRecruit[].name` | The unique unit's name, only when it differs from the generic one |
| `offers[].to` | The receiving realm |
| `council.research[].track/name` | The track ID and display name |
| `nextAge.ready/gives` | Whether the age can be entered now, and what it gives |

- **Budget**: the largest agent view seen over 32 Large 8-seat round-10 states is 12,225 bytes (11.9 KiB). The test
  limit is 20 KB, and the smoke match peaked at 9,883 bytes. A world view on the Standard map is about 30 KB.

### World view

As in CONTRACT §5 and `app/fixtures/world.json`, with these additions:
- `winnerTeam`;
- `realms[].emblem` and `realms[].temperament`.

Details:
- Bot callsigns are `house-warden`, `house-reaver` or `house-chancellor`. When two bots share a temperament, the
  seat is appended (`house-warden-3`).
- An event's `other` and `tile` are null where the engine byte is not a seat or a tile. For example, tribute stores a
  resource in `tile`, and research stores a track in `other`.
- `tiles` is empty before the map exists.

## Tests (native, all pass)

```
cargo test -p wasm --release                     14 passed
  orders: round trip of every Order variant; malformed OrderArgs are errors
  actions: every action round-trips through parseAction (names, tiles in any case, callsigns, seat numbers,
           unique-unit names, tech IDs for research, walls by city); friendly errors ("unknown tile 'Z99'",
           "you have no army 47", "no realm 'Nowhere' in this match", "unknown action 'fly'"); 20,000 fuzzed
           inputs never panic; botTurn output parses back to orders that pass check in sequence; a local
           simNew → simJoin ×2 → simPickRealm → simStart → bot match → simAdvance plays to the end
  views: frozen key sets (agent, you, caps, city, army, realm row, council; world, tile, event); fog property
         over 6 seeds × 8 seats (no tile ID outside the explored set except explore destinations,
         opportunities only where feature_known, sightings only in sight, every visible unconcealed army
         listed and no other, map rows match terrain_known); every listed move passes check and attack previews
         match battle_preview; size budget; lobby lists free realms; finished views report victory/defeat/eliminated
cargo clippy -p wasm --all-targets -- -D warnings            clean
```

## Build

`wasm-bindgen-cli` 0.2.130 was installed with `cargo install wasm-bindgen-cli --version 0.2.130 --locked`; it
matches `wasm-bindgen` 0.2.130 in Cargo.lock. `scripts/build-wasm.sh`:
- refuses to run if the CLI version differs from the lock;
- builds release for `wasm32-unknown-unknown`;
- runs wasm-bindgen with `--target nodejs` into `app/wasm/node` and `--target web` into `app/wasm/web`, with
  `--out-name oathlands`;
- writes `app/wasm/node/package.json` as `{"type": "commonjs"}`, because `app/package.json` declares ESM and the
  nodejs output is CommonJS;
- prints the sizes.

```
$ ./scripts/build-wasm.sh
built with wasm-bindgen 0.2.130:
  target/wasm32-unknown-unknown/release/wasm.wasm      669991 bytes
  app/wasm/node/oathlands_bg.wasm                      610849 bytes
  app/wasm/web/oathlands_bg.wasm                       610849 bytes
```

Loading the packages:
- Relay: `require("app/wasm/node/oathlands.js")`, or ESM `import * as wasm from ".../oathlands.js"`.
- Browser: `import init, { worldView } from "/wasm/web/oathlands.js"; await init();`.
- I also checked the web package from Node with `initSync`: it built a match and returned a world view.

## Smoke (`node scripts/wasm-smoke.mjs`, Node 22, no dependencies)

```
lobby: phase lobby, free realms 8, canStart true
started: phase 2, seat of smoke-beta 1
finished: phase finished, round 16, victory dominion, winner seat 0
orders applied 357, rejected 0, moveCounter seat 0 = 87
agent view: largest 9883 bytes; world view 29893 bytes
seat 0 status victory, outcome victory
parseAction: {"error":"unknown tile 'Z99'"}
standings:
  1. Vesperine    house-chancellor-3 renown  66 cities 3 tiles 38 alive
  2. Dunmarrow    smoke-alpha        renown  61 cities 3 tiles 45 alive
  3. Thistlemere  house-chancellor-2 renown  61 cities 2 tiles 21 alive
  4. Ashkar       smoke-beta         renown  59 cities 3 tiles 21 alive
```

Seat 0 won by Dominion with the most land, not the most Renown; that is correct.

## Missing, deviations and notes

- **Strings location**: the strings table is `crates/strings`, used by bots and wasm, not a module inside
  `crates/wasm` (CONTRACT §7). Display names exist in that one place only.
- **City names**: stable per city slot. A capital uses its realm's first name. Any other city takes the next name
  of the realm whose starting capital is nearest, in founding order. A city founded deep in a rival's valley
  therefore carries that valley's name.
- **Sentences**: event text uses realm names, and "you" when the other party is the viewer. The engine's pillage
  event doesn't record which improvement burned, so the text says "holding".
- **Chronicle sight**: the agent chronicle uses current sight, so an old event on a tile now in sight is shown.
  The ring keeps no record of what was seen at the time.
- **Release profile**: the workspace profile (overflow checks on) is shared and I did not change it. No `wasm-opt`
  pass is run; with it the .wasm would likely shrink by about 20–30%.
