# Oathlands: build progress (lead)

Updated Fri Nov 27, about 3:45 PM IST. Per-track detail is in `progress/<track>.md`.

| Track | State |
|---|---|
| Design docs, contract | done; docs synced to as-built (`progress/docs.md`) |
| Engine crate | done: tiers 1–2 + wonders; state 7,120 bytes; Dominion by seat count; shuffled capital sites |
| Bots, balance sim, wasm views | done; pass 2 made alliances scarce and wars earlier; **all 7 gates pass** over 10,000 + 10,000 |
| Anchor program | **live on devnet** (upgraded ~3:35 PM): `Hv4RYJm87qQbCvKkXm4CeJMbCwzfnoL6ebF6MmJ9nu3Z` |
| Relay API | done; live at https://oathlands-game.vercel.app/api |
| Spectator site | v2 live at https://oathlands-game.vercel.app (3D map, real-engine local replay at `/watch/local-<seed>`) |
| README, ASSETS, LICENSE | written |
| Byte document | `byte/game.md` matches the relay; **not uploaded**: waits for the student's token |
| Demo video | not started |

Hosted checks: a scripted HTTP agent finished 12-round matches before and after the upgrade (60 calls, p95 about
3.0 s, slowest 5.0–5.2 s, largest response 4.6 KB).

**Audit fixes, rules version 2 (Fri Nov 27 evening):** committed locally, not deployed; the devnet program still has
the old rules. Upgrade the program before redeploying the relay. Details and deploy order: `progress/fixes.md`.

## Environment
- Program upgrade authority and deploy wallet: `~/.config/solana/sunhoard-admin.json` (6.05 devnet SOL). Pass it as `ANCHOR_WALLET` to `scripts/deploy-devnet.sh`.
- Program keypair backup: `~/.config/solana/oathlands-program-keypair.json`.
- Relay fee payer (devnet only): `48vvheymHDPgEnvyeah6MgEDJ5Ln6HHW9RK91FP2AaSC`, key outside the repo, 5.66 SOL (each match costs about 0.04).
- `.env` (gitignored): RPC URL, relay secret, fee-payer path, program id. `BYTE_GAME_TOKEN` is empty.

## Fixes made during integration
- Devnet (and mainnet) have the `sol_remaining_compute_units` syscall switched off, so the first deploy was
  rejected. `generate_map` now takes `max_steps`; the caller halves it when a transaction runs out of compute.
- Bot seats had no signer. `order` takes `steward_seat`: the match creator signs for bot and abdicated seats.
- A winning army now always keeps one unit; the engine records the finish time; the event ring is 128.
- The creator can close a match abandoned for two hours.

## Open
- Byte upload token (student), then: validate `byte/game.md` with Byte's preview, upload, first Byte run.
- Not verified in a real browser by the lead: the spectator page on a live match and inside Byte's iframe.
- Weak spots after balance: few early finishes and eliminations at 8 realms; thin 4-realm matches; Reaver at about
  half the other temperaments' win rate.
- Spectator page: no team-mode display; lobby lacks the seat total; four event kinds untested with real data.
- Deploy the site from `app/` with `npx vercel deploy --prod --yes --scope karan-singh-bishts-projects-3b89b238`.
- A dedicated devnet RPC key would remove the public endpoint's rate limits.
