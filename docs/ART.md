# Oathlands: art direction and asset set

Written Fri Nov 27, 2026. Every pack below was downloaded today into `game/assets-src/` and its own licence file read
✅. Nothing here needs attribution, but `game/ASSETS.md` will credit all of it. Re-read each licence before
submitting.

## 1. Style decisions (locked)

| Decision | Choice | Why |
|---|---|---|
| Map look | Low-poly 3D hex diorama: Kenney's Hexagon Kit, lit softly, tilted camera | It has exactly the pieces this game needs (castle, village, farm, mine, market, tower, walls, forest, hills, mountain, water) in one consistent style |
| Unexplored land | Parchment hexes with ink sketches (Cartography Pack) | The map draws itself as realms explore. It makes fog readable at a glance and is the visual hook of the video |
| Armies | A banner in the realm's colour with a unit icon and a size badge | Readable at stream size; tiny soldier models are not |
| Realm identity | Colour, an emblem, and recoloured roofs on that realm's buildings | The kit paints from one small colour-map texture, so one recoloured copy per realm tints every roof |
| Interface | Parchment panels with drawn borders; Cinzel for titles, Alegreya Sans for text and numbers | Reads as a war table, stays legible small |
| Renderer | three.js for the 3D map; an SVG flat-hex map as fallback and minimap | Byte embeds the page in an iframe; if WebGL fails there, the flat map still shows the match |
| Sound | None required. Optional clicks and a horn on big events | Byte says the screen must not depend on audio ✅ |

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
the shipped site.

## 3. What draws what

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
| Saltreach city by water | `building-port`, `building-dock` beside it |
| Wonder | `building-watermill`, `unit-mansion`, `unit-tower`, `building-smelter`, `bridge`, drawn 1.6× with a gold tint |
| Ruin | `stone-rocks` with the Cartography `runis` glyph floating above |
| Rare node | The terrain tile with an icon badge above it |
| Spears / Archers / Riders | Icons `sword` / `bow` / `chess_knight` on the army banner |
| Army size | `tag_shield_1` … `tag_shield_10`, then a drawn number |
| Grain / Timber / Iron / Gold / Lore | `resource_wheat` / `resource_lumber` / `resource_iron` / `dollar` / `book_open` |
| Renown / Orders / Age | `award` / `hexagon` / `hourglass` |
| War / Truce / Alliance | `sword` / `lock_closed` / `crown_a`; a broken oath uses `suit_hearts_broken` |
| Capital marker | `crown_b` above the city |
| Unexplored tile | Flat hex textured with `parchmentBasic`, sometimes with `treePines`, `rocksMountain` or `lake` in ink |

## 4. Drawn in code

| Thing | How |
|---|---|
| Realm colour maps | Copy `variation-a.png` once per realm and repaint its roof cells with the realm colour from `REALMS.md` |
| Realm emblems | Eight small SVGs written by hand: scales, anvil, stag, horse, lantern, wave, wheat sheaf, crescent |
| Banners | A pole and a cloth plane in the realm colour; icon and size as a label above |
| Borders | A coloured rim and a faint wash on owned tiles; a thicker line where two realms touch |
| Treaty web | SVG: eight emblems in a ring with coloured lines |
| Battle, pillage, capture, age-up effects | Short particle bursts and a camera nudge; no extra art |
| Reason bubbles | HTML labels anchored to the acting tile |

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
| Only five obvious wonder models | Wonders are tier 3; scaled and tinted kit pieces are enough |
| Music for the video | Not chosen yet ❓. Pick a CC0 track on Saturday; the page itself ships silent |
