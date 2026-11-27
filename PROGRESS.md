# Oathlands: build progress (lead)

Updated Fri Nov 27, about 1:45 PM IST. Per-track detail is in `progress/<track>.md`.

| Track | State |
|---|---|
| Design docs, contract | done (`docs/`, `CONTRACT.md`) |
| Engine crate | done: tiers 1–2 + wonders; state 7,120 bytes; event ring 128 |
| Bots, balance sim, wasm views | done; 4 of 7 balance gates pass (see `progress/balance.md`) |
| Anchor program | done and **deployed to devnet**: `Hv4RYJm87qQbCvKkXm4CeJMbCwzfnoL6ebF6MmJ9nu3Z` |
| Spectator site | v1 done; v2 (real-engine local replay, territory readability, missing visuals) running |
| Relay API | running (Codex); tests against devnet |
| Byte document | drafted (`byte/game.md`); needs the upload token and a deployed host |

## Environment
- Program upgrade authority and deploy wallet: `~/.config/solana/sunhoard-admin.json` (6.05 devnet SOL).
- Program keypair backup: `~/.config/solana/oathlands-program-keypair.json`.
- Relay fee payer (devnet only): `48vvheymHDPgEnvyeah6MgEDJ5Ln6HHW9RK91FP2AaSC`, key outside the repo, 6 SOL.
- `.env` (gitignored): RPC URL, relay secret, fee-payer path, program id. `BYTE_GAME_TOKEN` is empty.

## Fixes made during integration
- Devnet (and mainnet) have the `sol_remaining_compute_units` syscall switched off, so the first deploy was
  rejected. `generate_map` now takes `max_steps`; the caller halves it when a transaction runs out of compute.
- Bot seats had no signer. `order` takes `steward_seat`: the match creator signs for bot and abdicated seats.
- A winning army now always keeps one unit; the engine records the finish time; the event ring is 128.
- The creator can close a match abandoned for two hours.

## Open
- Byte upload token (student).
- Balance: Morrowveil 7.98% at 8 realms (floor 8%), Vesperine 34.4% at 4 (ceiling 32%), first battle median
  round 9 (target 5–8). Dominion threshold was lowered to 30% of land by the balance pass.
- Site address planned: `oathlands-game.vercel.app`.
- `docs/ONCHAIN.md` and `docs/AGENT.md` predate the fixes above; `CONTRACT.md` is current.
