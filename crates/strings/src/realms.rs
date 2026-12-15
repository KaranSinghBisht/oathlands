//! Realm names, epithets, colours, emblems, unique units, powers and city names (`docs/REALMS.md`).

pub const REALM_NAMES: [&str; 8] = [
    "Aurevane",
    "Dunmarrow",
    "Thistlemere",
    "Ashkar",
    "Vesperine",
    "Saltreach",
    "Halloway",
    "Morrowveil",
];

pub const REALM_EPITHETS: [&str; 8] = [
    "The Gilded League",
    "The Iron Holds",
    "The Greenwardens",
    "The Windsworn",
    "The Lamplit Order",
    "The Tide Wardens",
    "The Hearth Crowns",
    "The Veiled Court",
];

pub const REALM_COLOURS: [&str; 8] = [
    "#E2B33C", "#6F8FB3", "#3F9B5A", "#E0682E", "#9267D6", "#2FA6A0", "#C8414B", "#4B4E7A",
];

pub const REALM_EMBLEMS: [&str; 8] = [
    "scales", "anvil", "stag", "horse", "lantern", "wave", "wheat", "crescent",
];

/// (engine unit index, display name) of each realm's unique unit.
pub const UNIQUE_UNITS: [(usize, &str); 8] = [
    (0, "Free Blades"),
    (0, "Holdguard"),
    (1, "Yew Wardens"),
    (2, "Windriders"),
    (1, "Lamplighters"),
    (0, "Tidemen"),
    (0, "Levy"),
    (2, "Veilblades"),
];

/// One of each realm's unique unit, indexed like `UNIQUE_UNITS`.
pub const UNIQUE_UNITS_ONE: [(usize, &str); 8] = [
    (0, "Free Blade"),
    (0, "Holdguard"),
    (1, "Yew Warden"),
    (2, "Windrider"),
    (1, "Lamplighter"),
    (0, "Tideman"),
    (0, "Levy"),
    (2, "Veilblade"),
];

pub const REALM_POWERS: [&[&str]; 8] = [
    &[
        "Markets give +2 more gold and trade routes +1 more",
        "The first tribute you receive each round is increased by 10%, unless it comes from an ally or teammate",
        "Free Blades replace Spears: they cost 3 gold and eat gold, not grain",
    ],
    &[
        "Mines give +1 iron",
        "Forts and walls cost half and defend at x1.75",
        "Holdguard replace Spears: x1.5 when defending",
    ],
    &[
        "Lumber camps give +1 timber",
        "Armies in forest fight at x1.25 and are hidden unless an enemy is next to them",
        "Yew Wardens replace Archers: strength 4",
    ],
    &[
        "Rider-only armies move 3 tiles and ignore supply",
        "Pillage loot doubled",
        "Windriders replace Riders: they cost 4 grain and no gold",
    ],
    &[
        "+1 lore per city",
        "Research costs 5% less",
        "Ruins give double",
        "Lamplighters replace Archers: their army sees 1 tile further",
    ],
    &[
        "Cities next to water give +5 gold",
        "Armies may cross water next to land for one round",
        "Tidemen replace Spears: they cost 3 grain, and the enemy gets no terrain bonus when they attack from water",
    ],
    &[
        "Farms give +1 grain",
        "City upgrades cost 30% less",
        "City cap +1",
        "Levy replace Spears: they cost 3 grain",
    ],
    &[
        "Sees every treaty and offer, and the stock and army sizes of met realms",
        "Sight +1",
        "Oathbreaking costs 4 Renown and 1 round of Shaken",
        "Veilblades replace Riders: x1.4 attacking an army outside a city or fort",
    ],
];

/// Realms for a first-time ruler, with the reason the advisers give in the lobby. Ordered by how well a seat that
/// follows the advisers finishes with each realm (mean rank over 500 four-seat Skirmish matches per realm, the same
/// order in both seat orders; `.omc/audit2/adviser-quality/realms-final*.md`, Dec 15), best first.
pub const NEWCOMER_REALMS: [(u8, &str); 8] = [
    (6, "Halloway: cheap Levy, richer farms and an extra city; hard to starve"),
    (4, "Vesperine: more lore and double ruin rewards; steady growth"),
    (7, "Morrowveil: sees every treaty and the stock of realms it meets"),
    (2, "Thistlemere: strong archers, and armies hide in forest"),
    (0, "Aurevane: rich in gold, but its Free Blades eat gold"),
    (1, "Dunmarrow: cheap walls and Holdguard; forgiving when attacked"),
    (3, "Ashkar: fast riders and double pillage; for a raider"),
    (5, "Saltreach: coastal cities earn gold; armies may cross water"),
];

/// Eight city names per realm, capital first.
pub const CITY_NAMES: [[&str; 8]; 8] = [
    [
        "Goldmere",
        "Scalewick",
        "Tollgate",
        "Brasshaven",
        "Coinfall",
        "Ledger's Rest",
        "Fairweight",
        "Lowmarket",
    ],
    [
        "Anvilhold",
        "Deepforge",
        "Greystone",
        "Hammerfall",
        "Cinderkeep",
        "Irongate",
        "Slagmoor",
        "Bellows Rest",
    ],
    [
        "Thornwood",
        "Mossgate",
        "Fernhollow",
        "Antlerford",
        "Briarwatch",
        "Yewdell",
        "Oakenshade",
        "Bramblemere",
    ],
    [
        "Emberhold",
        "Gallowind",
        "Ashenreach",
        "Hoofmarch",
        "Cindersteppe",
        "Sandspur",
        "Kestrel's Perch",
        "Dustwhirl",
    ],
    [
        "Lanternfall",
        "Candlemoor",
        "Inkwell",
        "Wickhaven",
        "Gloamreach",
        "Vellumgate",
        "Starquill",
        "Lumen's Rest",
    ],
    [
        "Tidecrest",
        "Brinehold",
        "Gullhaven",
        "Saltmarsh",
        "Wavebreak",
        "Driftmoor",
        "Kelpford",
        "Harbourlight",
    ],
    [
        "Hearthstead",
        "Sheafton",
        "Millbrook",
        "Barleycross",
        "Oastwick",
        "Furrowdale",
        "Haymere",
        "Kindlecote",
    ],
    [
        "Duskmantle",
        "Whisperhall",
        "Shadegate",
        "Velvetmoor",
        "Moonward",
        "Hushwater",
        "Gloamcourt",
        "Cloakwell",
    ],
];
