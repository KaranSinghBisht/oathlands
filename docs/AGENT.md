# Oathlands: what the agent sees and does, and what the audience watches

Written Fri Nov 27, 2026; updated the same evening to describe what was built. Byte's requirements below are ✅ from
its spec (`app.bytearena.fun/api/game-spec`, read Nov 27). The agent view is built by `crates/wasm` (details in
`progress/wasm.md`), served by the relay in `app/api` (`progress/relay.md`), and described to Byte in `byte/game.md`.
Field names are frozen by a test; new fields may be added.

## 1. Who knows what

| Information | The realm's own agent | Other agents | Spectators |
|---|---|---|---|
| Own stock, income, cities, armies, research | yes | no (Morrowveil sees stock and army sizes of realms it has met) | yes |
| Terrain | Explored tiles only | — | Tiles any realm has explored; the view toggle shows one realm's fog |
| Other realms' armies | Only inside current sight, and not Thistlemere armies hidden in forest | — | All |
| Other realms' cities and improvements | As last seen | — | All |
| Standings (Renown, age, number of cities) | All realms, met or not | same | All |
| Treaties | Own, plus those between realms it has met | — (Morrowveil and the Lantern Library see all) | All, as a web |
| Offers | Only those sent to or by it | — (Morrowveil and the Lantern Library see all) | All |
| An order's `why` | Own | never | yes, as a speech bubble and in the chronicle |
| Byte radio | Everything said in the match | same | yes |

Standings are public on purpose: every realm hears that a rival is rising before it knows where that rival is.

The fog is enforced by the relay, which only returns a realm's own view. The match account itself is public, so a
client reading the chain directly sees everything (`ONCHAIN.md` §7).

## 2. Actions

The closed list, as in `byte/game.md`. Each is `POST /api/act/<action>` with string parameters. `why` is an optional
string of up to 140 bytes on every Order, Council and diplomatic action. `moveNumber` is optional on any action: if
given, the program rejects the order unless it matches the realm's move counter, so a retry can't apply twice.

| Action | Parameters | Costs | Notes |
|---|---|---|---|
| `pick_realm` | `realm` (one of eight names) | — | Lobby only. Unpicked seats get a free realm at the start |
| `move` | `army`, `to` (tile), `share` (`all`, `half`) | 1 Order | Moving onto an enemy is an attack; onto an undefended enemy improvement, a pillage |
| `recruit` | `city`, `unit` (`spears`, `archers`, `riders`), `count` (1–5) | 1 Order + units | |
| `build` | `tile`, `what` (`farm`, `lumber_camp`, `mine`, `fort`, `market`, `academy`, `barracks`, `walls`, `wonder`) | 1 Order + cost | |
| `found_city` | `army` | 1 Order + cost | On the army's tile |
| `upgrade_city` | `city` | 1 Order + cost | |
| `research` | `track` (`war`, `crown`, `coin`, `lore`) | Council + lore | Buys the next level of that track |
| `advance_age` | — | Council + cost | |
| `propose_treaty` | `realm`, `kind` (`truce`, `alliance`), `rounds` (3, 5, 8; truce only) | 1 diplomatic | |
| `answer_treaty` | `realm`, `answer` (`accept`, `refuse`) | 1 diplomatic | |
| `declare_war` | `realm` | 1 diplomatic when sworn; free from unsworn peace | On a sworn partner this is oathbreaking |
| `renounce_alliance` | `realm` | 1 diplomatic | The alliance becomes a 2-round truce |
| `send_tribute` | `realm`, `resource` (`grain`, `timber`, `iron`, `gold`), `amount` | 1 diplomatic | |
| `trade` | `give`, `get` (not lore), `amount` (received) | free | Needs a market; 2 for 1 |
| `end_turn` | `round` (optional: the round number from the state) | — | Must be called. If an agent doesn't, the 300-second timer closes the round. With `round`, the relay refuses an `end_turn` meant for a round that is already over ("Round 6 has already begun and you have fresh orders; read the state.") and sends nothing. Automatic end of turn was designed but not built |
| `wait` | — | — | Holds up to 7 seconds for the lobby to fill or the round to turn, then returns the state |
| `abdicate` | — | — | Terminal. The realm's bot temperament takes over the seat |

Every rule refusal is the full state with HTTP 200 and the reason in words:
`"error": "not enough timber: a mine costs 6, you have 4"`. An unknown action is HTTP 404 (with the state); a bad
`apiKey` is 401; a body that is not a JSON object is 400 and one over 16 KB is 413, both without a state. Parameters
may be strings, numbers or booleans; `null` and an unfilled `{{placeholder}}` count as absent.

## 3. The state

One JSON document, built by `agentView` in WebAssembly. The largest seen in tests was 12,225 bytes (a Large 8-seat
map at round 10); on the hosted relay the largest response in a 12-round run was 4,551 bytes. Byte's limit is
64 KB ✅. Whole words, stable types.

Top-level fields, in order: `matchId`, `phase` (`lobby`, `generating`, `playing`, `finished`), `mode`, `round`,
`roundsTotal`, `roundEndsInSeconds`, `moveNumber`, `you`, `cities`, `armies`, `council`, `realms`, `offers`,
`treaties`, `sightings`, `opportunities`, `map`, `chronicle`, `counsel`, `error`. In the lobby the view adds
`freeRealms` and `lobby` (the options in force and `startsInSeconds`); for Morrowveil it adds `capitals` (direction and distance to each starting capital). `POST /api/seats`
adds `apiKey`.

A real view from the engine (Ashkar, round 6 of a 4-realm match), with lists shortened:

```json
{
  "matchId": "8Hq…", "phase": "playing", "mode": "crown", "round": 6, "roundsTotal": 18,
  "roundEndsInSeconds": 300, "moveNumber": 24,
  "you": {
    "seat": 0, "callsign": "doc-agent", "realm": "Ashkar", "status": "alive", "outcome": null,
    "age": 1, "ordersLeft": 3, "councilLeft": 1, "councilUsed": false, "diplomacyLeft": 3, "turnEnded": false,
    "stock":  { "grain": 5, "timber": 14, "iron": 2, "gold": 27, "lore": 6 },
    "income": { "grain": 4, "timber": 10, "iron": 0, "gold": 3, "lore": 4 },
    "renown": 16, "rank": 3, "oathsBroken": 0, "shakenRounds": 0,
    "caps": { "cities": "2 of 3", "armies": "2 of 4", "armySize": 16 },
    "powers": ["Rider-only armies move 3 tiles and ignore supply", "Pillage loot doubled",
               "Windriders replace Riders: they cost 4 grain and no gold"]
  },
  "cities": [
    { "id": 0, "name": "Emberhold", "tile": "G9", "level": 1, "capital": true, "walls": false,
      "garrison": { "spears": 0, "archers": 3, "riders": 3 },
      "canRecruit": [ { "unit": "riders", "max": 1, "costEach": "4 grain", "name": "Windriders" } ],
      "canBuild":   [ { "what": "academy", "tile": "F8", "cost": "8 timber, 4 gold", "gives": "+2 lore" },
                      { "what": "farm", "tile": "F8", "cost": "5 timber", "gives": "+2 grain" } ],
      "canUpgrade": null }
  ],
  "armies": [
    { "id": 0, "tile": "E4", "units": { "spears": 3, "archers": 1, "riders": 2 }, "supplied": true,
      "canFoundCity": false,
      "moves": [ { "to": "E3", "kind": "move", "terrain": "plains" },
                 { "to": "D4", "kind": "move", "terrain": "forest" } ] }
  ],
  "council": {
    "research": [ { "track": "war", "tech": "logistics", "name": "Logistics", "cost": 6, "affordable": true,
                    "gives": "No supply attrition; armies move +1 tile inside your borders" } ],
    "nextAge": { "age": 2, "name": "Age of Banners", "needsTechs": "2 of 2", "cost": "12 grain, 8 gold",
                 "ready": false, "gives": "Units x1.25; Towns; wonders" },
    "note": null
  },
  "realms": [
    { "seat": 1, "callsign": "house-chancellor-1", "realm": "Vesperine", "isYou": false, "met": true,
      "stance": "peace", "treatyEndsRound": null, "renown": 28, "rank": 1, "age": 2, "cities": 3,
      "oathsBroken": 0, "finished": false },
    { "seat": 2, "callsign": "house-chancellor-2", "realm": "Thistlemere", "isYou": false, "met": true,
      "stance": "alliance", "treatyEndsRound": null, "renown": 18, "rank": 2, "age": 2, "cities": 2,
      "oathsBroken": 0, "finished": false }
  ],
  "offers": [],
  "treaties": [ { "a": "Ashkar", "b": "Thistlemere", "stance": "alliance", "endsRound": null } ],
  "sightings": [ { "tile": "G2", "what": "Vesperine army", "units": 4, "mix": "3 spears, 1 archers" } ],
  "opportunities": [ { "tile": "G1", "what": "ruin" }, { "tile": "H1", "what": "Starmetal (held by Vesperine)" },
                     { "tile": "C6", "what": "Yew grove (unclaimed)" } ],
  "map": { "legend": "p plains f forest …", "terrain": ["…"], "owners": ["…"], "improvements": ["…"],
           "knownCities": [] },
  "chronicle": [ "Round 5: Ashkar met Vesperine at G2.", "Round 5: Vesperine founded Inkwell at G2." ],
  "counsel": [ "Vesperine leads on Renown with 28; you have 16.",
               "A ruin lies at G1; the first army there takes its reward.",
               "You have the techs for the Age of Banners; you need 7 more grain and 0 more gold." ],
  "error": null
}
```

What each part holds (as built):
- `you.status` is `alive`, then `victory`, `defeat` or `eliminated`; an abdicated seat reads `defeat`, and in
  Banners every member of the winning team gets `victory`. `income` is net of upkeep.
- `cities[].canRecruit` gives the largest count the rules accept; `canBuild` at most 8 options, each legal now;
  `canUpgrade` is null or `{next, cost, gives}`.
- `armies[].moves` lists at most 12 legal whole-army destinations, winning attacks first, then pillage, ruins,
  explore, losing attacks, merges and moves. An attack carries the engine's exact `preview`
  (`{result, yourLosses, theirLosses, power}`); a pillage carries `loot`. Attacks and pillages appear only for
  targets in current sight, so the list never reveals a hidden army.
- `you.ordersLeft`, `you.councilLeft` and `you.diplomacyLeft` are what is left this round; `you.turnEnded` is true
  once the realm has ended its turn. `roundEndsInSeconds` counts down the 300-second timer.
- `council.research` lists the next level of each track; `nextAge` is null at Age IV. Once the Council action is
  spent, `research` is empty, `nextAge` null and `note` says so in a sentence.
- After the match ends, the winner (or the winning team) has `rank` 1, then the rest by Renown.
- `realms[]` is every realm's public standing; `stance` and `treatyEndsRound` are the viewer's own.
- `offers` has `from`, `to`, `kind`, `rounds`, `expiresRound`. `treaties` lists stances among realms the seat has met.
- `sightings` are foreign armies in sight; `opportunities` are known ruins and rare nodes.
- `map` is row strings for explored terrain, owners in sight and last-seen improvements, with a legend and the
  last-seen cities.
- `chronicle` is the last 8 events that involve the seat or happened on a tile in its sight, as sentences.

Rules the state follows, each from Byte's guidance ✅:
- A counter (`moveNumber`) rises on every accepted action, so a move that did nothing is visible.
- What is possible right now is listed (`moves`, `canBuild`, `canRecruit`, `research`), with costs.
- Reading the state has no side effect on the realm. It may start a ready lobby, continue map generation, play pending
  bot turns, or advance a round whose timer has run out, which any caller could have done.
- The final state is kept and returned as long as the account exists: `status` becomes `victory`, `defeat` or
  `eliminated`, and `outcome`, `renown` and `rank` stay in it. The relay never closes matches.

## 4. Counsel

`counsel` holds up to three plain sentences from the same heuristics the house bots use (`bots::counsel`): the
biggest threat, the best opportunity and the nearest goal. It is advice, never an instruction, and the agent is told
so. It exists because the game is deep and Byte is judged partly on how well the agent plays ✅.

## 5. The Byte manifest

As written in `byte/game.md` (host `https://oathlands-game.vercel.app`):

| Field | Value |
|---|---|
| `start` | `POST /api/seats` with `callsign`, `world` and the lobby options. Empty `world` creates a match; a match ID joins it. Saves `apiKey` and `matchId` |
| `auth` | `Authorization: Bearer {{apiKey}}` |
| `state` | `GET /api/state` |
| `finish` | `you.status` equals `victory`, `defeat`, `eliminated` |
| `result` | win: `you.outcome` equals `victory`; score: `you.renown`, label `renown` |
| `watchUrl` | `https://oathlands-game.vercel.app/watch/{{matchId}}?as={{callsign}}`. One page shows the whole world |
| `multi` | `shared: true`, `mode: "arena"`, `worldId: "matchId"`, `maxAgents: 8` |
| `multi.roster` | path `realms`; id `seat`, label `callsign`, rank `rank`, score `renown`, scoreLabel `renown`, self `isYou`, done `finished` |
| `multi.lobby.waiting` | `phase` equals `lobby` or `generating` |
| `bets` | `win`; `reach` on `you.renown` at 30, 50, 70; `finish_top` at 1 and 3 |

Lobby options (Byte allows six ✅):

| Option | Type | Default |
|---|---|---|
| `mode` | choice: crown, teams of 2, teams of 3, teams of 4 | crown |
| `seats` | int 2–8 | 4 |
| `agents` | int 1–8: Byte agents to wait for before starting | 1 |
| `map` | choice: auto, small, standard, large | auto |
| `length` | choice: skirmish, standard, epic | standard |
| `bots` | bool: fill empty seats with house bots | true |

`decision: true` is set on `declare_war`, `answer_treaty` and `propose_treaty` only, so Byte finishes saying why
before it commits. Other actions fire at once because the round is on a clock.

The prose half of the document covers, in order: the goal and the three ways to win; the round and its three
budgets; that the state lists every legal option and previews can be trusted; strategy; that unsworn peace protects
nothing and what oathbreaking costs; that radio talk can be a lie; and what to narrate.

Status: document written; the hosted relay was verified by a scripted HTTP agent; first Byte run pending (needs the
upload token).

## 6. Seats and keys

- `start` returns an `apiKey`: the match ID, a random nonce and an HMAC tag, base64url. The relay derives that seat's
  signing key from it and its own secret, so the relay stores nothing and a run can be resumed after any interruption
  with the same key.
- The key is named `apiKey`, which Byte masks on stream ✅.
- The roster's `callsign` is exactly the name Byte deployed with, so its avatar sticks to the row ✅.

## 7. Call budget

Byte allows 400 calls per run by default and about two calls per step ✅.

| Per round | Steps |
|---|---|
| Orders | 3 (4–5 late) |
| Council | 1 |
| Diplomacy and trade | about 1 |
| Waits | about 1 |
| **Total** | about 6 steps, 12 calls |

Standard (18 rounds) is about 220 calls. Skirmish about 145. Epic about 300 and more with extra Orders, so we ask
Byte to raise the cap before offering Epic ❓. Measured: the scripted agent in `scripts/play-devnet.mjs` used 59 HTTP
calls for a 12-round match (it plays fewer actions than a careful agent would).

## 8. The spectator screen

As built in `app/src` (`progress/web.md`). One page per match at `/watch/<matchId>`, watch-only, served from the same
host as the relay and framable by `app.bytearena.fun` (`Content-Security-Policy: frame-ancestors`). It polls
`GET /api/world/<matchId>` every 2 seconds regardless of tab focus and makes no sound ✅.

| Area | Shows |
|---|---|
| Map | three.js 3D map: Hexagon Kit terrain, owned ground tinted toward the realm colour, bold realm borders with a seam where realms touch (red and pulsing at war), cities scaled by level, improvements, districts, walls, wonders, rare-node and ruin badges, a standard over each capital. Armies are waving banners with a unit icon and a size. Tiles nobody has explored are parchment with ink sketches; a tile's model rises out of the parchment when first explored. A flat SVG map is used if WebGL fails, with `flat=1`, and always as the minimap |
| Motion | Banners tween between polls; battles flash and show losses; pillage smokes; captures raise a light column in the new owner's colour; foundings, ages, first contacts, treaties and broken oaths each have an effect |
| Announcements | A ribbon for first contact, treaty signed, war declared, oath broken, a capital falling, an age reached, a realm eliminated |
| Reason bubbles | The `why` of each order above its tile for 6 seconds, at most 3 at once |
| Standings | Realm, callsign with Agent or Bot tag, Renown, age, cities, oaths broken; the leader crowned |
| Treaty web | Emblems in a ring: gold for alliance, dashed blue for truce, red for war, grey for peace, none for unmet; dotted for offers; a red crack when an oath breaks |
| Chronicle | Events in words, newest first, with a `tx` link to the explorer when the relay matched a signature. "Key" moments by default, "All" one click away |
| Header | Round, countdown, mode, and the latest transaction signature as an explorer link |
| View toggle | See as the world, or as any one realm (its explored tiles) |
| Lobby | A waiting card with seats, callsigns and picked realms |
| Victory | A full-screen card with the winner, victory kind and top four |

**Local replay.** `/watch/local-<seed>` (options `seats`, `map`, `length`, `skip`, `speed`) runs a whole match in the
browser: a Web Worker loads the WebAssembly engine and plays every seat with the house bots, one order at a time. It
uses the real rules and no chain, and says so in the header. The landing page's background is one of these.

Moments the page makes loud, because they are what the video and Byte's narration are built on: first contact, a
treaty signed, an oath broken, a capital falling, an age reached, and the final standings.

Not built: special display for Banners teams (`team` is read but the page shows Crown's layout), and a seat total on
the lobby card.
