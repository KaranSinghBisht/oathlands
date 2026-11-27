# Oathlands: the world, the realms and the names

Written Fri Nov 27, 2026. All names are original and yours to change; code IDs never change, and display text lives
in one strings file. Numbers are **v0** and are tuned by the balance run (`RULES.md` §15): a realm that fails the
run gets different numbers, not a different identity.

## 1. The world

The High Throne of the Oathlands has stood empty since the last sovereign died without an heir. The old law says the
crown passes to whichever realm the others will kneel to, or can no longer refuse. Eight realms remember that law.
Each begins in its own valley, knowing nothing of where the others are.

That is the whole story the game needs: why everyone starts alone, why there is one crown, and why an oath matters.

## 2. The eight realms

Each realm has **traits** (always on), one **unique unit** that replaces a standard one, and a **start bonus**.

| Realm | Epithet | Colour | Emblem | Plays as |
|---|---|---|---|---|
| **Aurevane** | The Gilded League | Gold `#E2B33C` | Scales | Trader who buys armies and friends |
| **Dunmarrow** | The Iron Holds | Steel `#6F8FB3` | Anvil | Fortress realm that can't be dug out |
| **Thistlemere** | The Greenwardens | Forest `#3F9B5A` | Stag | Forest ambusher with the best archers |
| **Ashkar** | The Windsworn | Ember `#E0682E` | Horse | Raider who starves you before fighting you |
| **Vesperine** | The Lamplit Order | Violet `#9267D6` | Lantern | Scholar racing through the ages |
| **Saltreach** | The Tide Wardens | Teal `#2FA6A0` | Wave | Mariner who arrives from the side you didn't guard |
| **Halloway** | The Hearth Crowns | Crimson `#C8414B` | Wheat sheaf | Wide farming realm with many cities and cheap levies |
| **Morrowveil** | The Veiled Court | Midnight `#4B4E7A` | Crescent | Schemer who knows every secret and breaks oaths cheaply |

### Aurevane, the Gilded League
- **Traits:** markets give +2 more gold. Each trade route gives +1 more. The first tribute you receive each round is
  increased by 10% (rounded down), unless it comes from a sworn ally or a teammate; later tributes that round arrive
  at face value. (The limit stops two partners from growing their stock by passing the same gold back and forth.)
- **Unique unit, Free Blades** (replaces Spears): cost 3 gold instead of 4 grain, and their upkeep is paid in gold.
- **Start:** +8 gold; Markets (Coin 1) already known.

### Dunmarrow, the Iron Holds
- **Traits:** mines give +1 iron. Forts and walls cost half and multiply defence by 1.75 instead of 1.5.
- **Unique unit, Holdguard** (replaces Spears): ×1.5 when defending instead of ×1.25.
- **Start:** the capital begins with walls.

### Thistlemere, the Greenwardens
- **Traits:** lumber camps give +1 timber. Armies in forest fight at ×1.25, attacking or defending.
  *Tier 2:* an army in forest is hidden from enemies that are not next to it.
- **Unique unit, Yew Wardens** (replaces Archers): strength 4.
- **Start:** +2 timber.

### Ashkar, the Windsworn
- **Traits:** rider-only armies move 3 tiles and ignore supply attrition. Pillage loot is doubled again.
- **Unique unit, Windriders** (replaces Riders): cost 4 grain and no gold.
- **Start:** 2 Windriders added to the first army; +4 grain.

### Vesperine, the Lamplit Order
- **Traits:** +1 lore per city. Research costs 5% less (at least 1 lore off each level). Ruins give double.
- **Unique unit, Lamplighters** (replaces Archers): the army they are in sees 1 tile further.
- **Start:** Schools (Lore 1) already known.

### Saltreach, the Tide Wardens
- **Traits:** cities next to water give +5 gold. *Tier 2:* armies may move onto water tiles next to land; an army
  on water can't be attacked by other realms and can't stay there more than one round.
- **Unique unit, Tidemen** (replaces Spears): cost 3 grain; no defender bonus for the enemy from terrain when Tidemen attack out
  of water.
- **Start:** everything within 4 tiles of the capital is already explored; +16 timber.

### Halloway, the Hearth Crowns
- **Traits:** farms give +1 grain. City upgrades cost 30% less. City cap +1.
- **Unique unit, Levy** (replaces Spears): cost 3 grain.
- **Start:** +1 grain.

### Morrowveil, the Veiled Court
- **Traits:** sees every treaty and offer in the world, and the stock and army sizes of every realm it has met.
  Sight +1. Oathbreaking costs 4 Renown and 1 round of Shaken instead of 8 and 2.
- **Unique unit, Veilblades** (replaces Riders): ×1.4 when attacking an army that is not in a city or fort.
- **Start:** knows the direction and distance of every capital; +10 timber.

### How the realms pull on each other

| Realm | Strong against | Weak against |
|---|---|---|
| Aurevane | Anyone it can stay at peace with | Early rushes before the gold arrives |
| Dunmarrow | Direct assault | Being out-expanded while it turtles |
| Thistlemere | Anyone who walks into forest | Open plains, riders |
| Ashkar | Wide farm economies | Walls, forts, Holdguard |
| Vesperine | Long matches | Early pressure; small armies |
| Saltreach | Realms with an unguarded lake shore | Landlocked maps |
| Halloway | Short wars of numbers | Raiders burning its farms |
| Morrowveil | Realms that trust it | Being known for what it is |

## 3. House bots

Empty seats are played by bots. Each bot has a temperament; all three use the same rules as agents.

| Temperament | Display name | Behaviour |
|---|---|---|
| `warden` | The Warden | Builds economy and forts, offers truces to stronger neighbours, fights when attacked or when a neighbour is clearly weaker, distracted or running away with the crown |
| `reaver` | The Reaver | Recruits early, masses one army, raids improvements and besieges the softest city of a weak or distracted neighbour; may break one truce in a match for a target too good to wait for |
| `chancellor` | The Chancellor | Rushes Lore and Coin, swears flank truces, allies only against a shared enemy or a runaway leader, and may break one oath in the last three rounds if that wins it the crown |

Every bot holds at most one alliance (two in matches of seven or eight realms), needs a common cause to make one
and renounces it when the cause is gone. Wars start for reasons the bot can see: a shared border, a rare node it
covets, a weaker or distracted neighbour, an oathbreaker, the ally of its enemy or a runaway leader. A Morrowveil bot
of any temperament may break one truce in a match, since its oaths cost it little.

## 4. Names and code IDs

| Thing | Display | Code ID |
|---|---|---|
| The game | Oathlands | `realms` |
| A match | Match | `match` |
| A player slot | Seat | `seat` |
| A faction | Realm | `realm` (0–7 in the table order above) |
| Score | Renown | `renown` |
| Action point | Order | `orders` |
| Research action | Council | `council` |
| Free-for-all mode | Crown | `crown` |
| Team mode | Banners | `banners` |
| Unit types | Spears, Archers, Riders | `foot`, `bow`, `horse` |
| City levels | Hamlet, Town, Citadel | `1`, `2`, `3` |
| Resources | Grain, Timber, Iron, Gold, Lore | `grain`, `timber`, `iron`, `gold`, `lore` |
| Tracks | War, Crown, Coin, Lore | `war`, `crown`, `coin`, `lore` |
| Ages | Hearths, Banners, Crowns, Oaths | `1`–`4` |
| Stances | Unmet, Peace, War, Truce, Alliance | `unmet`, `peace`, `war`, `truce`, `alliance` |
| Penalty states | Oathbreaker, Shaken, Wronged | `oaths_broken`, `shaken`, `wronged` |
| Terrain | Plains, Forest, Hills, Wastes, Mountain, Water | `plains`, `forest`, `hills`, `wastes`, `mountain`, `water` |
| Rare nodes | Warhorses, Yew grove, Starmetal, Salt, Amber, Runestones | `horses`, `yew`, `starmetal`, `salt`, `amber`, `runes` |
| The agent's stated reason | Reason | `why` |
| The event feed | Chronicle | `chronicle` |

City names are drawn per realm from a list of eight (capital first) in the strings file, for example Aurevane:
Goldmere, Scalewick, Tollgate, Brasshaven, Coinfall, Ledger's Rest, Fairweight, Lowmarket.
