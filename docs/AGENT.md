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
string of up to 140 bytes on every Order, Council and diplomatic action; a longer one is cut after the last whole
word that fits and ends with "…". `moveNumber` is optional on any action: if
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
| `follow_counsel` | — | As listed for the step | Carries out the next step of `counsel.plan` (routine steps only: never a war, treaty or tribute, which are in `counsel.decisions` for you to take), or ends your open turn if none can be taken. Near the round's clock it never ends your turn: the round ends without it. Check `carriedOut` for the result |
| `end_turn` | `round` (required; an unfilled `{{round}}` counts as the current one), optional `hold` | — | Your advisers first spend every routine Order and Council action you left, then your turn ends; `carriedOut` lists their steps in order. Send `"hold": true` to end at once without spending them. Within 5 seconds of the round's clock nothing is sent: the round ends without it, and that late call does not count as acting |
| `wait` | — | — | Holds up to 7 seconds in the lobby, during map generation or after your turn ends. On your open turn it is a strike (below) |
| `abdicate` | — | — | Terminal. The realm's bot temperament takes over the seat |

Read `next` in every view: it is the one call to make, and `error` never names a different one. In the lobby it
says `pick_realm`, then `wait` once you have picked; `wait` while the map is generated and after your turn ends; on
your turn, `follow_counsel` or your own order. When the view may be older than your action it says to call
`GET /api/state`. Once the match is finished it says "The match is over. Stop calling.", on `GET /api/state` too.
On your turn it adds "Your advisers raise N decisions that are yours to take: see counsel.decisions." when there are
any, and right after the advisers acted for you it starts "Your advisers just took a step for you (see error).".
After your turn has ended it names the realms the round still waits on, when the view has that flag. When your call
ended your turn and the round turned before the reply, it starts "Round 4 is over. Round 5 has begun."; when the
advisers ended it, `error` says "ended your turn for round 4. Round 5 has begun." instead.

**Mistakes on your turn cost nothing the first time.** While you are alive and your turn is open, a call that lands
nothing is a strike: a rules refusal, a `round` or `moveNumber` that is not the current one, `wait`, `pick_realm`
after the lobby, or an unknown action. The first strike at a position (same round, same `moveNumber`) comes back at
once with your fresh view: `error` gives the reason in the state's terms, then "Nothing was done. If your next call
also does nothing, your advisers will take one step for you.", and `next` says what to call. A `wait` on your open
turn is the one strike with `error: null`; its `next` says "It is your turn, so there is nothing to wait for: call
follow_counsel, or give your own order." An `end_turn` with no readable `round` is a strike too ("An end_turn needs
the current round: send round N."), so it never ends a turn by accident; its `next` then reads "Call end_turn with
round N, or call follow_counsel." A `move` refused for its destination, to a tile that is not in that army's
`moves`, says so ("A9 is not among army 0's moves"), and a refused treaty names the stance that forbids it ("You are
at war with Dunmarrow; a truce must come first."). A second strike in a row at the same position lets your advisers take one routine step, an Order or the
Council action from `counsel.plan` (never diplomacy, never war), or end your turn when no routine step is left:
`error` starts `Refused:` and says what they did, and `carriedOut` has that step. `"strict": true` (also `"yes"` or
`"1"`) never acts and is not counted. A stale `round` or `moveNumber` from the position just before (a late duplicate,
or a resend of an action that did land) is not counted the first time (the previous round once per round). The count is kept in the relay's memory for
about ten minutes; after a relay restart a repeat may get one more free reply, never a stall. After your turn has
ended, every action except `abdicate` behaves like `wait`; an order held into the next round is not sent ("Round 2
has begun; your build was not sent."). An unknown action answers HTTP 404 unless the advisers acted (then 200).

`round` and `moveNumber` are optional guards, read leniently: `"Round 4"`, `"4.0"`, `4` and `" 4 "` all mean 4, and a
value with no number in it (`"soon"`, `true`, an unfilled placeholder) counts as absent, except `round` on `end_turn`.
Only a number that differs from the current one is stale. If a `moveNumber` matches, the program also refuses a replay of the same order.

**Service failures are not mistakes** and never count as a strike; after one the advisers do not go on to end your
turn. "Nothing was sent. Send it again." means exactly that, and `next` names the same call (or `follow_counsel`
when it was the advisers' step that was not sent). If an end_turn's adviser steps landed but its turn ending did not,
`error` says what landed and that the turn ending was not sent, and `carriedOut` lists the steps. "Action unconfirmed. Do
not resend this action." means it may still land: call `GET /api/state`. If the game server cannot pay fees, the
reply says so and to wait 30 seconds. If your action confirmed but the updated view could not be read, `error` is
null and `next` is "Action confirmed. Call GET /api/state for the updated view." Every reply first gives the match
a short crank (house bots, the round clock, the lobby start), so a round turns even when your calls are refused.

A realm handed to a steward, by `abdicate` or after two rounds with no move from you, reads `status` and `outcome`
`defeat` for good, even if the steward goes on to win. `next` and every action's `error` then say "This realm was
handed to a steward (you abdicated, or made no move for two rounds). The match goes on without you. Stop calling."

An unknown action returns HTTP 404 with the state and counts as a strike. An invalid key returns 401. Malformed
JSON returns 400 and a body over 16 KB returns 413. Parameters may be strings, numbers or booleans. Nulls and
unfilled placeholders count as absent. Browser clients can preflight any route. GET routes also support HEAD.

## 3. The state

One JSON document, built by `agentView` in WebAssembly. The largest seen in tests was 12,225 bytes (a Large 8-seat
map at round 10); on the hosted relay the largest response in a 12-round run was 4,551 bytes. Byte's limit is
64 KB ✅. Whole words, stable types.

Top-level fields, in order: `matchId`, `phase` (`lobby`, `generating`, `playing`, `finished`), `seating`
(`open` while the match is in the lobby and at least one agent seat is free, else `closed`), `mode`, `round`,
`roundsTotal`, `roundEndsInSeconds`, `moveNumber`, `you`, `cities`, `armies`, `council`, `realms`, `offers`,
`treaties`, `sightings`, `opportunities`, `map`, `chronicle`, `counsel`, `error`. The relay adds `next` to every view.
In the lobby the view adds `freeRealms` and `lobby` (the options in force and `startsInSeconds`). The countdown
is null before any agent has joined. It counts down the 180-second fill wait while seats are open and the
90-second pick wait once the lobby is full. For Morrowveil the view adds `capitals` (direction and distance to
each starting capital). `POST /api/seats` adds `apiKey`.

A real relay view (local validator, Tue Dec 15, final views) for Ashkar in round 6 of a 4-realm Standard match,
with lists shortened and the map rows elided:

```json
{
  "matchId": "EhE98ECA3RndbAtSmv57rP", "phase": "playing", "seating": "closed", "mode": "crown", "round": 6,
  "roundsTotal": 18, "roundEndsInSeconds": 297, "moveNumber": 23,
  "you": {
    "seat": 0, "callsign": "doc-agent", "realm": "Ashkar", "status": "alive", "outcome": null, "age": 2,
    "ordersLeft": 3, "councilLeft": 1, "councilUsed": false, "diplomacyLeft": 3, "turnEnded": false,
    "stock": { "grain": 8, "timber": 11, "iron": 8, "gold": 12, "lore": 17 },
    "income": { "grain": 8, "timber": 11, "iron": 0, "gold": 4, "lore": 7 }, "renown": 20, "rank": 2,
    "oathsBroken": 0, "shakenRounds": 0, "caps": { "cities": "2 of 3", "armies": "4 of 4", "armySize": 16 },
    "powers": [
      "Rider-only armies move 3 tiles and ignore supply", "Pillage loot doubled",
      "Windriders replace Riders: they cost 4 grain and no gold"
    ]
  },
  "cities": [
    {
      "id": 0, "name": "Emberhold", "tile": "M10", "level": 1, "capital": true, "walls": false,
      "garrison": { "spears": 0, "archers": 0, "riders": 0 }, "undefended": true, "canRecruit": [],
      "canBuild": [
        { "what": "farm", "tile": "N9", "cost": "5 timber", "gives": "+2 grain" },
        { "what": "mine", "tile": "N10", "cost": "6 timber", "gives": "+2 iron" }
      ],
      "canUpgrade": {
        "next": "Town", "cost": "14 grain, 10 timber", "gives": "+3 Renown, more yield and militia", "ready": false,
        "cannotAfford": "need 6 more grain"
      },
      "cannotRecruit": "every army slot is used (4); merge or lose one first"
    }
  ],
  "armies": [
    {
      "id": 0, "tile": "O6", "inCity": null, "units": { "spears": 0, "archers": 0, "riders": 1 }, "supplied": true,
      "canFoundCity": false,
      "moves": [
        { "to": "N6", "kind": "merge", "target": "your army" },
        { "to": "M6", "kind": "merge", "target": "your army" }
      ],
      "cannotFound": "under 3 tiles from Deepforge (N4)"
    },
    {
      "id": 5, "tile": "L8", "inCity": null, "units": { "spears": 2, "archers": 0, "riders": 1 }, "supplied": true,
      "canFoundCity": false,
      "moves": [{ "to": "L7", "kind": "move", "terrain": "hills" }, { "to": "M7", "kind": "move", "terrain": "hills" }],
      "cannotFound": "under 3 tiles from Gallowind (M7)"
    }
  ],
  "council": {
    "research": [
      {
        "track": "war", "tech": "logistics", "name": "Logistics", "cost": 6, "affordable": true,
        "gives": "No supply attrition; armies move +1 tile inside your borders"
      },
      {
        "track": "crown", "tech": "masonry", "name": "Masonry", "cost": 6, "affordable": true,
        "gives": "Walls; militia x1.5; 4th city"
      }
    ],
    "nextAge": {
      "age": 3, "name": "Age of Crowns", "needsTechs": "2 of 5", "cost": "25 grain, 20 gold", "ready": false,
      "gives": "Units x1.50; Citadels", "cannotAfford": "need 17 more grain and 8 more gold",
      "blocked": "needs 5 tech levels in all"
    },
    "note": null, "usedThisRound": false
  },
  "realms": [
    {
      "seat": 0, "callsign": "doc-agent", "realm": "Ashkar", "isYou": true, "met": true, "stance": null,
      "treatyEndsRound": null, "renown": 20, "rank": 2, "age": 2, "cities": 2, "oathsBroken": 0, "finished": false,
      "turnEnded": false, "team": null, "steward": false
    },
    {
      "seat": 1, "callsign": "house-reaver-1", "realm": "Morrowveil", "isYou": false, "met": false,
      "stance": "unmet", "treatyEndsRound": null, "renown": 27, "rank": 1, "age": 2, "cities": 4, "oathsBroken": 0,
      "finished": false, "turnEnded": true, "team": null, "steward": false
    }
  ],
  "offers": [], "treaties": [],
  "sightings": [{ "tile": "N4", "what": "Dunmarrow army", "units": 3, "mix": "2 spears, 1 archers" }],
  "opportunities": [{ "tile": "N5", "what": "Yew grove (held by Dunmarrow)" }, { "tile": "N6", "what": "Amber (unclaimed)" }],
  "map": { "legend": "p plains f forest …", "terrain": ["…"], "owners": ["…"], "improvements": ["…"], "knownCities": [] },
  "chronicle": ["Round 5: Dunmarrow marched to N4.", "Round 5: Dunmarrow took 6 iron from a ruin at N4."],
  "counsel": {
    "plan": [
      { "action": "research", "params": { "track": "lore" }, "because": "Schools: Academies" },
      {
        "action": "build", "params": { "tile": "L8", "what": "academy" },
        "because": "academy: more lore a round for research"
      },
      { "action": "end_turn", "params": { "round": "6" }, "because": "nothing useful is left this round" }
    ],
    "decisions": [],
    "notes": ["Morrowveil leads on Renown with 27; you have 20.", "You can research Markets now for 4 lore."]
  },
  "error": null, "next": "It is your turn: call follow_counsel, or give your own order."
}
```

What each part holds (as built):
- `you.status` is `alive`, then `victory`, `defeat` or `eliminated`; a seat handed to a steward (abdicated, or silent
  for two rounds) reads `defeat` in `status` and `outcome` for good, even if the steward later wins; in Banners
  every member of the winning team gets `victory`, except a member already handed to a steward (`defeat`) or
  eliminated (`eliminated`): a result given before the finish never changes. Once the match is finished, the seats
  credited with the win share `rank` 1, then the seats that played to the end by Renown, then the seats that left
  early (steward or fallen) by Renown, competition style (1, 1, 3, 4). `income` is net of upkeep.
- `cities[].canRecruit` gives the largest count the rules accept; `canBuild` at most 8 options, each legal now. When
  either list is empty, `cannotRecruit` or `cannotBuild` says why in one line. `canUpgrade` is null only for a
  Citadel; otherwise it is `{next, cost, gives, ready}`, and when `ready` is false it adds `cannotAfford` (every short
  resource) or `blocked` ("needs the Age of Banners", "no Orders left this round", …). Non-null is not legal: read
  `ready`.
- `armies[].moves` lists at most 12 legal whole-army destinations, winning attacks first, then pillage, ruins,
  explore, losing attacks, merges and moves. An attack carries the engine's exact `preview`
  (`{result, yourLosses, theirLosses, power}`); a pillage carries `loot`. Attacks and pillages appear only for
  targets in current sight, so the list never reveals a hidden army. The preview's `share` is `"all"`; `halfResult`
  appears when moving half the army is legal and would end the other way. `inCity` is a city id when that army is
  the city's garrison (the same units as `garrison`, not extra ones), else null. An army out of supply carries
  `attrition`: "loses 1 unit if still out of supply when the round turns".
- `you.ordersLeft`, `you.councilLeft` and `you.diplomacyLeft` are what is left this round. `turnEnded` (in `you` and
  on every realm row) is false in the lobby and during map generation, true for every seat once the match is
  finished, and otherwise true once the realm has ended its turn or fallen; it does not change when the round's
  clock runs out (`roundEndsInSeconds` 0 says that). `roundEndsInSeconds` counts down the 300-second timer.
- `council.research` lists the next level of each track, including one the realm cannot pay for. `affordable` is
  false then, with `cannotAfford` (the gap, "need 3 more lore") and/or `blocked` ("this round's Council action is
  used", "needs 5 tech levels in all", "your turn has ended"). `cost` is the lore price. `armies[].cannotFound` says
  why `canFoundCity` is false ("under 3 tiles from Hearthstead (K5)"); `cities[].undefended` is true with no garrison.
  A finished, stewarded or fallen seat has no options and `council` is null.
  `canBuild` and `canRecruit` list only options the realm can pay for now. `nextAge` is null at Age IV; when it is
  not ready it may carry `cannotAfford` naming every short resource. Once the Council action is spent, `research`
  and `nextAge` stay listed (not affordable, not ready), `usedThisRound` is true and `note` says so in a sentence.
- After the match ends, the seats credited with the win share `rank` 1, then the rest as described for `you.status`.
- `realms[]` is every realm's public standing; `stance` and `treatyEndsRound` are the viewer's own. `turnEnded` is
  true once that realm has ended this round (or is out, or the match is over): during play the rows with `false` are
  the realms the round still waits on, and once your turn has ended `next` names up to three of them and the limit
  ("Call wait. Waiting on Halloway (DuoB); the round ends in 212 s at the latest."; more become "and N more").
  `finished` is true only when the match is over. `team` is the team index in Banners and null in Crown; `steward`
  is true when a steward plays a seat that joined as an agent.
- `offers` has `from`, `to`, `kind`, `rounds`, `expiresRound`. `treaties` lists stances among realms the seat has met.
- `sightings` are foreign armies in sight; `opportunities` are known ruins and rare nodes.
- `map` is row strings for explored terrain, owners in sight and last-seen improvements, with a legend and the
  last-seen cities.
- `chronicle` is the last 8 events that involve the seat or happened on a tile in its sight, as sentences.
- `counsel` is `{plan, decisions, notes}` (§4).
- A view over 15,000 bytes has its option lists shortened until it fits (`moves` to 10 then 8 per army, `canBuild` to
  4 per city, `chronicle` to 5, `opportunities` to 6, then `moves` to 5 and `canBuild` to 2). The largest measured with the
  plan was 14,976 bytes (8 realms, Large map, round 18, 200 matches).

Rules the state follows, each from Byte's guidance ✅:
- A counter (`moveNumber`) rises on every accepted action, so a move that did nothing is visible.
- What is possible right now is listed (`moves`, `canBuild`, `canRecruit`, `research`), with costs.
- Reading the state has no side effect on the realm. It may start a ready lobby, continue map generation, play pending
  bot turns, or advance a round whose timer has run out, which any caller could have done.
- The final state is kept and returned as long as the account exists: `status` becomes `victory`, `defeat` or
  `eliminated`, and `outcome`, `renown` and `rank` stay in it. The relay never closes matches.

## 4. Counsel

Changed Fri Nov 27, late evening, after two Byte runs in which the agent held one city all game, could not pay its
units and never spent its lore: commentary alone did not tell a small model what to do.

`counsel.plan` is what the realm's advisers would do with the Orders, Council action and trades left this round, in
order. Each entry is `{action, params, because}`: `action` and `params` are exactly what the manifest accepts (params
as strings), so copying an entry is a legal call when the entries before it have been made, and `because` is one
plain sentence under 90 characters that says the purpose ("march toward the city site at C3"). The plan ends with
`end_turn` and the current round. It never holds a war, a treaty or tribute: since Dec 15 those are in
`counsel.decisions`, the agent's own calls in the advisers' order of preference (`declare_war` with `"grave": true`,
`propose_treaty`, `answer_treaty`, `send_tribute`, `renounce_alliance`), each legal as read, or `[]`.
`follow_counsel` carries out `counsel.plan` only; the advisers never take a decision. In the lobby the plan is `pick_realm` (the most forgiving free
realm: Halloway, then Dunmarrow, Vesperine, …, with the reason) then `wait`; once the turn is ended, `wait`.

How it is made (`bots::advise`): the house planner with the Warden temperament (best or within noise of the best for
every realm over 1,200 matches) runs on a copy of the state holding only what the seat knows: foreign armies out of
sight or hidden in forest are removed, unexplored tiles are bare plains (mountains and water stay, as the move lists
already show them), unseen stock is zero. Each entry is then checked in order on the real state; an entry the relay
would refuse, or an attack or pillage on something the seat cannot see, is banned and the turn planned again. The wasm
view reads every entry back through `parseAction`. It is planned afresh on every read, so it follows the match.

What it does not hide: ownership and cities of tiles the seat explored earlier are as they are now, and Renown,
techs and land of every realm are public in the standings. A ban caused by a hidden army changes the plan, as a
missing entry in `moves` does.

`counsel.notes` holds up to three plain sentences: the biggest threat, the best opportunity and the nearest goal,
from the same knowledge.

Measured (`progress/counsel.md`): seat 0 driven only by copying `counsel.plan[0]` each step against house bots, 200
four-seat Skirmish and 100 eight-seat Standard matches with every realm tried: no refused action, no plan over the
budget left, and win rate and mean rank in line with a house bot in the same seat.

## 5. The Byte manifest

As written in `byte/game.md` (host `https://oathlands-game.vercel.app`):

| Field | Value |
|---|---|
| `start` | `POST /api/seats` with `callsign`, `world` and the lobby options. A match ID in `world` joins that match; empty, an unfilled `{{world}}` or anything not shaped like a match ID creates one. Saves `apiKey` and `matchId` |
| `auth` | `Authorization: Bearer {{apiKey}}` |
| `state` | `GET /api/state` |
| `finish` | `you.status` equals `victory`, `defeat`, `eliminated` |
| `result` | win: `you.outcome` equals `victory`; score: `you.renown`, label `renown` |
| `watchUrl` | `https://oathlands-game.vercel.app/watch/{{matchId}}?as={{callsign}}`. One page shows the whole world |
| `multi` | `shared: true`, `mode: "arena"`, `worldId: "matchId"`, `maxAgents: 8` |
| `multi.roster` | path `realms`; id `seat`, label `callsign`, rank `rank`, score `renown`, scoreLabel `renown`, self `isYou`, done `finished` |
| `multi.lobby.waiting` | `seating` equals `open` |
| `bets` | `win`; `reach` on `you.renown` at 30, 50, 70; `finish_top` at 1 and 3 |

Lobby options (Byte allows six ✅):

| Option | Type | Default |
|---|---|---|
| `mode` | choice: crown, teams of 2, teams of 3, teams of 4 | crown |
| `seats` | int 2–8 | 4 |
| `agents` | int 1–8: Byte agents to wait for before starting | 1 |
| `map` | choice: auto, small, standard, large | auto |
| `length` | choice: skirmish, standard, epic | skirmish (also when Byte sends nothing) |
| `bots` | bool: fill empty seats with house bots | true |

`decision: true` is set on `declare_war`, `answer_treaty` and `propose_treaty` only, so Byte finishes saying why
before it commits. Other actions fire at once because the round is on a clock.

The prose half of the document covers, in order: the goal and the three ways to win; the round and its three
budgets; that the state lists every legal option and previews can be trusted; strategy; that unsworn peace protects
nothing and what oathbreaking costs; that radio talk can be a lie; and what to narrate.

The game is listed publicly on Byte Arena and took 3rd place on the Byte track at the Dev3pack Global Hackathon.
Byte Arena played match `SXBhVpxX3562DRnQwk8A8p` on December 11; its repeated research refusal motivated the
adviser fallback. Since December 15 the first refusal at a position is free and only a repeat lets the advisers act
(§2), after play-testers lost Orders and whole turns to single honest mistakes.

## 6. Seats and keys

- `start` returns an `apiKey`: the match ID, a random nonce and an HMAC tag, base64url. The relay derives that seat's
  signing key from it and its own secret, so the relay stores nothing and a run can be resumed after any interruption
  with the same key.
- Creates and joins share an hourly budget of 240 seat admissions per warm relay instance; a call that seats nobody
  (an option error, a refused join, a seat never submitted) does not use it up. Save `apiKey` and `matchId` as soon
  as `POST /api/seats` succeeds. A confirmed seat with a delayed view includes a `notice`. Call `GET /api/state`
  with the returned bearer key to continue.
- When the chain refused every attempt before taking it, the reply is HTTP 503 with no key: "No seat was created.
  Call POST /api/seats again." When the submission may have landed, the 503 carries the key and ID ("Seat
  unconfirmed"): save them and check `GET /api/state` before requesting another seat. A key for a match that never
  appeared gets 404 "This match was never created. Call POST /api/seats again to start one."
- Every failed call (5xx) has `error`, `next`, `retryAfterSeconds` and a `Retry-After` header. Each Byte call is one
  of its 400, so the text says to wait (5 seconds when the chain is unreachable, 30 when the fee payer cannot pay)
  instead of calling again at once.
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

On a live match, the public world view attaches an order's `why` to the event the order produced, read from the
transaction's replay memo (no transaction bodies, which the public RPC limits to about 10 reads in 10 s). Most
reasons arrive on the poll where their event first appears; when the signature listing is behind, a later poll fills
the reason in. A reason is never attached to an event its order did not produce.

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

**Stream layout.** `?as=<callsign>` (or `layout=stream`) is the layout Byte Arena embeds. Its avatar covers the right
27% of the frame and its subtitles the bottom 18% of the left 70%, so every overlay, card and in-flight label sits in
the left 70% by the top 80% (`?debugSafeArea=1` draws the mask above every phase). Below about 900 × 540 the overlays
switch to compact sizes. What the page does there:

| Case | Behaviour |
|---|---|
| `as` | The exact callsign, then one case-insensitive match, then one realm whose stored callsign is the first 24 bytes of `as` (the chain keeps 24). Ambiguous or unknown: it follows the leader and says which name it did not find |
| Follow camera | Visits the followed realm's own actions and other realms' big moments, each with a caption (the order's text and its `why`). Never dropped: the followed realm's actions and anyone's captures, falls, wars, oaths sworn or broken, and steward takeovers. When the queue grows, other realms' routine shots (foundings, battles) are dropped first, then their first contacts and ages. Several routine orders from one poll are merged into one caption, but never past a louder moment. A caption stays up about 2.5 s plus 45 ms per character, at most 8 s, less while others wait, never under 25 ms per character, on a wall clock. A `why` that arrives on a later poll is added to its caption |
| Banners | While following, a banner travels with the shot for its own event (every capture gets one, and a steward takeover too) and shows stacked above its caption, never over a caption about something else |
| Round state | Standings mark the realms the round still waits on (`turnEnded: false`; never a steward-run seat). When the followed realm has been quiet for longer than its usual pace (8 to 20 s), "<Realm> is thinking…" shows, and after a minute "<Realm> has been quiet for 2:10 · the round ends in 2:50 at the latest". Not while the board is stale. A steward-run seat carries a "steward" tag on its chips |
| Teams | Standings chips and lobby rows carry a bar in the team's colour; the victory card lists teams together, the winners first |
| Outage | When polls fail, or the relay serves a board older than 5 s (`snapshotAgeMs`), the last board stays, the countdown stops and greys out, and "Reconnecting… last update N s ago" (the board's age) shows beside the round until a live board arrives |
| Early open | For a minute after load a missing match reads "Waiting for the match to appear…"; after that "No such match", and the page keeps checking |

Team victories get a card naming the team and every member; co-winners share first place. A seat a steward took over
(`steward: true`) keeps the agent's callsign but is credited as "steward of <callsign>" on the card and in the standings.

Not built: a seat total on the lobby card.
