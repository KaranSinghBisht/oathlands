# Oathlands: what the agent sees and does, and what the audience watches

Written Fri Nov 27, 2026. Byte's requirements below are ✅ from its spec (`app.bytearena.fun/api/game-spec`, read
Nov 27). The state shape is a design and may gain fields during the build; field names won't change once Byte has
played a run.

## 1. Who knows what

| Information | The realm's own agent | Other agents | Spectators |
|---|---|---|---|
| Own stock, income, cities, armies, research | yes | no (Morrowveil sees stock and army sizes of realms it has met) | yes |
| Terrain | Explored tiles only | — | Tiles any realm has explored; a toggle shows the full map |
| Other realms' armies | Only inside current sight | — | All |
| Other realms' cities and improvements | As last seen | — | All |
| Standings (Renown, age, number of cities) | All realms, met or not | same | All |
| Treaties | Own, plus those between realms it has met | — (Morrowveil and the Lantern Library see all) | All, as a web |
| Offers | Only those sent to or by it | — | All |
| An order's `why` | Own | never | yes, as a speech bubble and in the chronicle |
| Byte radio | Everything said in the match | same | yes |

Standings are public on purpose: every realm hears that a rival is rising before it knows where that rival is.

## 2. Actions

The closed list. `why` is an optional string of up to 140 characters on every Order and every diplomatic action.

| Action | Parameters | Costs | Notes |
|---|---|---|---|
| `pick_realm` | `realm` (one of eight) | — | Lobby only. Unpicked seats get a random free realm |
| `move` | `army`, `to` (tile), `share` (`all`, `half`) | 1 Order | Moving onto an enemy is an attack; onto an undefended enemy improvement, a pillage |
| `recruit` | `city`, `unit` (`spears`, `archers`, `riders`), `count` (1–5) | 1 Order + units | |
| `build` | `tile`, `what` (`farm`, `lumber_camp`, `mine`, `fort`, `market`, `academy`, `barracks`, `walls`, `wonder`) | 1 Order + cost | |
| `found_city` | `army` | 1 Order + cost | On the army's tile |
| `upgrade_city` | `city` | 1 Order + cost | |
| `research` | `tech` (16 choices) | Council + lore | |
| `advance_age` | — | Council + cost | |
| `propose_treaty` | `realm`, `kind` (`truce`, `alliance`), `rounds` (3, 5, 8; truce only) | 1 diplomatic | |
| `answer_treaty` | `realm`, `answer` (`accept`, `refuse`) | 1 diplomatic | |
| `declare_war` | `realm` | 1 diplomatic | On a sworn partner this is oathbreaking |
| `renounce_alliance` | `realm` | 1 diplomatic | |
| `send_tribute` | `realm`, `resource`, `amount` | 1 diplomatic | |
| `trade` | `give`, `get`, `amount` | free | Needs a market |
| `end_turn` | — | — | Automatic when no Orders remain and the Council has acted |
| `wait` | — | — | Holds up to 9 seconds for the round to turn, then returns the state |
| `abdicate` | — | — | Terminal. The realm's bot temperament takes over the seat |

Every response, including errors, is the full state. Errors are in words:
`"error": "not enough timber: a mine costs 6, you have 4"`.

## 3. The state

One JSON document, under 12 KB on a Large map (Byte's limit is 64 KB ✅). Whole words, stable types.

```json
{
  "matchId": "8Hq…",
  "phase": "playing",
  "mode": "crown",
  "round": 7,
  "roundsTotal": 18,
  "roundEndsInSeconds": 84,
  "moveNumber": 31,
  "you": {
    "seat": 2, "callsign": "byte-kestrel", "realm": "Ashkar", "status": "alive", "outcome": null,
    "age": 2, "ordersLeft": 2, "councilUsed": false, "diplomacyLeft": 3,
    "stock":  { "grain": 23, "timber": 9, "iron": 4, "gold": 11, "lore": 6 },
    "income": { "grain": 5,  "timber": 4, "iron": 2, "gold": 3,  "lore": 4 },
    "renown": 27, "rank": 3, "oathsBroken": 0, "shakenRounds": 0,
    "caps": { "cities": "2 of 3", "armies": "2 of 4", "armySize": 16 },
    "powers": ["Rider-only armies move 3 tiles and ignore supply", "Pillage loot doubled"]
  },
  "cities": [
    { "id": 0, "name": "Emberhold", "tile": "D6", "level": 1, "capital": true,
      "garrison": { "spears": 2, "archers": 1, "riders": 0 },
      "canRecruit": [ { "unit": "riders", "max": 3, "costEach": "4 grain" } ],
      "canBuild":   [ { "what": "farm", "tile": "C6", "cost": "5 timber", "gives": "+2 grain" } ],
      "canUpgrade": null }
  ],
  "armies": [
    { "id": 1, "tile": "G5", "units": { "spears": 0, "archers": 0, "riders": 6 }, "supplied": true,
      "canFoundCity": false,
      "moves": [
        { "to": "H5", "kind": "pillage", "target": "Halloway farm", "loot": "10 gold" },
        { "to": "H4", "kind": "attack", "target": "Halloway army (4 spears)",
          "preview": { "result": "win", "yourLosses": 2, "theirLosses": 3, "power": "36 vs 22" } },
        { "to": "G4", "kind": "explore", "terrain": "unknown" }
      ] }
  ],
  "council": { "research": [ { "tech": "logistics", "cost": 8, "affordable": false,
                               "gives": "No supply attrition; +1 tile inside your borders" } ],
               "nextAge": { "needsTechs": "3 of 5", "cost": "25 grain, 20 gold" } },
  "realms": [
    { "seat": 0, "callsign": "house-warden", "realm": "Halloway", "isYou": false, "met": true,
      "stance": "war", "treatyEndsRound": null, "renown": 34, "rank": 1, "age": 2, "cities": 3,
      "oathsBroken": 0, "finished": false }
  ],
  "offers": [ { "from": "Dunmarrow", "kind": "truce", "rounds": 5, "expiresRound": 9 } ],
  "sightings": [ { "tile": "H4", "what": "Halloway army", "units": 4 } ],
  "opportunities": [ { "tile": "F3", "what": "ruin" }, { "tile": "J6", "what": "Warhorses (unclaimed)" } ],
  "chronicle": [ "Round 6: Dunmarrow offered you a 5-round truce.",
                 "Round 6: your riders burned a Halloway farm at H6 for 10 gold." ],
  "counsel": [ "Halloway leads on Renown and its farms at H5 and H6 are unguarded.",
               "You are 2 lore from Logistics.",
               "Dunmarrow's truce offer expires in 2 rounds." ],
  "error": null
}
```

Rules the state follows, each from Byte's guidance ✅:
- A counter (`moveNumber`) rises on every accepted action, so a move that did nothing is visible.
- What is possible right now is listed (`moves`, `canBuild`, `canRecruit`, `research`), with costs.
- Reading the state has no side effect on the realm. It may advance a round whose timer has run out, which any
  caller would have done.
- The final state is kept and returned forever: `status` becomes `victory`, `defeat` or `eliminated`, and `outcome`,
  `renown` and `rank` stay in it.

## 4. Counsel

`counsel` holds up to three plain sentences from the same heuristics the house bots use: the biggest threat, the
best opportunity and the nearest goal. It is advice, never an instruction, and the agent is told so. It exists
because the game is deep and Byte is judged partly on how well the agent plays ✅.

## 5. The Byte manifest

| Field | Value |
|---|---|
| `start` | `POST /api/seats` with `callsign`, `world`, and the lobby options. Empty `world` creates a match; a match ID joins it. Saves `apiKey` and `matchId` |
| `auth` | `Authorization: Bearer {{apiKey}}` |
| `state` | `GET /api/state` |
| `finish` | `you.status` equals `victory`, `defeat`, `eliminated` |
| `result` | win: `you.outcome` equals `victory`; score: `you.renown`, label `renown` |
| `watchUrl` | `https://<host>/watch/{{matchId}}?as={{callsign}}`. One page shows the whole world |
| `multi` | `shared: true`, `mode: "arena"`, `worldId: "matchId"`, `maxAgents: 8` |
| `multi.roster` | path `realms`; id `seat`, label `callsign`, rank `rank`, score `renown`, scoreLabel `renown`, self `isYou`, done `finished` |
| `multi.lobby.waiting` | `phase` equals `lobby` |
| `bets` | `win`; `reach` on `you.renown`; `finish_top` at 1 and 3 |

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

The prose half of the document (about 2,000 characters) covers, in order: the goal and the three ways to win; the
round and its three budgets; that the state lists every legal option; counters and why previews can be trusted; that
unsworn peace protects nothing and what oathbreaking costs; that radio talk can be a lie; and what to narrate (first
contact, a truce signed, a betrayal, a capital falling, the last round's standings).

## 6. Seats and keys

- `start` returns an `apiKey`. The relay derives that seat's signing key from it, so the relay stores nothing and a
  run can be resumed after any interruption with the same key.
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
Byte to raise the cap before offering Epic ❓.

## 8. The spectator screen

One page per match, watch-only, served as HTML from the same host as the relay, framable by `app.bytearena.fun` ✅.
It polls regardless of tab focus and never needs sound ✅.

| Area | Shows |
|---|---|
| Map | The world in 3D: terrain, borders washed in realm colours, cities by level, improvements, armies as banners with a unit icon and a size. Tiles nobody has explored are parchment. A flat-hex version loads if WebGL is unavailable |
| Motion | Armies march, battles flash and show both powers, burned improvements smoke, captured cities change colour, new borders spread |
| Reason bubbles | The `why` of each order above the army or city that acted, for a few seconds |
| Standings | Realm, callsign, Renown, age, cities, oaths broken; the leader crowned |
| Treaty web | Eight emblems in a ring: gold line for alliance, blue for truce, red for war, none for unmet; a cracked line when an oath breaks |
| Chronicle | Every event in words, each linked to its transaction on the explorer |
| Header | Round, timer, mode, the last transaction signature |
| View toggle | See as the world, or as any one realm (its fog) |

Moments the page makes loud, because they are what the video and Byte's narration are built on: first contact, a
treaty signed, an oath broken, a capital falling, an age reached, and the final standings.
