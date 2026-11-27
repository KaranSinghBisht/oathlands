# Oathlands: build progress (lead)

Updated Fri Nov 27, about 2 PM IST. Per-track detail is in `progress/<track>.md`.

| Track | Owner | State |
|---|---|---|
| Design docs, contract | lead | done (`docs/`, `CONTRACT.md`) |
| Engine crate | delegate (Codex) | started Fri ~1:50 PM |
| Spectator site | delegate (Cursor, Opus) | started Fri ~1:50 PM |
| Bots + balance run | — | waits for engine |
| Anchor program + devnet deploy | — | waits for engine |
| Wasm + relay API | — | waits for engine and program |
| Byte document | lead | drafted (`byte/game.md`); needs the upload token and a deployed host |

## Environment
- Relay fee payer (devnet only): `48vvheymHDPgEnvyeah6MgEDJ5Ln6HHW9RK91FP2AaSC`, key outside the repo, 3 SOL.
- Admin/deploy key: `~/.config/solana/sunhoard-admin.json` (11.15 devnet SOL after funding the relay).
- `.env` (gitignored) has the RPC URL, relay secret and fee-payer path. `BYTE_GAME_TOKEN` is empty: the token did
  not arrive in chat.

## Open
- Byte upload token (student): sign in at app.bytearena.fun in the T3 preview tab, or paste the token.
- Site address planned: `oathlands-game.vercel.app` (free on Nov 27; `oathlands.vercel.app` belongs to an unrelated app). Set at first deploy.
