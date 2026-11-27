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
