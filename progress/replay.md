# Replays of on-chain matches

Fri Nov 27, 2026, evening. A finished match can be watched again at `/replay/<matchId>`: the whole match, move by
move, with play and pause, 1×/2×/4×/8×, jumps to any round, each step's transaction on Solana Explorer, and a
"Verified against on-chain state" mark when the replayed final state hashes to the account. Nothing was deployed,
upgraded, pushed or published. `programs/realms` and the engine's rules are unchanged.

## What was built

| Part | Files | What it does |
|---|---|---|
| Memo codec | `crates/wasm/src/memo.rs` (+ `memo_tests.rs`) | `oath1:` + base64url of `nonce u32` and the transaction's operations (CONTRACT §10). Strict decoder: unknown tags, bad booleans, stray base64 bits, reasons over 140 bytes or not UTF-8 are errors |
| Replay steps | `crates/wasm/src/replay.rs` (+ `replay_tests.rs`) | Applies one logged instruction the way the program does around the engine: phase and lobby checks for `start`, the `generate_map` step loop and `is_final_step`, the callsign check, the seat check for agent and steward orders, `record_finished_at`, the round event check. Refuses a log whose `generate` seed differs from the started match |
| wasm exports | `crates/wasm/src/lib.rs` | `eventSeq`, `memoEncode`, `memoDecode`, `replayStep` (returns the state and the published event's seq), `replayApply`. Documented in CONTRACT §7 |
| Relay memos | `app/api/_lib/memo.ts`, `seats.ts`, `demo.ts`, `crank.ts`, `agent.ts` | Every state-changing relay transaction carries one Memo v1 log entry. It replaces the old v2 `purpose:revision` memo and keeps its job through the nonce. If encoding fails, the old memo is sent and the order still goes through. An agent order falls back to a memo without the reason if the transaction would exceed 1,232 bytes (TxTooLarge is raised before submission) |
| Clock | `app/api/_lib/clock.ts` | Each entry's `time` is its parent block's block time (see "The clock" below): one `getBlocks` per span of the match and one JSON-RPC batch of `getBlockTime` |
| Route | `app/api/replay/[matchId].ts`, `app/api/_lib/replay.ts` | `GET /api/replay/<matchId>`: paginated `getSignaturesForAddress` (1,000 a page, up to 8 pages), memo parsing (`[len] text; [len] text`, UTF-8 byte lengths, with a regex fallback), block order by `(slot, transactionIndex)`, the account hash, the seed, a server-side replay to decide caching, and per-instance limits. `http.ts` gained an optional Cache-Control and size cap per route |
| Site | `app/src/replay/chain*.ts`, `useChainReplay.ts`, `app/src/watch/ChainControls.tsx`, `WatchPage.tsx`, `styles/replay.css` | A worker fetches the log, replays it once (a snapshot at the lobby and every round start, final state, signature and reason for every event), hashes the final state with `crypto.subtle`, then plays it with the local replay's pacing. The watch screen is shared (`WatchScreen`). The feed restarts on a jump (`useFeed` reset key). The victory card gets "Replay" on a live finished match and "Watch again" in a replay. The landing list gets a Replay link for finished matches. No new fonts or colour families |
| Check script | `scripts/check-chain-replay.mjs` | Plays a 12-round match through a relay with one scripted agent (with reasons, including a 140-byte one in 3-byte characters) and bots, then checks the replay against the chain (below) |

## Spike (before building), public devnet RPC

- **Memos come back.** `getSignaturesForAddress` on existing match PDAs returned the relay's memos as
  `"[11] generate:69"`. A test transaction with a v1 and a v2 memo came back as
  `"[22] oath1:spike-v1_AZaz09-; [29] v2 memo; with [5] tricky text"` (5,000 lamports).
- **Order.** The list is newest first by `(slot, transactionIndex)`, and every row has a `transactionIndex`. In 8 slots
  with 2 or 3 of our transactions, `getBlock(slot, signatures)` gave the same order, and the index pointed at the
  signature in the block, 8 of 8.
- **Memo cost.** Simulated: Memo v2 costs 7,200 CU for 16 bytes, 22,940 for 60, 71,903 for 200 and fails at 800
  bytes under 200,000 CU. Memo v1 costs 259, 383 and 428 CU. With v2, `generate_map` (up to 956,000 CU) would have had
  little headroom under its 1,000,000 limit and a 200-byte reason memo would have cost 72,000 CU. The log uses v1.

## The clock (assumption 3 was wrong)

The first 4-seat run replayed without a refusal but differed from the account in one field:
`round_started_at` (the finish time) was 1795784568 replayed and 1795784567 on chain. Every RPC source gave 568
for the finishing transaction (`getSignaturesForAddress`, `getTransaction`, `getBlockTime`).

- 40 samples of the live `Clock` sysvar (which carries its own slot) equalled `getBlockTime` of that slot, 40 of 40.
  So `blockTime` is the bank's clock as it stands after the block.
- Transactions see an earlier value. The stored timestamps of every match on the program (finish times of 6 finished
  matches, `last_join_at` from 12 creations) equal the block time of the transaction's **parent block**: 18 of 18.
  3 of them differ from the transaction's own block time, and in those the own time is wrong. My reading is that
  the clock is updated at the end of a block, so a block's transactions see the parent's time. I could not confirm
  the mechanism; the rule is measured.
- In the test matches, 23 of 75, 24 of 79 and 40 of 128 entries had a parent block time different from their own.
- The relay therefore sends `time` = parent block time. The public RPC allows about 10 `getBlockTime` and 6
  `getBlock` calls per 10 s per method (measured: 10 of 20 and 6 of 20 answered), but a JSON-RPC batch of 100 or 150
  `getBlockTime` came back whole in about 250 ms. A batched `getTransaction` is rate-limited per element (1 of 25).

## Tests and results

| Command | Result |
|---|---|
| `cargo test --workspace --exclude realms --release` | all passed, 0 failed (wasm: 24, of which 10 are new: memo round trips, base64url, compact bot runs, 140-byte reasons, 20,000 fuzzed memos, a logged 4- and 8-seat match played with direct engine calls replays to identical bytes, step-by-step equals whole transactions, inconsistent logs are refused, orders report the published event) |
| `cargo clippy -p wasm --all-targets --release -- -D warnings` | clean |
| `scripts/build-wasm.sh` | both packages rebuilt with wasm-bindgen 0.2.130; `oathlands_bg.wasm` 678,339 bytes (was 634,514) |
| `npm --prefix app run test:relay` | 12 passed (6 new: memo field parsing, block order, worst-case agent and bot transaction sizes with the memo, encoding fallback, lobby log replay at the right clock) |
| `npm --prefix app run build` | passed (typecheck of app, scripts and relay, then Vite). `chain.worker` 16.6 kB; the wasm file is shared with the local replay |

### Devnet, through a local relay (`npm --prefix app run dev:api`, public RPC)

`node --disable-warning=ExperimentalWarning scripts/check-chain-replay.mjs --seats N` asserts:
- no log entry is refused by the engine, and no successful transaction lacks a memo;
- for every transaction, the events the program published (decoded from its logs with the relay's IDL parser), one
  per instruction, equal the replayed chronicle entry at the returned seq, all seven fields, and the reason equals the
  memo's reason. Lifecycle steps must have published seq 0;
- each transaction's `blockTime` equals the log's `blockTime`;
- the account's `round_started_at` and `last_join_at`, read once per round while the match was played, equal the
  replay's at the same phase and round;
- the replayed final state is byte-identical to the account, and its SHA-256 equals the route's `stateHash`.

| Run | Match | Entries (failed skipped) | Steps | Events compared (reasons) | Header times compared | Relay txs sent | SOL |
|---|---|---:|---:|---:|---:|---:|---:|
| 4 seats, 12 rounds | `5YuUFaxwobqaDzSAtN9GpZ` | 79 (1) | 209 | 201 (24) | 14 | 80 | 0.03745 |
| 8 seats, 12 rounds | `Rof31pM2w5GZxyGYApJwGu` | 128 (9) | 440 | 432 (25) | 14 | 137 | 0.03774 |
| first 4-seat run, rechecked with `--match` after the clock fix | `Vdu97VZte7SwqqxSJm3dVm` | 75 (1) | 206 | 198 (24) | not observed | not counted | about 0.0375 (the run stopped before measuring) |
| all-bot demo, 18 rounds (`scripts/play-devnet.mjs --demo`, then `--match`) | `5mABQQ4iTZZNforoj5XB89` | 78 (9) | 382 | 376 (0) | not observed | not counted | 0.03730 |

All four: `"result":"byte-identical"`. Relay transactions sent equals entries plus failed in both full runs. The demo
covers `POST /api/demo` (a create-only memo) and a match cranked by world polls alone.

### Browser (headless Chromium 1255 via Playwright 1.66, Metal; `vite preview` of the production build proxied to the local relay)

- `/replay/5YuUFaxwobqaDzSAtN9GpZ?speed=8` at 1920×1080: "Verified against on-chain state" after 576 ms,
  round 6 at step 95 of 209, the victory card after 11.0 s with "Watch again" and "See the final map". Jumping back with
  "Previous round" to Round 4: the bar and the header both read "Round 4 of 12", step 59 of 209, the explorer link
  pointed at that step's transaction; resuming played on to round 9. 57 chronicle lines carried transaction links and
  the agent's reasons appeared 25 times. No console or page errors.
- The same for the 8-seat match: verified after 74 ms (warm relay cache), the end after 17.7 s at 8×, Round 4 at step
  115 of 440 after jumping back. 960×540: the bar sits to the right of the minimap and the verified mark shows.
- `/replay/7WNfVUXsFE1qhVeassxbbt` (played before memos): "No replay for this match" with the plain sentence.
- The live watch page of a finished match shows "Replay" on its victory card, which opens the verified replay.
- The landing page listed 11 Replay links (finished matches) once `/api/matches` answered.

Screenshots: `app/screens/replay-1920-scrubbed-back.png` (Round 4 after jumping back, the verified mark, a step's
transaction link and time) and `app/screens/replay-1920-final.png` (the victory card at the end of the replay). The
folder is gitignored; they are not committed.

## Measurements

| What | 4 seats | 8 seats |
|---|---:|---:|
| Log response | 18,579 bytes | 28,845 bytes |
| Memo per entry, median and largest | 37 and 209 bytes | 37 and 209 bytes |
| Cold route load (local relay) | 1,095 ms, 4 RPC calls (18-round demo: 1,559 ms, 16,829 bytes) | 1,244 ms, 4 RPC calls |
| Warm route load | 2 ms, 0 RPC calls | 2 ms, 0 RPC calls |
| Full replay in Node (wasm) | 12 ms | 17 ms |

The 4 RPC calls are the account read, one history page, one `getBlocks` and one batch of block times. Largest
memos by kind: create + join 126, generate with the seed 57, a bot turn 50, an agent order with a 140-byte reason 209.
Worst-case transactions (`replay.test.ts`, measured): an agent `sendTribute` with a 140-byte reason and its full memo
830 bytes (584 without the memo); a 12-order bot turn 863 bytes (738 without). Memo v1 adds about 400 CU per
transaction, so `generate_map` now uses less compute than it did with the old v2 revision memo.

SOL: four test matches 0.1500 SOL plus 5,000 lamports for the memo spike (budget 0.6).

## Assumptions I could not verify, and limits

- **The clock rule is measured, not explained.** Parent block time matched in every case checked: 18 stored
  timestamps across the program's accounts, 28 header readings (round starts, lobby and finish times) during the two
  full runs, and 4 byte-identical final states. If devnet's validators change how the clock is set, replays
  would stop verifying, and the page would say so ("Does not match the chain").
- **Memos are the relay's word.** The hash check proves that the log, replayed by these rules, ends in the account's
  bytes. It does not prove that each memo describes its own transaction: a transaction that touches the match account
  could carry a false memo, or a program instruction with no memo. Either makes the replay diverge, and the page
  then says it does not match; it is not hidden. Intermediate states are checked only by the Node script, against the
  published events.
- **Not deployed.** The hosted relay still runs the previous code, so matches played there until it is redeployed
  have no log and show "No replay for this match". The Vercel CDN's handling of `immutable` on function responses,
  and `app/vercel.json`'s new `/replay/:path*` rewrite and function pattern, are untested on Vercel.
- **Not exercised on devnet:** `advance_round` (the matches ended every round by end turns; the Rust test covers a
  timed-out round), a join to an existing lobby, abdication, Banners mode, Epic length, a history over one page
  (1,000 transactions), the memo-encoding fallback, and the reason-dropping fallback (the worst case is 830 bytes, so
  it should never fire).
- **The public RPC's batch tolerance** (`getBlockTime` batches answered whole) was measured today and could change.
  If block times can't be read, the route answers 503 and the page shows the error with a link home.
- **A finished match whose history is not yet fully indexed** is cached for 5 s, not forever: the relay replays the
  log itself and caches for good only when it reproduces the account.
- **`crypto.subtle`** needs a secure context (https or localhost); elsewhere the mark reads "Not checked".
- **Rate limits** on uncached replay loads are per warm instance, like the demo limits.
- **Not built:** stepping one move at a time backwards (jumps go to round starts), and a replay link for matches
  closed on chain (the route serves their log with `account: "closed"`, but the landing list only shows open
  accounts).
