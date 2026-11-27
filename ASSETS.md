# Third-party assets

Every third-party file shipped with Oathlands is listed here. All art is CC0 1.0 and all fonts are SIL Open Font
License 1.1. None of them requires attribution; we credit them anyway. The shipped copies live in
`app/public/assets/`, with a per-file list in `app/public/assets/CREDITS.md`. The original downloads were kept outside
the repository (`assets-src/` is gitignored).

## Art (Kenney, www.kenney.nl, CC0 1.0)

Licence: https://creativecommons.org/publicdomain/zero/1.0/

| Pack | Version | Source | Used for | Files shipped |
|---|---|---|---|---|
| Hexagon Kit | 2.0 | https://kenney.nl/assets/hexagon-kit | Terrain, cities, improvements, districts, walls, ports, docks and wonders on the 3D map | 33 GLB models in `models/` and the colour map `models/Textures/colormap.png` |
| Board Game Icons | 1.1 | https://kenney.nl/assets/board-game-icons | Unit icons on army banners, resource, Renown and treaty icons, rare-node badges | 23 SVGs in `icons/`. Changed: a `viewBox` was added to each so it scales |
| Cartography Pack | 1.0 | https://kenney.nl/assets/cartography-pack | Parchment for unexplored tiles, ink sketches, ruin glyph, compass | `carto/parchmentBasic.png`, `treePines.png`, `rocksMountain.png`, `lake.png`, `ruins.png`, `compass.png` |
| Fantasy UI Borders | 1.0 | https://kenney.nl/assets/fantasy-ui-borders | Frames for the side panels | `ui/panel-border-014.png`, `ui/panel-border-011.png`, `ui/divider-fade-003.png` (tinted in the browser at run time) |

The realm colours are painted at run time onto an in-memory copy of the Hexagon Kit colour map. The file on disk is
unchanged.

## Fonts (SIL Open Font License 1.1)

| Font | Copyright | Source | Used for | Files shipped |
|---|---|---|---|---|
| Cinzel (variable weight) | 2020 The Cinzel Project Authors | https://github.com/NDISCOVER/Cinzel | Titles and realm names | `fonts/Cinzel-wght.ttf`, licence `fonts/OFL-Cinzel.txt` |
| Alegreya Sans (Regular, Medium, Bold) | 2013 The Alegreya Sans Project Authors | https://github.com/huertatipografica/Alegreya-Sans | Text and numbers | `fonts/AlegreyaSans-Regular.ttf`, `-Medium.ttf`, `-Bold.ttf`, licence `fonts/OFL-AlegreyaSans.txt` |

## Made for this project

The eight realm emblems (`app/src/emblems/glyphs.tsx`), the favicon, the army banners, borders, effects and every
other visual not listed above were drawn in code for Oathlands during the hackathon.

## Libraries

Code dependencies are declared in `Cargo.toml`, `Cargo.lock`, `app/package.json` and `app/package-lock.json`, each
under its own licence.
