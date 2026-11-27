# Oathlands Rust audit

Reviewed commit `7c12ae6` across `programs/realms`, its LiteSVM tests, and the engine, bots and wasm crates. No match-wide brick was found in the valid states reviewed or exercised. The findings below cover authority, rules, and the agent response. Test runs were local.

## Confirmed

### 1. High — The former agent keeps control after abdication

`programs/realms/src/state.rs:31`, `programs/realms/src/instructions/play.rs:74`, `crates/engine/src/orders/mod.rs:182`. Abdication sets `kind = BOT` and `status = ABDICATED` while retaining the authority. The direct signer lookup accepts any non-empty slot, and the engine treats an abdicated seat as living. After an agent abdicates midway through a round with Orders remaining, its former key still authorizes ordinary orders for the same seat that the creator now stewards. That can invalidate the planned bot turn or spend its budget.

**Evidence.** Read only. Both signer paths enter the same `apply`, and neither the direct lookup nor the engine rejects this old signer.

**Smallest fix.** In the direct order path, require an agent-controlled seat. Keep the authority bytes for identity lookup and retain the explicit creator steward path for bots.

### 2. High — A teammate on a city tile makes the city unassailable

`crates/engine/src/orders/movement.rs:149`, `:204`, `crates/engine/src/orders/city.rs:124`. In Banners, an allied army can enter an empty teammate city. When an opponent at war with both teammates attempts to assault it, the defender army and city have different owners, so movement returns `Occupied` before battle resolution. The city owner also cannot recruit there while the guest remains. This applies even if the guest is a single unit and the attacker has overwhelming power.

**Evidence.** Read only. Alliance grants entry, an empty allied city produces no battle on entry, and the subsequent assault hits the mixed-owner guard.

**Smallest fix.** Prevent guest armies from ending a move on city tiles. For existing mixed-owner positions, resolve both the guest and the city in the assault or move guests to a legal adjacent tile during migration.

### 3. High — Tribute creates compounding resources within a team

`crates/engine/src/diplomacy.rs:109`, `:344`, `docs/REALMS.md:30`. Aurevane's documented 10% tribute bonus is minted on every inbound transfer. The transferred principal remains freely transferable. As a result, a team's combined stock can increase from repeated internal transfers alone, with each bonus becoming eligible for the next bonus. At three diplomatic actions per round this can dominate ordinary production over an Epic match. Banners retains tribute for teammates.

**Evidence.** Read only. The sender loses the face amount, Aurevane receives 110% rounded down, and there is no bonus budget or distinction between new and recirculated resources.

**Smallest fix.** Cap the amount of **bonus** Aurevane can earn from tribute per round or per match. Keep the principal transferable and reset any per-round limit with the other budgets.

### 4. Medium — Accepting a treaty can sign terms the recipient never saw

`crates/engine/src/orders/mod.rs:47`, `crates/engine/src/diplomacy.rs:165`, `:292`, `programs/realms/src/instructions/play.rs:78`. An agent reads a five-round truce and submits an acceptance. The sender can revise the pending offer to an alliance while the response is in flight. The recipient's move counter stays valid and the instruction accepts the alliance currently in the slot. The same race can change the duration of a truce.

**Evidence.** Read only. Offers overwrite the directional record, the answer carries only the counterparty and decision, and `expected_move` checks the recipient's counter.

**Smallest fix.** Bind the response to the expected offer terms and expiry, or an offer revision. Reject a changed offer so the agent can read it again.

### 5. Medium — A queued order can spend the next round's budget

`programs/realms/src/instructions/play.rs:78`, `crates/engine/src/orders/mod.rs:97`, `crates/engine/src/round.rs:12`, `:48`. A seat submits an order just before timeout with the correct `expected_move`. If a timeout crank lands first, the seat's counter stays the same while its budget resets. The queued order can then apply in the new round. A delayed `EndTurn` can end that new round's turn before the agent acts. The move counter still rejects retries of an order that already succeeded.

**Evidence.** Read only. The guard checks the move counter and current time, while timeout advancement increments only the round and restores budgets.

**Smallest fix.** Add an expected round to the optimistic check on orders and pass it with the move counter from the state the client used.

### 6. Medium — Move suggestions and chronicle entries expose hidden board state

`crates/wasm/src/agent/armies.rs:36`, `:118`, `crates/wasm/src/agent/intel.rs:185`, `crates/engine/src/battle.rs:213`, `:253`. The move list checks full-state legality before filtering visible attacks and pillages. Two otherwise identical agent views can list different exploration destinations because a distant rider destination is secretly impassable, occupied or behind a closed border. A visible attack's exact defender losses can likewise change with the availability of a retreat hex outside sight. The chronicle uses tile sight alone for third-party movement events, so it can name a Thistlemere march into a visible forest even when the army is concealed from the viewer.

**Evidence.** Read only. These are separate paths from the direct `sightings` filter. The current fog test walks structured tile fields and checks sightings, which misses omissions from the move list, retreat-dependent losses, and movement sentences.

**Smallest fix.** Use a fog-aware result for exploration possibilities and mark destinations with unknown blockers as uncertain. Suppress retreat-dependent details when retreat candidates are hidden and gate third-party march sentences on army visibility.

### 7. Medium — Cartography can disclose that an unseen ruin was taken

`crates/engine/src/sight.rs:225`, `crates/engine/src/sight/memory.rs:44`, `:91`, `crates/wasm/src/agent/intel.rs:68`, `crates/bots/src/counsel.rs:102`. Cartography can reveal a ruin four tiles from the viewer's land while the tile remains outside ordinary sight. That discovery never sets the ruin's seen bit. If another army takes the ruin before it enters the viewer's ordinary sight, its opportunity and any corresponding counsel can disappear immediately. A ruin revealed by ordinary sight remains remembered until the viewer observes its removal.

**Evidence.** Read only. The Cartography fallback consults the current feature, while the seen and gone bits are written only for the ordinary visible set. Separately, settlement counsel for explored tiles uses live ownership at `crates/bots/src/sites.rs:10` and `:37`, so the recommended site can change after an out-of-sight border change.

**Smallest fix.** Persist Cartography discoveries in the existing ruin memory and record removal only when observed. Score settlement suggestions from currently visible ownership, treating other ownership as unknown.

### 8. Medium — Realm names, seat numbers and callsigns can resolve to the wrong target

`crates/wasm/src/actions.rs:263`, `crates/engine/src/lobby.rs:119`. The parser returns the first seat matching any of three identifiers. If seat 0 has callsign `1`, requesting diplomacy with realm `1` resolves to seat 0 instead of seat 1. A callsign matching a later seat's realm name has the same problem. For otherwise eligible targets, this can misdirect tribute or a war declaration.

**Evidence.** Read only. Printable callsigns can be numeric or equal a realm name, and seat order takes precedence over match type.

**Smallest fix.** Resolve numeric seat IDs and canonical realm names before callsigns. Return an ambiguity error for duplicated callsigns.

### 9. Low — The generation close delay can be old before generation begins

`programs/realms/src/instructions/close.rs:19`, `crates/engine/src/lobby.rs:211`, `crates/engine/src/map/gen.rs:76`. A lobby created more than two hours ago can start and immediately qualify for the generating-phase close. Successful generation work never refreshes that deadline. The cutoff measures lobby inactivity. The documented two-hour generation stall can be zero seconds old when the account becomes eligible.

**Evidence.** Read only. The generating branch reads `last_join_at`, which start and generation progress leave alone.

**Smallest fix.** Use the existing timestamp field for last generation progress while in GENERATING. Set it on start and whenever the cursor advances.

### 10. Low — Small victories use an undocumented survivor floor

`crates/engine/src/battle.rs:290`, `docs/RULES.md:143`. One Age I spear on plains beats one rider, 4.5 to 4 power. The published winner-loss formula rounds up to one casualty. The preview reports zero and the spear survives because the implementation guarantees a surviving winner.

**Evidence.** Ran an isolated native battle fixture. It returned 4,500 to 4,000 millipower, zero attacker losses and one remaining spear.

**Smallest fix.** Document the survivor floor and add this boundary case to the battle tests. Preserving the floor preserves the move and capture assumption that a winning army occupies the destination.

### 11. Release coverage — The SBF steward branch is absent from the checked-in tests

`programs/realms/tests-svm/tests/common/mod.rs:229`, `programs/realms/tests-svm/tests/match_flow.rs:103`, `programs/realms/src/state.rs:41`. The transaction helper always sends `steward_seat: None`. The main flow ends the human turns and lets bots time out, so a regression in creator-signed bot orders could leave the all-bot demo idle while the suite stays green. There is also a misleading error when the wrong signer requests stewardship. `CreatorRequired` says only the creator can **close** the match at `programs/realms/src/errors.rs:77`.

**Evidence.** Ran the six LiteSVM tests and read the helper and full-match loop.

**Smallest fix.** Add a creator-signed bot turn to the SBF match flow. Cover a live agent seat, a noncreator and an abdicated seat with the intended role checks. Use an instruction-neutral creator error.

## Plausible or conditional

- **Private admission.** `programs/realms/src/instructions/lobby.rs:19` and `crates/engine/src/lobby.rs:97` implement open first-come admission. A lobby expecting a named invitee has no reservation once the match ID is known, and there is no eviction after a seat is taken. This is consistent with the documented public mode. If a demo requires reserved seats, add opt-in creator-authorized admission and keep public lobbies open. Read only.
- **Assaults at the city cap.** `crates/engine/src/orders/movement.rs:117` refuses an attack if it would win and the attacker already has its maximum number of cities. A losing attack on the same city is legal. Both effects are clear in code, while the intended rule is ambiguous because the written cap sits under founding and the battle section says a winning assault takes the city. Specify whether the cap applies to acquisition and state the resulting attack restriction, or implement an explicit capture-at-cap policy. Read only.
- **Maximum-density and batched SBF compute.** `programs/realms/tests-svm/tests/compute.rs:172` creates 32 cities and 48 armies. Its cases send one game instruction per transaction. A denser legal board or an entire late-game steward turn containing several sight-refreshing orders could use more compute. The measured standalone paths had headroom under the harness limit and no failing legal fixture was established. Add an SBF fixture for the densest legal city board and measure a multi-order steward transaction with the demo's transaction budget before relying on the whole turn fitting.

## Checked and sound within coverage

- **Account and signer boundary.** Canonical PDA seeds and bumps apply on every instruction. Anchor's loader checks owner and discriminator on existing accounts, and the exact payload length and bytemuck alignment are checked before the cast. Wrong owner, discriminator, size, seeds and signer flags were rejected in LiteSVM. Close authorization, the finish timestamp, and rent returned to the creator were exercised. Permissionless start and cranks still require their engine phase and readiness conditions.
- **Round safety and arithmetic.** All-seat timeout cranks, last-seat auto-advance, final-round completion, and 48-army starvation fixtures ran. Elimination removes armies, treaties and holdings, and ended or eliminated realms cannot send normal orders. A valid match lasts at most 24 rounds. Even allowing 28 accepted actions per seat-round, its move and event counters cannot approach `u32::MAX`. The ordinary 128-slot ring wraps by sequence modulo length. At an artificially saturated event counter `latest_after` would stop advancing, but the normal rules cannot produce that state.
- **Rules and fog.** Reviewed validation before resource deduction, bounded trade and recruit amounts, city and army slots, Council gates, oath penalties and expiry, allied supply, and the conquest/Dominion/Renown order and tie breaks. Direct sightings enforce current visibility and concealment. Public standings include unmet realms by design. The normal agent response gates rival stock to met realms viewed by Morrowveil, and the wasm chronicle has no transaction `why` input.
- **Determinism.** The shared engine uses integer arithmetic, explicit seed mixing and stable traversal. LiteSVM compared SBF match bytes with native engine bytes. A fresh wasm32 build matched native bytes for the generated board and after each of 402 accepted orders in one fixed-seed match, including finish.

## Commands and results

- `cargo test --workspace --exclude realms` passed 50 tests. `programs/realms/tests-svm/run.sh` passed six LiteSVM tests, including the native replay and compute cases.
- `PATH="$HOME/.cargo/bin:$PATH" cargo +1.93.0 test --locked --manifest-path programs/realms/tests-svm/Cargo.toml --test compute -- --nocapture` passed. Observed maxima were **955,641 CU** for a generation batch, **443,651 CU** for timeout `advance_round`, **444,557 CU** for an `EndTurn` with the tick, and **301,178 CU** for the measured single game orders excluding `EndTurn`.
- `cargo run -q --release -p sim -- --help` exited 2 with `--help needs a value`. Two actual runs, each using `--matches 128 --length epic --seed 4242`, completed with no rejected orders, panics or unfinished matches. The layouts were eight-seat Large Crown and six-seat Small Banners with teams of three.
- A temporary native harness generated 4,864 maps across every accepted explicit size and seat count with 256 seeds per configuration. Each reached play and placed the full number of ruins and nodes. `PATH="$HOME/.cargo/bin:$PATH" cargo build --locked --target wasm32-unknown-unknown -p wasm --release` passed. The byte comparison used temporary Node bindings and the native harness.
