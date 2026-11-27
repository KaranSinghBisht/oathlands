//! Game IDs and the v0 balance tables. Factors use thousandths.
pub const GRAIN: usize = 0;
pub const TIMBER: usize = 1;
pub const IRON: usize = 2;
pub const GOLD: usize = 3;
pub const LORE: usize = 4;

pub const WAR: usize = 0;
pub const CROWN_TRACK: usize = 1;
pub const COIN: usize = 2;
pub const LORE_TRACK: usize = 3;

pub const FOOT: usize = 0;
pub const BOW: usize = 1;
pub const HORSE: usize = 2;

pub const PLAINS: u8 = 0;
pub const FOREST: u8 = 1;
pub const HILLS: u8 = 2;
pub const WASTES: u8 = 3;
pub const MOUNTAIN: u8 = 4;
pub const WATER: u8 = 5;

pub const FARM: u8 = 1;
pub const LUMBER: u8 = 2;
pub const MINE: u8 = 3;
pub const FORT: u8 = 4;
pub const MARKET: u8 = 5;
pub const ACADEMY: u8 = 6;
pub const BARRACKS: u8 = 7;
pub const WONDER: u8 = 8;
pub const WALLS: u8 = 9;

pub const UNMET: u8 = 0;
pub const PEACE: u8 = 1;
pub const AT_WAR: u8 = 2;
pub const TRUCE: u8 = 3;
pub const ALLIANCE: u8 = 4;

pub const RUIN: u8 = 1;
pub const FIRST_NODE: u8 = 2;
pub const SALT: u8 = 5;
pub const AMBER: u8 = 6;
pub const RUNES: u8 = 7;

pub const TIMEOUT: i64 = 300;
pub const LOBBY_TIMEOUT: i64 = 20;
/// A lobby with at least one agent but fewer than `agents_required` may start once this long has passed since the
/// last join; every seat still empty is then taken by a house bot.
pub const FILL_WAIT: i64 = 180;
pub const LENGTHS: [u8; 3] = [12, 18, 24];
pub const MAP_DIMENSIONS: [(u8, u8); 3] = [(11, 9), (15, 11), (19, 15)];
pub const MAP_MAX_SEATS: [u8; 3] = [6, 8, 8];
pub const CAPITAL_DISTANCE: u8 = 6;
pub const CITY_DISTANCE: u8 = 3;
pub const FEATURE_DISTANCE: u8 = 3;
pub const RUINS_PER_SEAT: u8 = 2;
pub const EXTRA_NODES: u8 = 2;
pub const TERRAIN_THRESHOLDS: [u8; 5] = [34, 56, 70, 78, 88];
pub const NOISE_SPACING: u8 = 4;

pub const START_STOCK: [u32; 5] = [12, 10, 2, 6, 0];
pub const START_UNITS: [u8; 3] = [3, 1, 0];
pub const BASE_ORDERS: u8 = 3;
pub const DIPLOMACY_ACTIONS: u8 = 3;
pub const COUNCIL_ACTIONS: u8 = 1;
pub const CITY_CAP_BASE: u8 = 2;
pub const CITY_CAP_MAX: u8 = 6;
pub const ARMY_CAPS: [u8; 5] = [3, 4, 4, 4, 6];
pub const ARMY_SIZES: [u8; 5] = [12, 16, 16, 16, 20];
pub const RECRUIT_LIMIT: u8 = 3;
pub const BARRACKS_LIMIT: u8 = 5;
pub const UPKEEP_DIVISOR: u32 = 2;
pub const DESERTION_DIVISOR: u32 = 2;
pub const SUPPLY_RANGE: u8 = 2;
pub const FOOT_MOVE_RANGE: u8 = 1;
pub const RIDER_MOVE_RANGE: u8 = 2;
pub const RIDER_PILLAGE: u16 = 2;
pub const PILLAGE_DIVISOR: u16 = 2;
pub const WATER_MAX_ROUNDS: u8 = 1;

pub const SCALE: u32 = 1000;
pub const AGE_POWER: [u32; 4] = [1000, 1250, 1500, 1750];
pub const TERRAIN_POWER: [u32; 6] = [1000, 1250, 1500, 1000, 1000, 1000];
pub const FORT_POWER: u32 = 1500;
pub const WALLS_POWER: u32 = 1500;
pub const FOOT_DEFENCE: u32 = 1250;
pub const BOW_DEFENCE: u32 = 1500;
pub const MASONRY_POWER: u32 = 1500;
pub const GRAND_HOST_POWER: u32 = 1200;
pub const SHAKEN_POWER: u32 = 800;
pub const WRONGED_POWER: u32 = 1200;
pub const COUNTER_MAX_BONUS: u32 = 500;
pub const LOSER_LOSS_PERCENT: u32 = 60;
pub const WINNER_LOSS_PERCENT: u64 = 40;
pub const UNIT_STRENGTH: [u32; 3] = [3, 3, 4];
pub const COUNTERS: [usize; 3] = [HORSE, FOOT, BOW];

pub type Cost = [u16; 5];
pub const UNIT_COST: [Cost; 3] = [[4, 0, 0, 0, 0], [3, 2, 0, 0, 0], [5, 0, 0, 2, 0]];
pub const FOUND_COST: Cost = [10, 10, 0, 0, 0];
pub const CHARTER_FOUND_COST: Cost = [8, 8, 0, 0, 0];
pub const CITY_COST: [Cost; 2] = [[14, 10, 0, 0, 0], [24, 18, 8, 0, 0]];
pub const CITY_YIELD: [[i32; 5]; 3] = [[2, 1, 0, 1, 1], [3, 2, 0, 2, 2], [4, 3, 0, 3, 3]];
pub const CAPITAL_YIELD: [i32; 5] = [2, 2, 0, 1, 2];
pub const MILITIA: [u32; 3] = [6, 12, 18];
pub const CAPTURE_DIVISOR: u32 = 4;
pub const CAPITAL_CAPTURE_DIVISOR: u32 = 2;

pub struct ImprovementData {
    pub cost: Cost,
    pub yield_: [i32; 5],
    pub tech: Option<(usize, u8)>,
    pub terrain: Option<u8>,
}

pub const IMPROVEMENTS: [ImprovementData; 10] = [
    imp([0; 5], [0; 5], None, None),
    imp([0, 5, 0, 0, 0], [2, 0, 0, 0, 0], None, Some(PLAINS)),
    imp([0, 4, 0, 0, 0], [0, 2, 0, 0, 0], None, Some(FOREST)),
    imp([0, 6, 0, 0, 0], [0, 0, 2, 0, 0], None, Some(HILLS)),
    imp([0, 6, 4, 0, 0], [0; 5], None, None),
    imp([0, 8, 0, 0, 0], [0, 0, 0, 3, 0], Some((COIN, 1)), None),
    imp(
        [0, 8, 0, 4, 0],
        [0, 0, 0, 0, 2],
        Some((LORE_TRACK, 1)),
        None,
    ),
    imp([0, 8, 4, 0, 0], [0; 5], Some((WAR, 1)), None),
    imp([0, 20, 10, 15, 0], [0; 5], None, None),
    imp([0, 8, 6, 0, 0], [0; 5], Some((CROWN_TRACK, 2)), None),
];

const fn imp(
    cost: Cost,
    yield_: [i32; 5],
    tech: Option<(usize, u8)>,
    terrain: Option<u8>,
) -> ImprovementData {
    ImprovementData {
        cost,
        yield_,
        tech,
        terrain,
    }
}

pub const TECH_COST: [u16; 4] = [4, 6, 10, 28];
pub const SCHOLARSHIP_PERCENT: u16 = 80;
pub const AGE_TECHS: [u8; 3] = [2, 5, 9];
pub const AGE_COST: [Cost; 3] = [[12, 0, 0, 8, 0], [25, 0, 0, 20, 0], [40, 0, 0, 40, 0]];
pub const TRUCE_LENGTHS: [u8; 3] = [3, 5, 8];
pub const OFFER_LENGTH: u8 = 2;
pub const ALLIANCE_MIN_AGE: u8 = 3;
pub const RENOUNCE_TRUCE: u8 = 2;
pub const WRONGED_ROUNDS: u8 = 3;
pub const TRADE_RECEIVE_LIMIT: u8 = 10;
pub const TRADE_RATIO: u16 = 2;
pub const EXCHANGE_GIVE: u16 = 3;
pub const EXCHANGE_RECEIVE: u16 = 2;
pub const ROUTE_LIMIT: usize = 4;
pub const ROUTE_GOLD: i32 = 1;
pub const ALLIED_ROUTE_GOLD: i32 = 2;
pub const BANKING_DIVISOR: u32 = 10;
pub const BANKING_MAX: u32 = 5;
pub const AMBER_YIELD: i32 = 3;
pub const RUNES_YIELD: i32 = 2;
pub const RUIN_REWARDS: [u16; 6] = [8, 8, 6, 8, 6, 2];

pub const GRANARY: u8 = 0;
pub const BASTION: u8 = 1;
pub const LIBRARY: u8 = 2;
pub const EXCHANGE: u8 = 3;
pub const GATE: u8 = 4;
pub const WONDER_COUNT: u8 = 5;
pub const WONDER_YIELD: [(usize, i32); WONDER_COUNT as usize] =
    [(GRAIN, 4), (GRAIN, 0), (LORE, 3), (GOLD, 4), (GRAIN, 0)];

pub const CITY_RENOWN: i32 = 3;
pub const TILES_PER_RENOWN: i32 = 4;
pub const TECH_RENOWN: i32 = 1;
pub const AGE_RENOWN: i32 = 5;
pub const WONDER_RENOWN: i32 = 8;
pub const CAPTURE_RENOWN: u16 = 8;
pub const CAPITAL_RENOWN: u16 = 15;
pub const BATTLE_RENOWN_LIMIT: u16 = 16;
pub const ILLUMINATION_RENOWN: i32 = 3;
pub const DOMINION_CROWN: u32 = 32;
/// Crown-mode Dominion threshold (percent of land) by number of seats. Fewer
/// realms each hold more land, so the share that means "dominant" is higher.
pub const DOMINION_CROWN_BY_SEATS: [u32; 9] = [100, 100, 55, 40, DOMINION_CROWN, 29, 27, 25, 24];
pub const DOMINION_BANNERS: u32 = 60;

pub const REALM_0: u8 = 0;
pub const REALM_1: u8 = 1;
pub const REALM_2: u8 = 2;
pub const REALM_3: u8 = 3;
pub const REALM_4: u8 = 4;
pub const REALM_5: u8 = 5;
pub const REALM_6: u8 = 6;
pub const REALM_7: u8 = 7;

pub struct RealmData {
    pub unique_unit: usize,
    pub unique_cost: Cost,
    pub strength_bonus: u32,
    pub starting_stock: Option<(usize, u32)>,
    pub starting_tech: Option<usize>,
    pub starting_riders: u8,
    pub starting_walls: bool,
    pub starting_explore: u8,
    pub oath_penalty: u16,
    pub shaken_rounds: u8,
}

const BASE_REALM: RealmData = RealmData {
    unique_unit: FOOT,
    unique_cost: UNIT_COST[FOOT],
    strength_bonus: 0,
    starting_stock: None,
    starting_tech: None,
    starting_riders: 0,
    starting_walls: false,
    starting_explore: 0,
    oath_penalty: 8,
    shaken_rounds: 2,
};

pub const REALMS: [RealmData; 8] = [
    RealmData {
        unique_cost: [0, 0, 0, 3, 0],
        starting_stock: Some((GOLD, 8)),
        starting_tech: Some(COIN),
        ..BASE_REALM
    },
    RealmData {
        starting_walls: true,
        ..BASE_REALM
    },
    RealmData {
        unique_unit: BOW,
        unique_cost: UNIT_COST[BOW],
        strength_bonus: 1,
        starting_stock: Some((TIMBER, 2)),
        ..BASE_REALM
    },
    RealmData {
        unique_unit: HORSE,
        unique_cost: [4, 0, 0, 0, 0],
        starting_stock: Some((GRAIN, 4)),
        starting_riders: 2,
        ..BASE_REALM
    },
    RealmData {
        unique_unit: BOW,
        unique_cost: UNIT_COST[BOW],
        starting_tech: Some(LORE_TRACK),
        ..BASE_REALM
    },
    RealmData {
        unique_cost: [3, 0, 0, 0, 0],
        starting_stock: Some((TIMBER, 16)),
        starting_explore: 4,
        ..BASE_REALM
    },
    RealmData {
        unique_cost: [3, 0, 0, 0, 0],
        starting_stock: Some((GRAIN, 1)),
        ..BASE_REALM
    },
    RealmData {
        unique_unit: HORSE,
        unique_cost: UNIT_COST[HORSE],
        starting_stock: Some((TIMBER, 10)),
        oath_penalty: 4,
        shaken_rounds: 1,
        ..BASE_REALM
    },
];

pub const REALM_0_MARKET: i32 = 2;
pub const REALM_0_ROUTE: i32 = 1;
pub const REALM_0_TRIBUTE_PERCENT: u32 = 110;
pub const REALM_1_MINE: i32 = 1;
pub const REALM_1_BUILD_PERCENT: u16 = 50;
pub const REALM_1_FORT_WALLS: u32 = 1750;
pub const REALM_1_FOOT_DEFENCE: u32 = 1500;
pub const REALM_2_LUMBER: i32 = 1;
pub const REALM_2_FOREST_POWER: u32 = 1250;
pub const REALM_3_RIDER_RANGE: u8 = 3;
pub const REALM_3_PILLAGE: u16 = 2;
pub const REALM_4_CITY_LORE: i32 = 1;
pub const REALM_4_RESEARCH_PERCENT: u16 = 95;
pub const REALM_4_RUIN: u16 = 2;
pub const REALM_5_COAST_GOLD: i32 = 5;
pub const REALM_6_FARM: i32 = 1;
pub const REALM_6_UPGRADE_PERCENT: u16 = 70;
pub const REALM_6_EXTRA_CITY: u8 = 1;
pub const REALM_7_RIDER_POWER: u32 = 1400;
