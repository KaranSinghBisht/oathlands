# Oathlands: build progress (lead)

Updated Fri Nov 27, about 2:45 PM IST. Per-track detail is in `progress/<track>.md`.

| Track | Owner | State |
|---|---|---|
| Design docs, contract | lead | done (`docs/`, `CONTRACT.md`) |
| Engine crate | delegate (Codex) | **done** Fri ~2:35 PM: tier 1 + 2 + wonders, 29 tests pass, state 5,968 bytes; builds for SBF and wasm |
| Spectator site | delegate (Cursor, Opus) | started Fri ~1:50 PM |
| Bots, balance run, wasm views | delegate (Claude Opus) | started Fri ~2:45 PM |
| Anchor program + tests | delegate (Codex) | started Fri ~2:45 PM; devnet deploy is the lead's step |
| Relay API | — | waits for the program and the wasm package |
| Byte document | lead | drafted (`byte/game.md`); needs the upload token and a deployed host |

## Environment
- Relay fee payer (devnet only): `48vvheymHDPgEnvyeah6MgEDJ5Ln6HHW9RK91FP2AaSC`, key outside the repo, 3 SOL.
- Admin/deploy key: `~/.config/solana/sunhoard-admin.json` (11.15 devnet SOL after funding the relay).
- `.env` (gitignored) has the RPC URL, relay secret and fee-payer path. `BYTE_GAME_TOKEN` is empty: the token did
  not arrive in chat.

## Open
- Byte upload token (student): sign in at app.bytearena.fun in the T3 preview tab, or paste the token.
- Site address planned: `oathlands-game.vercel.app` (free on Nov 27; `oathlands.vercel.app` belongs to an unrelated app). Set at first deploy.
