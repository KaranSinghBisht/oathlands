use crate::data::*;
use crate::map::hex;
use crate::orders::{realm_id, stance};
use crate::*;

pub fn income(state: &MatchState, seat: u8) -> [i32; 5] {
    if !state.is_living(seat) {
        return [0; 5];
    }
    all_income(state)[usize::from(seat)]
}

pub(super) fn all_income(state: &MatchState) -> [[i32; 5]; MAX_SEATS] {
    let mut yields = [[0; 5]; MAX_SEATS];
    let mut markets = 0u8;
    for tile in &state.tiles[..state.tile_count()] {
        let seat = tile.owner;
        if !state.is_living(seat) {
            continue;
        }
        add(
            &mut yields[usize::from(seat)],
            improvement_income(state, tile),
        );
        if tiers::DISTRICTS && tile.improvement == MARKET {
            markets |= 1 << seat;
        }
    }
    for city in &state.cities {
        if state.is_living(city.owner) {
            add(
                &mut yields[usize::from(city.owner)],
                city_income(state, city),
            );
        }
    }
    for (i, result) in yields.iter_mut().enumerate().take(state.seat_count()) {
        if state.is_living(i as u8) {
            finish_income(state, i, result, markets);
        }
    }
    yields
}

fn add(destination: &mut [i32; 5], values: [i32; 5]) {
    for (sum, added) in destination.iter_mut().zip(values) {
        *sum += added;
    }
}

fn city_income(state: &MatchState, city: &City) -> [i32; 5] {
    let level = usize::from(city.level.clamp(1, 3) - 1);
    let mut result = CITY_YIELD[level];
    if city.capital != 0 {
        add(&mut result, CAPITAL_YIELD);
    }
    match realm_id(state, city.owner) {
        REALM_4 => result[LORE] += REALM_4_CITY_LORE,
        REALM_5
            if hex::around(state, city.tile)
                .any(|n| state.tiles[usize::from(n)].terrain == WATER) =>
        {
            result[GOLD] += REALM_5_COAST_GOLD;
        }
        _ => {}
    }
    result
}

fn improvement_income(state: &MatchState, tile: &Tile) -> [i32; 5] {
    if !tiers::DISTRICTS && matches!(tile.improvement, MARKET | ACADEMY | BARRACKS | WALLS) {
        return [0; 5];
    }
    let id = realm_id(state, tile.owner);
    let mut result = IMPROVEMENTS
        .get(usize::from(tile.improvement))
        .map_or([0; 5], |data| data.yield_);
    let guilds = i32::from(state.realms[usize::from(tile.owner)].techs[COIN] >= 3);
    match tile.improvement {
        FARM => result[GRAIN] += guilds + if id == REALM_6 { REALM_6_FARM } else { 0 },
        LUMBER => result[TIMBER] += guilds + if id == REALM_2 { REALM_2_LUMBER } else { 0 },
        MINE => result[IRON] += guilds + if id == REALM_1 { REALM_1_MINE } else { 0 },
        MARKET if id == REALM_0 => result[GOLD] += REALM_0_MARKET,
        _ => {}
    }
    result
}

fn finish_income(state: &MatchState, i: usize, result: &mut [i32; 5], markets: u8) {
    let realm = &state.realms[i];
    if realm.techs[COIN] >= 4 {
        result[GOLD] += (realm.stock[GOLD] / BANKING_DIVISOR).min(BANKING_MAX) as i32;
    }
    if tiers::RARE_NODES {
        if realm.node_mask & (1 << (AMBER - FIRST_NODE)) != 0 {
            result[GOLD] += AMBER_YIELD;
        }
        if realm.node_mask & (1 << (RUNES - FIRST_NODE)) != 0 {
            result[LORE] += RUNES_YIELD;
        }
    }
    if tiers::WONDERS {
        for (id, (resource, bonus)) in WONDER_YIELD.into_iter().enumerate() {
            if realm.wonder_mask & (1 << id) != 0 {
                result[resource] += bonus;
            }
        }
    }
    if tiers::TRADE_ROUTES && realm.techs[COIN] >= 2 && markets & (1 << i) != 0 {
        result[GOLD] += routes(state, i as u8, markets);
    }
}

fn routes(state: &MatchState, seat: u8, markets: u8) -> i32 {
    let allied = (0..state.seat_count() as u8)
        .filter(|&i| i != seat && markets & (1 << i) != 0 && stance(state, seat, i) == ALLIANCE)
        .count()
        .min(ROUTE_LIMIT);
    let other = (0..state.seat_count() as u8)
        .filter(|&i| {
            i != seat && markets & (1 << i) != 0 && matches!(stance(state, seat, i), PEACE | TRUCE)
        })
        .count()
        .min(ROUTE_LIMIT - allied);
    let bonus = if realm_id(state, seat) == REALM_0 {
        REALM_0_ROUTE
    } else {
        0
    };
    allied as i32 * (ALLIED_ROUTE_GOLD + bonus) + other as i32 * (ROUTE_GOLD + bonus)
}
