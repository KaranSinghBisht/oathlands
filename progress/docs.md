# Docs pass: README, assets, licence, design-doc sync

Fri Nov 27, 2026, evening. Documentation only; no code touched; nothing committed. `docs/RULES.md` and
`docs/REALMS.md` were not edited (another agent is changing numbers in them).

## Files written

| File | What |
|---|---|
| `README.md` | New. Judge-facing: summary table, what it is, why Solana, architecture, on-chain details, playing as an agent (curl), honest limits, run it yourself, tests, layout, credits, built-during statement |
| `ASSETS.md` | New. Four Kenney CC0 packs and two OFL fonts, with version, source, use and shipped files |
| `LICENSE` | New. MIT, copyright 2026 Karan Singh Bisht, with a note that the art and fonts are under their own licences |
| `docs/ONCHAIN.md` | Rewritten as built: 7,120-byte layout, the 8 instructions with `max_steps` and `steward_seat`, round work in `advance_round`, lobby flow, 128-event ring, close delays, measured CU, the syscall lesson, the relay as built |
| `docs/AGENT.md` | Updated: action list as in `byte/game.md` (`research(track)`), real agent view captured from the wasm build, field notes from `progress/wasm.md`, manifest as written, spectator screen as built, local replay |
| `docs/GAME.md` | Status column on the systems table, status column on the build plan, Dominion note, relay and site rows, removed the Sunhoard aside |
| `docs/ART.md` | What-draws-what as built (default colour map, wonders, rare-node badges, army size number, Saltreach dock, capital standard), drawn-in-code table, frame rate |
| `progress/docs.md` | This file |

## Facts I could not verify (please check)

1. **Hosted relay verified by a scripted agent.** Used the brief's wording. `progress/relay.md` records
   `scripts/play-devnet.mjs` runs against the local relay (default `RELAY_BASE_URL` is `127.0.0.1:8788`) on the
   public devnet RPC. No progress file records a run against `oathlands-game.vercel.app`. I did confirm the hosted
   site returns 200 and `GET /api/matches` lists matches, including a finished 12-round match
   `7WNfVUXsFE1qhVeassxbbt` that may be that run.
2. **Compute-unit table** (README §4, ONCHAIN §5) is from `progress/program.md`. That file's instruction table has no
   `max_steps` or `steward_seat`, so the measurements may predate the deploy fix. `generate_map` per-call figures in
   particular may have changed. Re-run `programs/realms/tests-svm/run.sh --nocapture` and update if needed.
3. **Program test count.** Last recorded: 5 passed, 1 ignored. The suite now has 6 `#[test]` functions and none is
   `#[ignore]` (the engine regression was fixed per `PROGRESS.md`). Not re-run.
4. **Engine test count.** Recorded 28 passed (29 with all features). I counted 29 `#[test]` functions. Not re-run,
   and the balance agent may be changing `data.rs` now.
5. **Rent per match** 36,860,480 lamports is from `progress/relay.md` (an actual account). It matches 7,128 bytes at
   the devnet rate implied by `progress/program.md`'s own queries (5,080 lamports per byte including the 128-byte
   overhead). `program.md`'s 31,008,320 is for the old 5,976-byte account.
6. **First-deploy rent of about 1.88 SOL** is for the 369,064-byte binary in `program.md`; the deployed binary after the
   fixes may be a different size.
7. **Kenney source URLs** in `ASSETS.md` follow kenney.nl's usual `/assets/<pack-name>` pattern; not fetched.
   **Cartography Pack version 1.0** comes from `app/public/assets/CREDITS.md`; its `License.txt` has no version.
8. **Balance figures** are from the first pass in `progress/balance.md`. README §6, GAME §5/§9/§10 say a second pass
   is in progress; update the numbers and the Dominion threshold when it lands.
9. **Spectator frame rates** are from `progress/web.md` (M5 Max, headless Chromium); not measured on another GPU or in
   the Byte iframe.
10. **Upgrade authority.** README says it is the deploy wallet. `PROGRESS.md` names it; I did not query the chain.
11. **Shipped asset size "about 2.8 MB"** is from the first site pass, before four icons were added.
12. I ran nothing except: a local Node script against `app/wasm/node` to capture a real agent view for `AGENT.md`, and
    two read-only GETs on the live site (`/` and `/api/matches`).

## Contradictions found (docs I may not edit, or stale progress files)

1. **`byte/game.md` says Dominion is 45% of all land.** The engine uses 30% (`DOMINION_CROWN = 30`, Banners 60), and
   `RULES.md` already says 30%. The Byte document should match before upload. It also says breaking an oath
   "costs 8"; the event text shows Morrowveil pays 4.
2. **`docs/RULES.md` §2** still says round work is "applied the first time a realm is touched in the new round". The
   code and `CONTRACT.md` §0.1 do all of it in `advance_round` in one pass.
3. **`progress/engine.md`** gives a 5,968-byte `MatchState` with a 32-event ring; the code asserts 7,120 and 128.
   **`progress/wasm.md`** says "only the first 5,968 bytes are used". **`progress/program.md`** gives a 5,976-byte
   account and an instruction table without `max_steps` and `steward_seat`. All three predate the integration fixes.
4. **Close delays.** `CONTRACT.md` §8 lists lobby 1 hour and finished 24 hours; `PROGRESS.md` mentions abandoned
   after two hours. The code (`close.rs`) has all four: lobby idle 1 h, generating 2 h, playing 2 h, finished 24 h.
   The old `ONCHAIN.md` said 7 days. The docs now follow the code; `CONTRACT.md` §8 lacks the 2-hour cases.
5. **`CONTRACT.md` §7** says the strings table lives in `crates/wasm`; it is `crates/strings`.
6. **Automatic end of turn** (old `AGENT.md`: "automatic when no Orders remain") is not in the relay. Agents must call
   `end_turn` or wait for the 120-second timer. `AGENT.md` now says "not built".
7. **Old `AGENT.md`** had `research(tech)` with 16 choices; the build uses `research(track)` with four.
8. **`.env.example`** (root) has `BYTE_GAME_TOKEN`, which the relay does not read, and lacks `RELAY_FEE_PAYER` (the
   hosted variant). The README lists both relay variables.
9. **`scripts/deploy-devnet.sh`** defaults `ANCHOR_WALLET` to a path named after an earlier project's admin key. It is
   only a default path, not code reuse, but a judge reading the script may notice the name.
10. **`docs/GAME.md` §6** says Small fits 2–3 realms (auto bracket); the relay and engine accept up to six on an
    explicit Small map. Both are true; GAME now says so.

## Left for the lead

- Add the demo video link to the README table.
- After the second balance pass: README §6 numbers, GAME §4 Dominion note, and `byte/game.md` win condition.
- After the first Byte run: change the "first Byte run pending" lines in README §5, AGENT §5 and GAME §9.
- `VITE_REPO_URL` on Vercel once the repo is public, so the footer links to it.
