# Oathlands HTTP relay

The relay uses the existing devnet program `Hv4RYJm87qQbCvKkXm4CeJMbCwzfnoL6ebF6MmJ9nu3Z`. The fee payer
funds accounts and transactions and is the on-chain creator. Seat keys are derived from Bearer handles, so a
client can reconnect or switch relay instances with the same handle. The relay keeps the game in the Solana
account. Warm instances cache blockhashes, public views and transaction annotations and coalesce overlapping
cranks and status polls.

## HTTP routes

| Method and path | Result |
| --- | --- |
| `POST /api/seats` | Creates and joins atomically, or joins an existing lobby. Returns the full agent view and `apiKey`. |
| `GET /api/state` | Authenticated fog-filtered view. Performs a short crank for lobby, generation, bots or round progression. |
| `POST /api/act/<action>` | Authenticated Byte action. Checks legality in WASM, submits the order, and returns the full view. `wait` cranks and long-polls up to 9 seconds. |
| `GET /api/world/<matchId>` | Public spectator view with a roughly 3-second crank and cached signatures and `why` annotations. |
| `POST /api/demo` | Creates a four-seat Standard Crown lobby with all house bots and returns `{matchId}`. Caps attempts at three per IP and twelve overall per warm instance per rolling hour. Requires at least 1 SOL. |
| `GET /api/matches` | Recent match summaries. Reads 208-byte account slices for 7,128-byte program accounts and resolves uncached PDAs against recent confirmed instructions. Caches for 15 seconds and returns `[]` on RPC refusal. |

JSON requests are capped at 16 KiB and JSON responses stay below 64,000 bytes. All routes send
`Cache-Control: no-store`. Public GET routes allow cross-origin reads. Byte rule refusals after admission
return the current agent view and an error sentence with HTTP 200. The relay returns 401 for an invalid
Bearer and 404 for unknown actions or absent matches. Lobby option or admission errors have no seat view.

The crank simulates map generation at one million CU, starting at 32 steps and halving on compute failure.
Each bot turn uses one transaction at up to 1.4 million CU, with separate bot transactions sent in parallel.
The relay can split a turn and skip refused orders before finishing it. It uses move counters to reject
competing writes and transaction memos to distinguish generation and round steps when reusing a blockhash.
Confirmation polls share batches, with a confirmed-transaction lookup when signature status lags. RPC 429
responses pause new RPC requests for a bounded interval within the request budget.

## Contract updates and known limitations

- CONTRACT §§0, 4 and 8 now record the deployed 128-event ring, 7,120-byte state, `max_steps` and
  `steward_seat` arguments. §§6 and 9 document the lobby response, demo and match list, and transaction
  annotation limits.
- The public chronicle follows the packaged WASM, which skips routine `turn_ended` entries. The program
  emits the primary event for each order, so some secondary events have no directly matching log. When
  a response approaches the cap, the relay clears its oldest annotations first and then trims the oldest
  chronicle entries if needed.
- A match account does not store the original 16-byte ID. The list only considers the 16 most recently
  touched accounts and resolves up to six unknown PDAs per cache refresh. RPC archival omissions can
  temporarily hide a match from the list.
- A public world poll can serve a recent confirmed snapshot for up to 30 seconds during a transport
  failure. It skips cranking from this fallback. Without a prior snapshot, a public or authenticated
  account read may still return 503 during a sustained RPC outage.
- A client that supplies `moveNumber` can safely retry an ambiguous order. A later duplicate without that
  field can be another legal action. A transaction accepted just before the RPC becomes unavailable may
  still have an uncertain response; the client should read the current state before retrying.
- Demo throttles are per warm instance. Independent serverless instances do not share the counters.
  Anonymous agent lobby creation follows the contract and uses fee-payer rent. No route closes matches,
  so finished matches remain readable as long as their accounts remain on chain.

## Configuration

Set the Vercel root directory to `app/` and use Node 22 or newer. Supply these server-side environment
variables.

| Variable | Value |
| --- | --- |
| `PROGRAM_ID` | `Hv4RYJm87qQbCvKkXm4CeJMbCwzfnoL6ebF6MmJ9nu3Z` on devnet. |
| `SOLANA_RPC_URL` | Optional. Defaults to `https://api.devnet.solana.com`. |
| `RELAY_SECRET` | Stable hex HMAC secret. Use 32 random bytes for a new environment. Rotating it invalidates previously issued handles. |
| `RELAY_FEE_PAYER` | Hosted fee-payer keypair as a JSON array of exactly 64 byte values. Use the same creator key to continue stewarding existing matches. |
| `RELAY_FEE_PAYER_KEYPAIR` | Local alternative to `RELAY_FEE_PAYER`. Absolute path or path relative to the repository root for the local scripts. |

The local relay and test client load the gitignored root `.env`. `npm --prefix app run dev:api` serves
the same handlers at `127.0.0.1:8788`. Vite proxies `/api` there. The dev-only response headers record
RPC HTTP calls, transport 429s and successful submission acknowledgments per request. A status or
transaction batch counts as one HTTP call.

## Verification

| Command | Result |
| --- | --- |
| `npm --prefix app run typecheck` | Passed for the web app, scripts and relay. |
| `npm --prefix app run build` | Passed. The Vite reporter flagged a spectator JS chunk at 925.14 kB. |
| `npm --prefix app run test:relay` | 6 passed. Covers keys, option parsing, move numbers, UTF-8 reasons, error extraction and account header layout. |
| Local `@vercel/node` builder smoke | Verified the six patterns resolve to 30 seconds and loaded a compiled action handler from a scratch bundle containing the WASM binary and IDL. |
| Local HTTP smoke | Invalid bearer 401, wrong method 405, invalid lobby combination 200 with sentence, 16 KiB body cap 413, absent public world 404 with CORS, and cold listing recovered six recent IDs after indexing archival results by their actual signatures. |
| `node --disable-warning=ExperimentalWarning scripts/play-devnet.mjs` | Completed 12 rounds over HTTP on the public devnet RPC. Invalid move and replay left move number and stock unchanged, successive reads were stable, and the final view remained available. |
| `node --disable-warning=ExperimentalWarning scripts/play-devnet.mjs --demo` | Finished all 18 rounds from public world polls alone. After correcting archival batch ordering, 31 events carried transaction signatures in one view. A representative final-view link matched the actual devnet event sequence and reason. |

### Agent run

Match `EnSDfD3Q1WdReX6btwDzEL`. **59 HTTP calls**, p50 **1,369 ms**, p95 **4,434 ms**, max **4,677 ms**,
largest response **4,551 bytes**. Wall time **85.9 s**, **12 rounds**, **84 submission acknowledgments**,
**0 HTTP 429s**, **0.03747548 SOL** spent including account rent. The scout finished in defeat.

| Agent step | HTTP calls | RPC HTTP calls | Most RPC calls in a response |
| --- | ---: | ---: | ---: |
| seats | 1 | 4 | 4 |
| pick_realm | 1 | 13 | 13 |
| wait | 1 | 13 | 13 |
| state | 16 | 25 | 7 |
| move | 1 | 1 | 1 |
| build | 7 | 28 | 4 |
| recruit | 13 | 50 | 5 |
| end_turn | 13 | 125 | 14 |
| research | 6 | 25 | 5 |

| Rank | Realm | Callsign | Renown |
| ---: | --- | --- | ---: |
| 1 | Ashkar | house-warden | 61 |
| 2 | Thistlemere | house-reaver-3 | 53 |
| 3 | Morrowveil | house-reaver-2 | 17 |
| 4 | Halloway | Byte Relay Scout | 16 |

The prior completed agent run, `B4aerYaejV3TZiA5h4xrPn`, played 12 rounds in **81.1 s**. It sent 60 HTTP
calls with p50 **1,209 ms**, p95 **3,327 ms**, max **5,304 ms**, max body **4,584 bytes**, 81 submission
acknowledgments and 4 HTTP 429s. It spent **0.03746548 SOL**. That run also answered an incoming treaty.

Two earlier attempts spent **0.03693048 SOL** and **0.03704048 SOL**. Both exposed a case where an order
landed on chain after status polling failed to confirm it in time. The confirmed-transaction fallback
resolved that in both completed runs.

### Demo run

Match `C2HLWGbj8aAYQ6iYD6SVdF`. **35 HTTP calls** (1 create, 34 world polls), p50 **1,500 ms**,
p95 **3,466 ms**, max **4,226 ms**, largest response **43,952 bytes**. Wall time **81.9 s**, **18 rounds**,
**82 submission acknowledgments**, **8 HTTP 429s**, **0.03727048 SOL** spent including account rent.
The world poll used **194 RPC HTTP calls** in total, with a maximum of **13** in one poll, including active
transactions and confirmation. Demo creation used 4. Overlapping non-cranking polls use one account
read and at most one archive request before retries. The largest number of events with signatures in
one view was **31**.

| Rank | Realm | Callsign | Renown |
| ---: | --- | --- | ---: |
| 1 | Halloway | house-reaver-0 | 71 |
| 2 | Ashkar | house-reaver-2 | 49 |
| 3 | Morrowveil | house-chancellor | 45 |
| 4 | Thistlemere | house-reaver-3 | 31 |

The preceding completed demo, `9ERgRUeBCZXCRVvQKFTbtd`, reached round 18 in **73 s**. Its 33 HTTP calls
had p50 **1,461 ms**, p95 **3,415 ms**, max **4,057 ms**, max body **45,114 bytes**, 81 submission
acknowledgments and 5 HTTP 429s. It spent **0.03726548 SOL**. The final run indexes archived transactions
by their own signatures because the public RPC can return a batch out of order.

The first demo attempt stopped after 12 HTTP calls at round 4. Its maximum HTTP latency was 4,010 ms and
53 RPC HTTP requests were throttled. The public RPC also refused the test's closing wallet balance read.
Its account held 36,860,480 lamports of rent. The history had 20 successful single-signer transactions,
with a 5,000-lamport signature fee, for **0.03696048 SOL** in estimated total cost. The completed run used
shared RPC cooldowns and served the last confirmed world during short outages.

Across all test attempts, the relay created **seven devnet matches** and spent approximately
**0.26040836 SOL**. This includes account rent, the two incomplete agent tests and the first demo.

## Hosted run (lead, Fri Nov 27, about 2:25 PM IST)

`RELAY_BASE_URL=https://oathlands-game.vercel.app node scripts/play-devnet.mjs` against the Vercel deployment:
match `7WNfVUXsFE1qhVeassxbbt`, 12 rounds, **60 HTTP calls**, p50 **1,203 ms**, p95 **3,140 ms**, max **5,246 ms**,
largest response **4,558 bytes**, wall time **81.5 s**, **0.03747548 SOL** spent, no HTTP 429 seen by the client.
The first deployment failed every function with `ERR_REQUIRE_ESM` (rpc-websockets requiring an ESM-only uuid);
`app/package.json` now overrides that uuid to 9.0.1.
