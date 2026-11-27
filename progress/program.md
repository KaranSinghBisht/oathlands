# Oathlands program handoff

## Implementation and integration

Anchor 1.0.2 builds `realms` for SBF against the engine's default features. Each match is a program-owned, writable PDA derived from `["match", match_id]` with the canonical bump. It has 5,976 data bytes, including the 8-byte Anchor discriminator and 5,968 bytes borrowed and decoded in place by `engine::from_bytes_mut`. Seat authorities sign separately from the relayer's transaction fee payer.

Contract sections 4 and 8 record two wire-level decisions. Each instruction takes the 16-byte `match_id` first so Anchor can validate the PDA with the exact-size engine layout. After victory, `round_started_at` records the finish timestamp so the creator's 24-hour wait begins when the match actually ends.

The seed is SHA-256 over the newest SlotHashes hash's 32 raw bytes, the 16-byte match ID, and the Clock slot as eight little-endian bytes. The program reads only the sysvar entry it needs. Time-dependent rules use the signed Unix timestamp from the same Clock sysvar.

`programs/realms/build.sh` builds locally and copies the generated IDL to `app/idl/realms.json`. `scripts/deploy-devnet.sh` creates the deployment keypair if needed, syncs both Anchor cluster entries and `declare_id!`, builds and copies the IDL, deploys via the specified RPC, and reports the wallet's net balance decrease. The deploy script was syntax-checked and both key synchronizations were exercised in a scratch directory. No deployment or validator was started.

## Instructions

`match_account` is writable in every instruction. All match accounts validate the discriminator, data length, owner and PDA, with Anchor validating the account flags and the engine validating the state cast. A crank uses only the match PDA. The transaction still has a fee payer.

| Instruction | Additional accounts | Arguments in wire order |
| --- | --- | --- |
| `create_match` | `payer` writable signer and `system_program` | `match_id, cfg` |
| `join_match` | `authority` signer | `match_id, callsign` |
| `pick_realm` | `authority` signer | `match_id, realm` |
| `start_match` | — | `match_id` |
| `generate_map` | — | `match_id` |
| `order` | `authority` signer | `match_id, order, why, expected_move` |
| `advance_round` | — | `match_id` |
| `close_match` | `creator` writable signer and rent recipient | `match_id` |

Pass the transaction fee payer as `create_match.payer` to make it the creator and rent payer. Join accepts 1–24 bytes of printable ASCII. `OrderArgs` mirrors all 15 engine order variants. The optional `expected_move` checks the acting realm's move counter before application. The optional `why` is UTF-8, at most 140 bytes, and appears in the log event only.

Each successful instruction emits one `MatchEvent` with `match_id`, `seq`, `round`, `seat`, `kind`, `other`, `tile`, `a`, and `why`. Orders emit the engine's returned event. An explicit round crank emits the last appended engine event. Generation emits a new engine event when available. Lifecycle events use `seq = 0` and kinds 27 (created), 28 (joined), 29 (realm picked), 30 (started), 31 (generation progress, cursor in `a`), and 32 (closed). The engine owns the on-account chronicle.

## Error codes

For engine failures the program logs exactly one engine `Display` sentence before it returns the mapped Anchor error. Anchor emits its own error metadata and enforces standard account constraint errors.

| Code | Anchor error | Code | Anchor error |
| ---: | --- | ---: | --- |
| 6000 | `BadConfig` | 6034 | `ArmyCap` |
| 6001 | `NotLobby` | 6035 | `ArmySize` |
| 6002 | `LobbyFull` | 6036 | `RecruitLimit` |
| 6003 | `InvalidCallsign` | 6037 | `CityCap` |
| 6004 | `InvalidAuthority` | 6038 | `CityTooClose` |
| 6005 | `InvalidSeat` | 6039 | `Capacity` |
| 6006 | `InvalidRealm` | 6040 | `WrongTerrain` |
| 6007 | `RealmTaken` | 6041 | `AlreadyBuilt` |
| 6008 | `LobbyNotReady` | 6042 | `NeedsAdjacentCity` |
| 6009 | `NotGenerating` | 6043 | `NeedsTech` |
| 6010 | `MapCapacity` | 6044 | `NeedsAge` |
| 6011 | `BadMap` | 6045 | `NeedsTechCount` |
| 6012 | `NotPlaying` | 6046 | `MaxTech` |
| 6013 | `SeatEliminated` | 6047 | `MaxAge` |
| 6014 | `TurnEnded` | 6048 | `MaxCity` |
| 6015 | `RoundNotReady` | 6049 | `Unmet` |
| 6016 | `NoOrders` | 6050 | `InvalidTreaty` |
| 6017 | `NoCouncil` | 6051 | `NoOffer` |
| 6018 | `NoDiplomacy` | 6052 | `AlreadyAtWar` |
| 6019 | `InvalidTile` | 6053 | `AllianceTooNew` |
| 6020 | `InvalidArmy` | 6054 | `TeamDiplomacy` |
| 6021 | `InvalidCity` | 6055 | `Disabled` |
| 6022 | `InvalidUnit` | 6056 | `NeedsMarket` |
| 6023 | `InvalidImprovement` | 6057 | `TradeLimit` |
| 6024 | `InvalidTrack` | 6058 | `Stock` |
| 6025 | `InvalidResource` | 6059 | `InvalidMatchData` |
| 6026 | `InvalidAmount` | 6060 | `SeatSignerRequired` |
| 6027 | `NotOwned` | 6061 | `SlotHashesUnavailable` |
| 6028 | `Impassable` | 6062 | `StaleMove` |
| 6029 | `NoPath` | 6063 | `WhyTooLong` |
| 6030 | `ClosedBorder` | 6064 | `CreatorRequired` |
| 6031 | `CannotAttack` | 6065 | `CloseNotReady` |
| 6032 | `Occupied` | 6066 | `MissingRoundEvent` |
| 6033 | `CannotSplit` | | |

## Compute units

LiteSVM 0.10.0 with the Agave 3.1.14 runtime measured complete single-instruction transactions, including the compute-budget instruction. The table covers eight Large Crown seeds with eight seats. The round tests include an opening board, a 48-army board with low stock, and a crowded alliance board with 32 cities and 48 armies. The tactical cases assert that the battle captured the city, the city was founded, and the upgraded city reached radius 2.

| Instruction or path | Samples | Median CU | Max CU | Client CU limit |
| --- | ---: | ---: | ---: | ---: |
| Create match | 8 | 10,559 | 13,559 | 40,000 |
| Join match | 64 | 5,576 | 8,681 | 30,000 |
| Pick realm | 64 | 4,831 | 7,892 | 30,000 |
| Start match | 8 | 6,331 | 9,331 | 35,000 |
| Generate map | 32 | 645,922 | 808,716 | 980,000 |
| Order, battle with city capture | 16 | 184,115 | 295,608 | 650,000 |
| Order, found city | 16 | 213,192 | 301,143 | 650,000 |
| Order, upgrade to radius 2 | 16 | 221,985 | 293,994 | 650,000 |
| Order, EndTurn | 168 | 5,309 | 8,419 | 650,000 |
| Order, EndTurn with a round tick | 24 | 369,741 | 444,368 | 650,000 |
| Advance round | 24 | 368,870 | 443,497 | 650,000 |
| Close match | 8 | 4,985 | 7,985 | 30,000 |

Generate repeatedly until the phase reaches playing. The final Large engine step took up to 732,263 CU in an instrumented build. The program applies a larger reserve to that step and can defer it to the next call. The tested Crown Large maps took four generation calls. In Banners, the test series took two calls for Small, three for Standard with eight seats, and four for Large with eight seats. The highest Banners transaction used 763,487 CU. All measured transactions were below 1,000,000 CU. The ceiling is a regression threshold on measured fixtures.

## Verification

- Rust 1.89.0, Anchor CLI 1.0.2 and Agave CLI 3.1.11 with platform-tools 1.52 built the SBF binary and Anchor IDL. The program crate pins the Anchor macros and code generator to the same version as the runtime. The standalone harness uses Rust 1.93.0.
- `programs/realms/tests-svm/run.sh --nocapture` ran `anchor build --ignore-keys`, copied the IDL, and ran `cargo +1.93.0 test --locked --manifest-path programs/realms/tests-svm/Cargo.toml -- --nocapture`. Five tests passed and one engine regression was ignored. It loaded the built `realms.so`, validated the complete lobby-to-victory flow and creator rent return, checked rollback and account authorization, compared account bytes against native rule execution, and measured compute on Large maps.
- `cargo +1.93.0 test --locked --manifest-path programs/realms/tests-svm/Cargo.toml --test match_flow native_engine_records_actual_finish_time -- --ignored` reproduced the engine regression. It returned 100,000 for a match finished at 100,120.
- `cargo clippy --locked -p realms --all-targets -- -D warnings -A clippy::diverging_sub_expression` passed. The exception isolates warnings from Anchor 1.0.2's generated `#[program]` code. Both Rust formatting checks, `git diff --check`, and `bash -n scripts/deploy-devnet.sh programs/realms/build.sh programs/realms/tests-svm/run.sh` passed.
- `anchor keys sync -p realms --provider.cluster localnet` and the equivalent command for devnet synchronized a fresh scratch key into both cluster tables and `declare_id!`.

## Engine integration notes

- Full replay matches native engine bytes through the last complete playing round. At victory, the only difference is the eight-byte finish timestamp used by the on-chain close rule. The test compares the complete final state after applying that same timestamp on the native copy. `native_engine_records_actual_finish_time` is an ignored, directly runnable failing engine regression. The corresponding engine fix would be to set `round_started_at = now.max(round_started_at)` in `round::tick` when `victory::check_victory` succeeds. Both engine entry points that finish the match use that tick.
- Engine-filled bots have a zero authority. The program enforces the same signer constraint on all orders. Filled bots therefore wait for the round timer in the full-match test. Active relay-controlled fill bots need an agreed way to bind a signer to the seat. An abdicated human seat retains its existing authority in the engine.
- The generation reserve depends on the engine generation cursor layout. If the engine splits or reorders its stages, update the reserve boundary and rerun the SBF compute tests.

## Binary and rent

The compiled program is **369,064 bytes**. The development program ID is `Hv4RYJm87qQbCvKkXm4CeJMbCwzfnoL6ebF6MmJ9nu3Z`. Read-only `solana --url https://api.devnet.solana.com rent --lamports` queries returned 1,875,723,960 lamports for the 369,109-byte ProgramData account and 833,120 lamports for the 36-byte Program account. The estimated permanent first-deploy rent is **1.876557080 SOL** before transaction fees. The same query returned 31,008,320 lamports (**0.031008320 SOL**) for the match PDA. [Solana rent calculation](https://solana.com/developers/docs/core/rent) · [Loader-v3 deployment](https://solana.com/developers/docs/core/programs/program-deployment)
