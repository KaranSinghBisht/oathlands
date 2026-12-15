//! The one strings table. Code IDs stay generic everywhere else; every display name lives here.
#![no_std]
#![forbid(unsafe_code)]

mod realms;

pub use realms::*;

/// Agent-facing unit IDs, indexed like the engine units (0 foot, 1 bow, 2 horse).
pub const UNIT_IDS: [&str; 3] = ["spears", "archers", "riders"];
pub const UNIT_NAMES: [&str; 3] = ["Spears", "Archers", "Riders"];
/// One unit of each kind ("raised 1 Spear").
pub const UNIT_NAMES_ONE: [&str; 3] = ["Spear", "Archer", "Rider"];

pub const RESOURCE_IDS: [&str; 5] = ["grain", "timber", "iron", "gold", "lore"];

pub const TRACK_IDS: [&str; 4] = ["war", "crown", "coin", "lore"];
pub const TRACK_NAMES: [&str; 4] = ["War", "Crown", "Coin", "Lore"];

/// Tech IDs by track then level (level 1 at index 0).
pub const TECH_IDS: [[&str; 4]; 4] = [
    ["drill", "logistics", "siegecraft", "grand_host"],
    ["charter", "masonry", "statecraft", "dominion"],
    ["markets", "caravans", "guilds", "banking"],
    ["schools", "cartography", "scholarship", "illumination"],
];

pub const TECH_NAMES: [[&str; 4]; 4] = [
    ["Drill", "Logistics", "Siegecraft", "Grand Host"],
    ["Charter", "Masonry", "Statecraft", "Dominion"],
    ["Markets", "Caravans", "Guilds", "Banking"],
    ["Schools", "Cartography", "Scholarship", "Illumination"],
];

pub const TECH_EFFECTS: [[&str; 4]; 4] = [
    [
        "4th army; army size 16; barracks",
        "No supply attrition; armies move +1 tile inside your borders",
        "Enemy walls, forts and terrain bonuses halved",
        "Attackers x1.2; armies 5 and 6; army size 20",
    ],
    [
        "3rd city; founding costs 8 grain, 8 timber",
        "Walls; militia x1.5; 4th city",
        "+1 Order a round; 5th city",
        "6th city; Towns get border radius 2",
    ],
    [
        "Markets; trade 2 for 1",
        "Trade routes with realms at peace that have a market",
        "Farms, lumber camps and mines +1",
        "+1 gold per 10 gold held, up to +5",
    ],
    [
        "Academies",
        "Sight +1; ruins and rare nodes within 4 tiles of your borders revealed",
        "Research costs 20% less",
        "+3 Renown; the whole map's terrain is revealed",
    ],
];

pub const AGE_NAMES: [&str; 4] = [
    "Age of Hearths",
    "Age of Banners",
    "Age of Crowns",
    "Age of Oaths",
];
pub const AGE_GIVES: [&str; 4] = [
    "",
    "Units x1.25; Towns; wonders",
    "Units x1.50; Citadels",
    "Units x1.75; +1 Order a round",
];

pub const CITY_LEVELS: [&str; 3] = ["Hamlet", "Town", "Citadel"];

/// Improvement IDs indexed like the engine (0 none … 8 wonder, 9 walls).
pub const IMPROVEMENT_IDS: [&str; 10] = [
    "none",
    "farm",
    "lumber_camp",
    "mine",
    "fort",
    "market",
    "academy",
    "barracks",
    "wonder",
    "walls",
];
pub const IMPROVEMENT_NAMES: [&str; 10] = [
    "nothing",
    "farm",
    "lumber camp",
    "mine",
    "fort",
    "market",
    "academy",
    "barracks",
    "wonder",
    "walls",
];
pub const IMPROVEMENT_GIVES: [&str; 10] = [
    "",
    "+2 grain",
    "+2 timber",
    "+2 iron",
    "Defenders x1.5; sees 2 tiles",
    "+3 gold; market trades",
    "+2 lore",
    "Recruit 5 per Order",
    "+8 Renown and a wonder's power",
    "City defence x1.5",
];

pub const TERRAIN_IDS: [&str; 6] = ["plains", "forest", "hills", "wastes", "mountain", "water"];

/// Feature IDs: 0 none, 1 ruin, 2–7 rare nodes.
pub const FEATURE_IDS: [&str; 8] = [
    "none",
    "ruin",
    "horses",
    "yew",
    "starmetal",
    "salt",
    "amber",
    "runes",
];
pub const FEATURE_NAMES: [&str; 8] = [
    "nothing",
    "ruin",
    "Warhorses",
    "Yew grove",
    "Starmetal",
    "Salt",
    "Amber",
    "Runestones",
];

pub const WONDER_NAMES: [&str; 5] = [
    "The Grand Granary",
    "The Iron Bastion",
    "The Lantern Library",
    "The Golden Exchange",
    "The Wayfarers' Gate",
];

pub const STANCE_IDS: [&str; 5] = ["unmet", "peace", "war", "truce", "alliance"];

pub const TEMPERAMENT_IDS: [&str; 3] = ["warden", "reaver", "chancellor"];
pub const TEMPERAMENT_NAMES: [&str; 3] = ["The Warden", "The Reaver", "The Chancellor"];
pub const BOT_CALLSIGNS: [&str; 3] = ["house-warden", "house-reaver", "house-chancellor"];

pub const PHASE_IDS: [&str; 4] = ["lobby", "generating", "playing", "finished"];
pub const VICTORY_IDS: [&str; 4] = ["none", "conquest", "dominion", "renown"];

pub fn get<'a>(table: &[&'a str], index: usize) -> &'a str {
    table.get(index).copied().unwrap_or("unknown")
}

/// The display name of a unit for a realm, honouring its unique unit.
pub fn unit_name(realm: u8, unit: usize) -> &'static str {
    match UNIQUE_UNITS.get(usize::from(realm)) {
        Some(&(index, name)) if index == unit => name,
        _ => get(&UNIT_NAMES, unit),
    }
}

/// The display name of one unit for a realm, honouring its unique unit ("1 Windrider").
pub fn unit_name_one(realm: u8, unit: usize) -> &'static str {
    match UNIQUE_UNITS_ONE.get(usize::from(realm)) {
        Some(&(index, name)) if index == unit => name,
        _ => get(&UNIT_NAMES_ONE, unit),
    }
}

pub fn realm_name(realm: u8) -> &'static str {
    get(&REALM_NAMES, usize::from(realm))
}

/// A city name for the given realm and ordinal (0 is the capital).
pub fn city_name(realm: u8, ordinal: usize) -> &'static str {
    match CITY_NAMES.get(usize::from(realm)) {
        Some(names) => names.get(ordinal).copied().unwrap_or(names[names.len() - 1]),
        None => "a city",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tables_are_complete() {
        for realm in 0..8u8 {
            assert_ne!(realm_name(realm), "unknown");
            assert_eq!(CITY_NAMES[usize::from(realm)].len(), 8);
            assert!(!REALM_POWERS[usize::from(realm)].is_empty());
        }
        assert_eq!(unit_name(3, 2), "Windriders");
        assert_eq!(unit_name(3, 0), "Spears");
        assert_eq!(unit_name_one(3, 2), "Windrider");
        assert_eq!(unit_name_one(3, 0), "Spear");
        for realm in 0..8 {
            assert_eq!(UNIQUE_UNITS_ONE[realm].0, UNIQUE_UNITS[realm].0, "the same unit in both tables");
        }
        assert_eq!(city_name(0, 0), "Goldmere");
    }

    #[test]
    fn city_names_are_unique() {
        for (i, a) in CITY_NAMES.iter().flatten().enumerate() {
            for b in CITY_NAMES.iter().flatten().skip(i + 1) {
                assert_ne!(a, b);
            }
        }
    }
}
