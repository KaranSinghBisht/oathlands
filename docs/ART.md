# Oathlands: art direction and asset set

Written Fri Nov 27, 2026; updated the same evening to describe the site as built (`app/src`, `progress/web.md`). Every
pack below was downloaded into `game/assets-src/` (gitignored) and its own licence file read ✅. Nothing here needs
attribution, but `ASSETS.md` credits all of it, and `app/public/assets/CREDITS.md` lists every shipped file. Re-read
each licence before submitting.

## 1. Style decisions (locked)

| Decision | Choice | Why |
|---|---|---|
| Map look | Low-poly 3D hex diorama: Kenney's Hexagon Kit, lit softly, tilted camera | It has exactly the pieces this game needs (castle, village, farm, mine, market, tower, walls, forest, hills, mountain, water) in one consistent style |
| Unexplored land | Parchment hexes with ink sketches (Cartography Pack) | The map draws itself as realms explore. It makes fog readable at a glance and is the visual hook of the video |
| Armies | A banner in the realm's colour with a unit icon and a size badge | Readable at stream size; tiny soldier models are not |
| Realm identity | Colour, an emblem, and recoloured roofs on that realm's buildings; owned ground tinted toward the realm colour | The kit paints from one small colour-map texture, so one recoloured copy per realm tints every roof |
| Interface | Parchment panels with drawn borders; Cinzel for titles, Alegreya Sans for text and numbers | Reads as a war table, stays legible small |
| Renderer | three.js for the 3D map; an SVG flat-hex map as fallback and minimap | Byte embeds the page in an iframe; if WebGL fails there, the flat map still shows the match |
| Sound | None. The page ships silent | Byte says the screen must not depend on audio ✅ |

## 2. The set

| Pack | Version | Licence | Files | Used for | Where |
|---|---|---|---|---|---|
| Kenney Hexagon Kit | 2.0 | CC0 ✅ | 73 GLB models, 2 colour maps | Terrain, cities, improvements, decoration | `assets-src/kenney-hexagon-kit/` |
| Kenney Board Game Icons | 1.1 | CC0 ✅ | 250 icons, SVG and PNG | Unit, resource and interface icons | `assets-src/kenney-board-game-icons/` |
| Kenney Cartography Pack | 1.0 | CC0 ✅ | 85 ink glyphs, 5 parchment textures | Unexplored tiles, panels, title screen | `assets-src/kenney-cartography-pack/` |
| Kenney Fantasy UI Borders | 1.0 | CC0 ✅ | 140 panel and border pieces | Panel frames | `assets-src/kenney-fantasy-ui-borders/` |
| Cinzel | variable | SIL OFL 1.1 ✅ | 1 font | Titles, realm names | `assets-src/fonts/cinzel/` |
| Alegreya Sans | Regular, Medium, Bold | SIL OFL 1.1 ✅ | 3 fonts | Text and numbers | `assets-src/fonts/alegreya-sans/` |

The four zips are kept in `assets-src/_downloads/`. Total on disk: about 25 MB. Only the files in §3 are copied into
the shipped site (`app/public/assets/`, about 2.8 MB): 33 Hexagon Kit models and the default colour map, 23 icons,
6 Cartography files, 3 border pieces and the four font files.

## 3. What draws what

As built. Where the build differs from the plan, the plan is in brackets.

| Game thing | Model or icon |
|---|---|
| Plains | `grass` |
| Forest | `grass-forest` |
| Hills | `grass-hill` (in a realm), `stone-hill` (unowned) |
| Wastes | `sand`, `sand-rocks`, `sand-desert` picked by tile hash |
| Mountain | `stone-mountain`, `stone-rocks` |
| Water | `water`, with `water-rocks` and `water-island` picked by tile hash |
| Hamlet | `building-house` or `building-cabin` |
| Town | `building-village` |
| Citadel | `building-castle` |
| Walls | `building-walls` around the city tile |
| Farm | `building-farm`, `building-sheep`, `building-mill` picked by tile hash |
| Lumber camp | `dirt-lumber` |
| Mine | `building-mine` |
| Fort | `building-tower` |
| Market | `building-market` |
| Academy | `building-wizard-tower` |
| Barracks | `building-archery` |
| Saltreach city by water | `building-port` for a Saltreach hamlet beside water; `building-dock` on the first water tile beside each Saltreach city |
| Wonder | One of `building-watermill`, `unit-mansion`, `unit-tower`, `building-smelter`, picked by tile hash (the world view doesn't say which wonder stands there), gold, 1.3× [plan: 1.6×, and `bridge`, which is loaded but not drawn] |
| Ruin | `stone-rocks` once explored, with a badge of the Cartography `ruins` glyph on parchment; the ink glyph while unexplored |
| Rare node | The terrain tile with a coloured disc badge: `chess_knight` (warhorses), `bow` (yew), `suit_diamonds` (starmetal), `flask_full` (salt), `pouch` (amber), `rhombus` (runestones). A map key lists the features on explored tiles |
| Spears / Archers / Riders | Icons `sword` / `bow` / `chess_knight` on the army banner (the dominant unit) |
| Army size | A drawn number on the badge [plan: `tag_shield_1` … `tag_shield_10`; not used] |
| Grain / Timber / Iron / Gold / Lore | `resource_wheat` / `resource_lumber` / `resource_iron` / `dollar` / `book_open` |
| Renown / Orders / Age | `award` / `hexagon` / `hourglass` |
| War / Truce / Alliance | `sword` / `lock_closed` / `crown_a`; a broken oath uses `suit_hearts_broken` |
| Capital marker | A tall standard with a large banner in the realm colour and a turning gold crown, drawn in code; gilded label |
| City level | Models scaled by level; labels say Hamlet, Town or Citadel (Citadels gilded) |
| Unexplored tile | Flat hex textured with `parchmentBasic`, sometimes with `treePines`, `rocksMountain` or `lake` in ink |

## 4. Drawn in code

| Thing | How |
|---|---|
| Realm colour maps | Copy the kit's default `colormap.png` once per realm and repaint the roof cell (column 1, bottom row: pixels x 32–64, y 384–512) with the realm colour from `REALMS.md`; the dressed-stone cell (x 352–384) is blended 38% toward it, so citadels and walls carry it too. (The plan said `variation-a.png`, which turned out to be the snow palette.) |
| Realm emblems | Eight small SVGs written by hand: scales, anvil, stag, horse, lantern, wave, wheat sheaf, crescent |
| Banners | A pole, a gold finial and a swallow-tail cloth in the realm colour that waves in a vertex shader; icon and size as a badge above. Banners tween between polls with a small hop |
| Territory | Owned ground blended toward the realm colour in the shader, strongest at ground level so trees and roofs keep their shapes; unowned explored land slightly muted |
| Borders | A bold realm-colour line on every outer edge with a soft inward glow and a low curtain of light; where two realms touch, a dark seam and a taller curtain that turns red and pulses at war |
| Treaty web | SVG: eight emblems in a ring with coloured lines |
| Battle, pillage, capture, age-up effects | Short particle bursts, rings, light columns and a camera nudge; no extra art. Point lights come from a fixed pool of three, and every shader is compiled once at load so the first effect doesn't stall |
| Reason bubbles | HTML labels anchored to the acting tile, in the realm colour, 6 seconds each, at most 3 at once |
| Panel frames | The Fantasy UI Borders pieces are white; they are tinted to ink or gilt on a canvas at run time |
| Flat map | The same information in SVG: terrain colours, parchment for unexplored tiles, a 42% owner fill, bold borders, a red dashed seam at war, city and army glyphs. Used when WebGL fails, with `flat=1`, and as the minimap |

## 5. Not used, and why

| Considered | Why not |
|---|---|
| Kenney Hexagon Pack (2D) | Mixes modern, western and sci-fi buildings; no coherent medieval set |
| Kenney Medieval RTS, Tiny Battle | Square-grid top-down; unit sprites too small to read at map scale |
| Packs with "free to use, no redistribution" terms | The repo must be public ✅, which redistributes the files. CC0 and OFL only |

## 6. Gaps

| Gap | Fill |
|---|---|
| No soldier models | Banners with icons (§1). Decided, not a workaround |
| Only five obvious wonder models | Wonders are tier 3; four scaled, gold-tinted kit pieces are used |
| Music for the video | Not chosen yet ❓. Pick a CC0 track on Saturday; the page itself ships silent |
| Frame rate | 60 fps at 1920×1080 on an Apple M5 Max for a Large 8-realm map; about 10 fps in software WebGL. Not measured on a weaker GPU or inside the Byte iframe ❓ |
