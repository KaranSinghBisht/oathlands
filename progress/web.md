# Progress: spectator website (`app/`)

Fri Nov 27, 2026. Scope: `app/` (not `app/api/`) and this file. Nothing committed, pushed or deployed.

## What is built

A Vite + TypeScript + React 18 site with three.js used directly. Runtime dependencies are only `react`, `react-dom`
and `three`. Two routes, handled by a 40-line router in `src/router.ts`:

- **`/` landing page.** Title, the pitch, three feature lines, and a "Watch a match" button. The button calls
  `POST /api/demo` and goes to `/watch/<matchId>`; if that fails it shows the error in words and points to the demo
  replay. There is also a "Demo replay" button that goes to `/watch/demo-6`. The "Live matches" list uses
  `GET /api/matches` and is hidden on 404 or any failure. The footer shows the devnet explorer link for
  `VITE_PROGRAM_ID`, plus a GitHub link for `VITE_REPO_URL` (hidden when unset). Behind the text, a mock match
  plays on the live 3D map.
- **`/watch/:matchId` spectator screen.** It polls `GET {VITE_API_BASE}/api/world/:matchId` every 2 seconds and
  never pauses on `document.hidden`. A failed poll keeps the last good state and shows a "Reconnecting…" chip.
  Every payload passes through `src/data/normalize.ts`, which whitelists enums, clamps numbers, strips control and
  bidi characters from text, validates colours and base58 signatures. All API text is rendered as text nodes; there
  is no `innerHTML` or `dangerouslySetInnerHTML` anywhere.
  - Query `as=<callsign>` outlines that realm's standings row and city labels. `flat=1` forces the 2D map.
    `fixture=1` uses mock data. `t=<0-60>` fast-forwards the mock by that many ticks (for screenshots and video).
  - **3D map** (`src/map3d/`). Pointy-top hexes with odd rows shifted right, in Hexagon Kit units. Each GLB is
    loaded once and merged into one geometry. Tiles are drawn with one `InstancedMesh` per (model, paint) pair, so
    a 285-tile map is a few dozen draw calls. Models follow ART.md §3 (terrain, hamlet/town/citadel, walls,
    improvements, the Saltreach port; wonders are a gold 1.6× tower or mansion). The camera is a 28° FOV
    perspective tilted 52° with soft hemisphere and sun lighting plus PCF shadows. It fits the map on load; drag
    pans, the wheel zooms, and after 10 seconds untouched it drifts slowly. When nobody is steering, loud events
    ease the view toward their tile.
  - **The map draws itself.** Tiles nobody has explored are raised parchment hexes (`parchmentBasic`, mapped in
    world space so the texture flows across tiles) with ink outlines. Ink sketches from the Cartography pack (pines,
    mountains, lake, ruins) sit on them, plus a compass on the sheet. When a tile is first explored, its model
    rises out of the parchment with a staggered spring. A changed model (city founded, improvement built, owner
    changed) pops.
  - **Realm colour.** Each realm gets a recoloured copy of the kit's colour map: the roof cell is repainted with the
    realm colour, and the dressed-stone cell is colour-blended at 38% so citadels and walls carry it too. Owned
    tiles get a 30% wash, a rim on the realm's outer edge, and a thicker line where two realms meet.
  - **Armies** are banners: a pole, a gold finial, and a swallow-tail cloth in the realm colour that waves in a
    vertex shader. A badge above shows the dominant unit icon (sword, bow or knight) and the total size. Banners
    tween between polls with a small hop, shake in battles, pop in when they appear and sink when they vanish.
  - **Effects from events** (`src/effects/cues.ts`, `src/map3d/cuePlayer.ts`). Each event `seq` plays once, and a
    batch is spread across the 2-second poll window:
    - battle: flash, ring, sparks, both sides shake, camera shake, and a "36 vs 30" callout when the text has
      numbers;
    - pillage: smoke puffs and an ember light;
    - city captured: a light column and colour rings in the new owner's colour, plus "Capital taken";
    - city founded: rings, a column and sparks;
    - age advanced: golden pulses on every city of that realm;
    - first contact: rings in both colours;
    - treaty, war and oath: rings at the capital (the oath adds a red flash and shake);
    - ruin taken: gold sparks.

    Point lights come from a fixed pool of three, because adding lights at run time recompiles every material.
  - **Announcement ribbon** across the top for first contact, treaty signed, war declared, oath broken ("HALLOWAY
    BREAKS ITS OATH TO VESPERINE"), a capital falling, an age reached and a realm eliminated. Each shows both
    emblems. Betrayals and wars jump the queue, a long queue plays faster, and items left waiting over 14 seconds
    are dropped. Hold times count interval ticks, not wall time, so a main-thread stall can't cut a ribbon short.
  - **Reason bubbles.** Any event with a non-null `why` gets a parchment speech bubble in the realm colour,
    anchored to the event's tile (or the realm's capital) for 6 seconds. At most 3 show at once (2 below 900 px).
  - **Victory card.** On `phase: finished` with a winner, a full-screen card appears with rotating rays in the
    realm colour. It shows the large emblem, realm, epithet, callsign with an Agent or Bot tag, the victory kind
    and the top four. "See the final map" closes it, and a "Final standings" button reopens it.
  - **Right rail** of parchment panels in tinted Fantasy UI Borders frames:
    - Standings: rank, emblem, realm, callsign with an Agent or Bot tag, Renown, age, cities and oaths broken. The
      leader (or winner) is crowned, eliminated realms are greyed and struck through, and the `as` realm is
      outlined.
    - Treaty web: an SVG ring of emblems. Lines are gold for alliance, dashed blue for truce, marching red for war
      and faint grey for peace; unmet pairs get none. Pending offers are dotted, and a broken oath draws a
      flickering red crack for 6 seconds.
    - Chronicle: newest first, each line with its round and a `tx` link to the devnet explorer when `signature` is
      set. Rounds are shown as dividers. A Key/All switch defaults to Key, which hides moves, research and
      recruiting unless they carry a reason.
  - **Header.** Title, mode, "Round 7 of 18", a countdown ring that counts down locally from `roundEndsInSeconds`,
    and `recentSignatures[0]` as an explorer link captioned "every move is a Solana transaction".
  - **View toggle.** "World" or any realm. As a realm, tiles outside its `exploredBy` turn back to parchment, other
    realms' armies outside it are hidden, and effects and bubbles on tiles it hasn't seen are suppressed.
  - **2D map** (`src/mapflat/`). The same information in SVG: terrain colours, parchment for unexplored tiles,
    owner tint and borders, city and capital glyphs, army flags with sizes, names, pings for events and bubbles.
    It is used when WebGL creation, model loading or `setWorld` fails, when the context is lost, with `flat=1`,
    and always as the minimap in the corner.
  - **Responsive.** Below 1280×720 the layout goes compact: a smaller header and a tabbed rail (Standings,
    Treaties, Chronicle). It was checked at 960×540 and 1920×1080. There is no audio and no control that affects
    the game. `prefers-reduced-motion` turns off camera drift, shake and staggering, shortens tweens and kills CSS
    animations.
- **Emblems** (`src/emblems/glyphs.tsx`): eight hand-drawn 24×24 SVGs (scales, anvil, stag, horse, lantern, wave,
  wheat sheaf, crescent) on round realm-coloured medallions.
- **Typography**: Cinzel for titles and realm names, Alegreya Sans for text and numbers (tabular figures). Both are
  self-hosted with `@font-face` from `public/assets/fonts/`, with their OFL texts.
- **Mock source** (`src/mock/`). A deterministic mini-simulation; the same match ID always gives the same match.
  - Map generation follows RULES.md §1 on a 15×11 map: value-noise terrain to the listed shares, capitals by
    farthest-point sampling, forced plains rings, carved land paths, ruins and rare nodes.
  - It supports 4–8 realms (`demo-4` … `demo-8`; any other `demo*` ID gives 6). Each realm gets a temperament.
  - Armies pathfind (BFS), explore, settle, pillage, fight with RULES.md §8 power maths, and capture cities against
    militia.
  - A round script produces contact, truces, an alliance, a war at round 5, an oath broken at round 9, ages,
    upgrades, a wonder, a weakened realm from round 10 (eliminated by round 16 if nobody has finished it) and a
    Renown victory after round 18.
  - Three 2-second ticks make a round, so a full match runs about 108 seconds. `/watch/demo-*` and `?fixture=1`
    use it.
- **`app/fixtures/world.json`**: demo-6 at round 11 with a 32-event window (like the relay's ring), 35 KB. Write it
  with `npm run fixture`, which also replays several seeds and reports any loud event kind that never fired.
- **`app/vercel.json`**: builds with `npm run build` into `dist`. It rewrites `/watch/:path*` to `/index.html` and
  leaves `/api/*` alone. It sets `Content-Security-Policy: frame-ancestors 'self' https://app.bytearena.fun` on
  `/`, `/index.html` and `/watch/:path*`, and sends no X-Frame-Options.
- **`app/.env.example`**: `VITE_API_BASE`, `VITE_PROGRAM_ID`, `VITE_REPO_URL`, all optional.

## Commands run and results

| Command (in `app/`) | Result |
|---|---|
| `npm install` | 36 packages plus `@types/node` and `esbuild`. Vite 8.4, TypeScript 5.9.3, three 0.187, React 18.3 |
| `npm run typecheck` (`tsc --noEmit` for the app, then for `scripts/` with Node types) | passes, no errors |
| `npm run build` (typecheck, then `vite build`) | passes. `dist/assets/index-*.js` 896 KB (246 KB gzipped, mostly three.js), CSS 28 KB, plus 2.8 MB of `public/assets` |
| `npm run fixture` | demo, demo-1, demo-4 … demo-8, demo-x1, demo-abc, demo-zz, demo-q all reach `finished` and report "missing loud kinds: none". Every seed shows first contact, a treaty, war, a broken oath, battles won and lost, a capture, a pillage, a founding, an age, a ruin, an elimination and a win |
| `rg "console\.(log|debug|info)|innerHTML" src scripts` | nothing |

I ran the dev server (`vite`, port 5199) for the first rounds of screenshots, then `vite preview` of the production
build for the final set. Both are stopped and port 5199 is free. The screenshots come from headless Chromium
(Playwright 1.66 from the npx cache, its cached Chromium 1255, WebGL through SwiftShader), and every run reported
no console errors. The only console errors at all were the expected 404s for `/api/matches` and `/api/demo` on the
landing page, because no relay is running.

## Screenshots (`app/screens/`, all from the production build)

| File | Shows |
|---|---|
| `watch-1920-midgame.png` | demo-6, round 11, 3D: cities, banners, borders, capture column, full rail |
| `watch-1920-round1-parchment.png` | demo-4, round 1: the parchment map with ink sketches, a reason bubble |
| `watch-1920-oath-broken.png` | the "Halloway breaks its oath to Vesperine" ribbon, reason bubbles, the red line in the treaty web, the oathbreaker count in Standings |
| `watch-1920-realm-view.png` | View as Morrowveil (fog from `exploredBy`), `as=claude-ember` outline, a first contact ribbon |
| `watch-1920-flat.png` | `flat=1` at 1920×1080 |
| `watch-1920-victory.png` | the victory card at the end of demo-6 |
| `watch-960-3d.png` | 960×540 compact layout: tabbed rail, ribbon, capped bubbles |
| `watch-960-flat-chronicle.png` | 960×540 flat map with the Chronicle tab |
| `landing-1920.png`, `landing-960.png` | the landing page over the live demo map |

The 10 PNGs total 11 MB. If that's too heavy for the repo, keep three or four, or gitignore `app/screens/`.

## Assets copied to `app/public/assets/` (listed with licences in `app/public/assets/CREDITS.md`)

- **Hexagon Kit (CC0).** 33 GLBs: grass, grass-forest, grass-hill, stone-hill, sand, sand-rocks, sand-desert,
  stone-mountain, stone-rocks, water, water-rocks, water-island, building-house, building-cabin, building-village,
  building-castle, building-walls, building-farm, building-sheep, building-mill, dirt-lumber, building-mine,
  building-tower, building-market, building-wizard-tower, building-archery, building-port, building-dock,
  building-watermill, unit-mansion, unit-tower, building-smelter and bridge, plus `models/Textures/colormap.png`.
  `building-dock`, `building-watermill`, `building-smelter` and `bridge` are loaded but not drawn yet, since ART.md
  lists them for the dock beside a port and for wonders; they can be dropped if unused.
- **Board Game Icons (CC0).** 19 SVGs: sword, bow, chess_knight, crown_a, crown_b, award, hourglass, lock_closed,
  suit_hearts_broken, resource_wheat, resource_lumber, resource_iron, dollar, book_open, hexagon, flag_triangle,
  skull, fire and shield. I added a `viewBox` to each copy because the originals have none and won't scale.
- **Cartography Pack (CC0).** `parchmentBasic.png`, plus Retina `treePines`, `rocksMountain`, `lake`, `ruins` and
  `compass`.
- **Fantasy UI Borders (CC0).** Double-size `panel-border-014`, `panel-border-011` and `divider-fade-003`. They are
  white in the pack and are tinted to ink or gilt on a canvas at run time.
- **Fonts (SIL OFL 1.1).** `Cinzel-wght.ttf`, `AlegreyaSans-Regular/Medium/Bold.ttf`, `OFL-Cinzel.txt` and
  `OFL-AlegreyaSans.txt`.

## Deviations from the docs, and decisions

- **Colour map.** ART.md §4 says to recolour `variation-a.png`. That variation is the snow palette (white grass),
  and `variation-b` is autumn orange. I used the default `colormap.png` the GLBs reference (green grass, blue
  roofs). The roof cell is column 1, bottom row (pixels x 32–64, y 384–512), found by reading the UVs: every
  building that has a roof samples it. The castle has no roof cell, so the stone cell (x 352–384) is blended
  instead.
- **Rare nodes** (ART.md "terrain tile with an icon badge above it") are not drawn. Ruins are: `stone-rocks` once
  explored, and an ink `ruins` sketch while unexplored.
- **Army size** is a drawn number on the badge, not the `tag_shield_1…10` icons.
- **Saltreach port.** A Saltreach hamlet beside water uses `building-port`; the separate `building-dock` beside it
  is not placed.
- **The mock lets armies cross land of realms at peace.** RULES.md and CONTRACT.md §0.2 forbid it; on a crowded
  15×11 map the scripted wars could not reach otherwise. This only affects the mock.
- **The chronicle defaults to "Key" moments**, with "All" one click away. AGENT.md §8 says every event in words, but
  without the filter about 70% of lines were "X marched from A to B".

## Needs a decision or a change elsewhere

- **The 32-event ring can drop events between polls ❓.** I hit this in the mock: at a round boundary one tick
  emitted over 40 events, so the oath-broken event fell out of the window before the page saw it, and its effect
  and ribbon never played. With 8 agents acting inside one 2-second poll, the relay could hit the same limit. One
  fix is for the relay to accept `GET /api/world/:id?since=<seq>` and return every event after that seq (from the
  transaction logs), or a longer list. The page already de-duplicates by `seq`, so either works without client
  changes beyond adding the query parameter. This needs a CONTRACT.md change by the lead.
- **Response shapes I assumed** (not in CONTRACT.md):
  - `POST /api/demo` returns `{ "matchId": "…" }`.
  - `GET /api/matches` returns an array, or `{ "matches": [] }`, of `{ matchId, phase, round, roundsTotal, seats? }`.
  - `winner` may be a seat number or `{ seat, team }`.
  - `victory` is `"conquest" | "dominion" | "renown"`.
  - A realm's emblem is found from its `realm` display name (falling back to `seat`).
- **Shared files with the relay agent.** `app/package.json` and `app/vercel.json` are shared with whoever builds
  `app/api/`. They will need to add their dependencies and any `functions` settings; the rewrite and header rules
  here leave `/api/*` alone.
- **Shader warm-up.** The first time each effect type plays, its material compiles, which caused about a 2-second
  freeze under SwiftShader. On a real GPU it should be a few tens of milliseconds, but I couldn't measure that
  here. A warm-up pass at load would remove it if it shows in the video.
- **Untested on a real GPU and in the real Byte iframe.** Frame rate under SwiftShader was about 20 fps at
  1920×1080. Check it once in a normal browser and once embedded at `app.bytearena.fun`.
- **Banners (team) mode** is not shown specially: `team` is parsed and ignored. Lobby and generating phases show a
  note on the map, but no seat count, because the world view has none.

## Fri Nov 27, ~2:30 PM: real engine, local replay, territory, visuals, smoothness

Scope as before: `app/src`, `app/public`, `app/fixtures`, `app/screens`, `app/scripts` (the requested check script
and two helpers) and this file. I did not touch `app/api/`, `app/package.json`, `app/vercel.json` or
`app/vite.config.ts`. Nothing committed, pushed or deployed.

### What changed

- **The page renders the real world view.** Fixtures from the Node build of the engine
  (`node scripts/real-fixtures.mjs`) are in `app/fixtures/real-*.json`: a lobby, Standard 4 realms at rounds 1 and
  9 and finished, Large 6 at round 10, and Large 8 at rounds 1, 9 and 15 and finished. `fixtures/world.json` (the
  example CONTRACT §5 points at) is now a pretty-printed copy of the real Standard 4, round 9 view. Any fixture
  opens with `?fixture=<name>` on any watch URL (for example `/watch/x?fixture=real-large8-r9`). Each is loaded as
  its own lazy chunk, so none of them weighs on a normal page load.
- **`app/scripts/check-world.mjs`** checks a world view against what the page expects. It takes files or URLs:
  `node scripts/check-world.mjs fixtures/*.json` or `node scripts/check-world.mjs http://…/api/world/<id>`. It checks:
  - every field, enum, range and null rule;
  - row-major tile order, and tile IDs against col and row;
  - that every owner, seat and city reference resolves;
  - `realms[].cities` and `realms[].tiles` against the arrays;
  - events: strictly increasing `seq`, at most 128 of them, and known kinds (an unknown kind is a warning, not an
    error).
  It exits 1 on any error. One live relay match (`C2HLWGbj8aAYQ6iYD6SVdF`) passed.
- **Local replay with the real rules** (`src/replay/`). `/watch/local-<seed>?seats=4..8&map=standard|large&length=skirmish|standard`
  (plus `skip=<rounds>` and `speed=1|2|4`). The pieces:
  - A Web Worker loads `app/wasm/web` and drives `ReplayDriver` (`driver.ts`): `simNew` and `simStart`, then one
    order at a time.
  - Seats take turns one order each, and each bot re-plans with `botTurn` before every order, so realms act side by
    side as they would on-chain.
  - The worker posts a world view after every visible order: 250 ms of match time for map orders (move, found,
    build, recruit, upgrade), 110 ms for paperwork (research, trade, diplomacy), 900 ms at a round boundary.
  - The engine advances the round itself when the last realm ends its turn; the driver detects that and resets its
    per-round order cap of 24.
  - Pause, 1×, 2× and 4× sit at the bottom of the map for local replays only. The relay view has no controls.
  - The header chip says "Local replay · real rules, no chain" ("Local replay" in the compact header) and the
    countdown ring is hidden.
  - Old `/watch/demo-<n>` links become a local replay with n seats.
  - The landing page's background is a local replay (seed 2026, 8 realms, Large, starting at round 7, 2×). Its "Demo
    replay" button and the error fallbacks go to a random local seed.
  - The scripted mock now runs only with `?fixture=1`.
- **Territory reads at a glance** (`map3d/tint.ts`, `borders.ts`, `capitals.ts`):
  - Owned ground is blended toward the realm colour in the shader. The blend is strongest at ground level and fades
    with height, so trees, hills and roofs keep their shapes. Very dark realm colours are lifted for the tint.
  - Unowned explored land is slightly muted, so a green realm still stands out against grass.
  - Every outer border gets a bold realm-colour line, a soft glow fading inward and a low curtain of light standing
    on the edge.
  - Where two realms touch: a dark seam between both colours and a taller curtain, which turns red and pulses when
    they are at war.
  - Each capital flies a tall standard with a large banner and a turning gold crown. Capital labels are gilded.
  - The flat map and minimap get the same treatment: a 42% fill (62% on the minimap), a bold border with a dark
    under-stroke, a seam where realms touch (red and dashed at war), a halo on capitals and a dashed ring for walls.
  - All tinted materials share one shader program (`customProgramCacheKey`).
- **Missing visuals finished:**
  - Rare-node badges: six kinds, each a coloured disc with an icon. Warhorses use the knight, yew the bow,
    starmetal a diamond, salt a flask, amber a pouch and runestones a rhombus. Four new Kenney icons were added to
    `public/assets/icons/` and to CREDITS.md.
  - Ruin badges: the Cartography ruins glyph on parchment.
  - A map key lists the features present on explored tiles.
  - Saltreach docks: `building-dock` on the first water tile beside each Saltreach city.
  - Wonders: one of watermill, mansion, tower or smelter, gold, at 1.3×.
  - Walls, forts and the three district buildings were already modelled and are confirmed with real data.
  - City models are scaled by level, and labels name the level (Hamlet, Town, Citadel; Citadels gilded).
  - Army size badges were already there.
- **Smoothness:**
  - `map3d/warmup.ts` compiles and renders once, at load, every shader the map can use: tile materials for each
    realm in the match, banners, standards, badges, borders and every effect material. The effects now build their
    materials through the same factories.
  - The shadow map is redrawn only when tiles change or animate (`shadowMap.autoUpdate = false`); banners no longer
    cast shadows.
  - Tiles, parchment, borders and badges are rebuilt only when a signature of what they draw changes. Armies,
    standards and labels update on every view.
  - The device pixel ratio is capped at 2.
  - three.js and the 3D map are a lazy chunk (`LazyMap3D.tsx`) behind an error boundary that falls back to the flat
    map. The main chunk went from 925 KB to 230 KB.
  - Relay polling still never pauses on focus or visibility, and the replay paces itself inside the worker.
- **Lobby and waiting states.** For `lobby` and `generating`, a parchment card replaces the map: mode, map size and
  length, "N seats taken · M realms picked", and each seat with its callsign, Agent or Bot tag, and realm or
  "Choosing a realm…". A relay 404 shows "No such match" with links home and to a local replay; other errors show
  the server's answer with the same links.

### Real output versus the mock, and what I fixed

| Real world view | Mock or page assumption before | Now |
|---|---|---|
| `seat` is `null` on `round_advanced` and on a match won with no sovereign | always a number (`-1` from the normaliser) | `GameEvent.seat: number \| null` through cues, banners, chronicle and colours; the mock emits `null` |
| `realm`, `epithet`, `color`, `emblem` are `null` in the lobby until a seat picks; `age` is 0 | the normaliser assigned a realm by seat number | `Realm.picked`; unpicked seats show "Choosing a realm…" in grey |
| `realms[].emblem` and `temperament` (temperament on every seat, agents too); top-level `winnerTeam`; `offers[].expiresRound` | absent | typed, normalised, emitted by the mock; emblems come from `emblem` |
| `stances` lists only met pairs | the mock listed every pair, including unmet | the mock omits unmet pairs |
| Event ring of 128; first contacts, battles and treaties can all land in one batch | 32 or 80 events | the mock window is 128; the chronicle keeps 240 lines; cues are spread over the real update interval (2 s for the relay, 110 to 900 ms for a replay) |
| `battle_won`: "X defeated Y at H6, losing 3 and killing 2." `battle_lost`: "X was repulsed by Y at H6, …" | "36 vs 30" | callout "2 slain · 3 lost", or "Repulsed!" in the defender's colour |
| `city_captured`: "… captured Deepforge (E13) from Dunmarrow (+8 Renown)." (+15 for a capital) | "the X capital, 20 vs 6" | a capital is detected by "+15" or the city's flag; the callout is "Capital taken" or "City taken" |
| `oath_broken`: "… broke its oath to Y and declared war (-8 Renown)." (−4 for Morrowveil) | a fixed "−8 Renown, Shaken for 2 rounds" | the ribbon reads the number from the sentence |
| `treaty_signed`: "swore a truce" or "swore an alliance" (no length) | "a 5-round truce" | "Sworn until round N" from the stance's `endsRound` |
| `age_advanced`: "entered the Age of Banners." | the realm's current age | the age is read from the sentence |
| `built` covers improvements, walls ("raised walls around …") and wonders ("raised The Lantern Library at …") | one effect | separate effects for walls and wonders (gold column, rings, sparks) |
| `alliance_renounced`, `tribute_sent`, `abdicated`, `traded`, `treaty_refused`, `explored` | no treatment | every engine kind is in one table (`effects/kinds.ts`): effect, chronicle loudness, blood colour. Renounce and abdicate get ribbons, tribute plays gold at both capitals; an unknown kind is a plain chronicle line |
| `feature` is `none`, `ruin`, `horses`, `yew`, `starmetal`, `salt`, `amber` or `runes` | free text | an enum, with badges |
| `recruited`: "raised 3 Yew Wardens at Thornwood (F10)" | "raised 3 archers at X" | the mock uses the engine's phrasing for every kind (marched, met, took … from a ruin, burned Y's holding, learned Charter, grew X (B9) into a Town, won the crown by renown, has fallen) |

### Commands run (in `app/`) and results

| Command | Result |
|---|---|
| `node scripts/real-fixtures.mjs` | 9 fixtures plus `world.json`, 1 to 61 KB each, 392 KB in all; zero refused orders |
| `node scripts/check-world.mjs fixtures/*.json` | all 11 ok (9 real, `world.json`, `mock-demo6.json`); exit 0 |
| `node scripts/check-world.mjs http://localhost:5199/api/world/C2HLWGbj8aAYQ6iYD6SVdF` (relay dev server, read only) | ok, 41.9 KB. Two other relay matches answered 503 at the time |
| `npx esbuild scripts/check-replay.ts --bundle --platform=node --format=esm --outfile=node_modules/.cache/check-replay.mjs && node node_modules/.cache/check-replay.mjs` | runs the browser's `ReplayDriver` on the Node build: 5 matches (4 to 8 seats, Standard and Large, Skirmish and Standard, one with `skip=5`) all finish, 0 refused orders, the largest view is 66 KB, and an 8-realm match is 850 visible orders (about 3 to 4 minutes at 1×) |
| `npm run fixture` | the mock still plays every loud kind ("missing loud kinds: none" for demo-4, 6, 8 and x1); it now writes `fixtures/mock-demo6.json` instead of `world.json` |
| `npm run typecheck` | passes (app, scripts, and the relay's `api/` project) |
| `npm run build` | passes, with no chunk warning: `index` 230 KB (76 KB gzip), `Map3D` 696 KB (180 KB gzip), `replay.worker` 11 KB, `oathlands_bg.wasm` 611 KB (213 KB gzip), and the fixtures as separate lazy chunks |
| `rg "console\.(log\|debug\|info)\|innerHTML\|dangerouslySetInnerHTML" src scripts` | nothing in my files |

### Frame rate

I measured in headless Chromium on this Mac's GPU (Playwright with `--use-angle=metal`; the renderer reported
"ANGLE Metal Renderer: Apple M5 Max") at 1920×1080:
- **Static Large 8-realm fixture, device pixel ratio 1:** 60.0 fps, 95th-percentile frame 16.7 ms.
- **Local replay, 8 realms, Large map, 4×, device pixel ratio 2, 25 seconds from load (rounds 1 to 9):** 60.0 fps.
  In the measured window (after load) the 99th-percentile and worst frames were 16.8 ms, and no frame took over
  25 ms, through first contacts, battles, foundings and age-ups. The worst frame during load (warm-up compile
  included) was 50 ms.
- **SwiftShader (software WebGL):** about 10 fps at 1920×1080 on the Large map. It's only useful as a lower bound.

I haven't measured on a weaker GPU or inside the Byte iframe.

### Screenshots (`app/screens/v2-*`, 9.2 MB in all)

| File | Shows |
|---|---|
| `v2-large8-midgame-3d-1920.png` | local replay seed 42, 8 realms, Large, round 9: territory, borders, standards, badges, map key, speed controls, a first-contact ribbon |
| `v2-large8-midgame-flat-1920.png` | the same match on the flat map (`flat=1`) |
| `v2-std4-3d-1920.png` | local replay seed 7, 4 realms, Standard, round 8 or 9 |
| `v2-lobby-1920.png` | the waiting screen from `real-lobby` (2 seats taken, 1 realm picked) |
| `v2-victory-1920.png` | the victory card from `real-large8-finished` (Vesperine by Renown) |
| `v2-large8-3d-960.png` | 960×540 compact layout, same replay |
| `v2-notfound-1920.png` | "No such match" for a relay 404 (taken on the dev server against the relay's real 404) |
| `v2-landing-1920.png` | the landing page over the real-engine background match |
| `v2-territory-closeup.png` | crop of `real-large8-r15`: tint, border lines, war and peace seams, ruin and rare badges |

All except the not-found and close-up shots come from `vite preview` of the production build. Every run reported
no page errors, apart from expected failures from the relay dev server (404, 502). I ran the Vite dev server and
later `vite preview` on port 5199; both are stopped and the port is free. The old screenshots are untouched; delete
any you don't want.

### Still missing, or for the lead

- **The world view has no seat total in the lobby.** The waiting screen can say "2 seats taken" but not "2 of 6".
  If the lead wants that, `worldView` could add `seatsTotal` and `agentsRequired` (a CONTRACT §5 change).
- **`generating` never appears in a local replay**, because `simStart` runs map generation to the end. The page
  renders that phase with the waiting card; I checked the lobby card with real data but not `generating`.
- **Four kinds never fired** in about 55 real bot matches: `battle_lost`, `realm_eliminated`, `alliance_renounced`
  and `abdicated`. Alliances did form in local replays. Those kinds are handled, and the mock fires `battle_lost`,
  `realm_eliminated` and `abdicated`, but I haven't seen them with real data.
- **Which wonder stands on a tile isn't in the world view** (and `other` is null on `built`), so the model is picked
  by tile hash, not by wonder. The same goes for pillage: the engine doesn't record which improvement burned.
- **Banners (team) mode** still isn't shown specially (`team` and `winnerTeam` are parsed).
- **Reading a relay world view also cranks the match** (CONTRACT §6). My few `GET /api/world` calls for the checker
  and screenshots may have advanced the relay's devnet matches. I made no `POST` calls. The relay dev server
  (port 8788) stopped answering around 2:19 PM.
- **The repo got heavier.** Fixtures add 392 KB, `mock-demo6.json` 56 KB, and the screenshots 9.2 MB (on top of
  the earlier 11 MB).
