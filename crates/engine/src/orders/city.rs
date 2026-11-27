use crate::data::*;
use crate::event;
use crate::map::{hex, is_land};
use crate::orders::*;
use crate::sight::refresh;

pub(crate) enum CityOrder {
    Recruit {
        slot: usize,
        tile: u16,
        unit: usize,
        count: u8,
        cost: Cost,
    },
    Found {
        slot: usize,
        tile: u16,
        cost: Cost,
    },
    Upgrade {
        city: usize,
        cost: Cost,
    },
}

fn tech(state: &MatchState, seat: u8, track: usize) -> u8 {
    state
        .realms
        .get(usize::from(seat))
        .map_or(0, |realm| realm.techs[track].min(4))
}

pub fn city_cap(state: &MatchState, seat: u8) -> u8 {
    let bonus = if realm_id(state, seat) == REALM_6 {
        REALM_6_EXTRA_CITY
    } else {
        0
    };
    (CITY_CAP_BASE + tech(state, seat, CROWN_TRACK)).min(CITY_CAP_MAX) + bonus
}

pub fn army_cap(state: &MatchState, seat: u8) -> u8 {
    ARMY_CAPS[usize::from(tech(state, seat, WAR))]
}

pub fn army_size_cap(state: &MatchState, seat: u8) -> u8 {
    ARMY_SIZES[usize::from(tech(state, seat, WAR))]
}

pub(crate) fn city_count(state: &MatchState, seat: u8) -> usize {
    state.cities.iter().filter(|c| c.owner == seat).count()
}

pub(crate) fn army_slot(state: &MatchState, seat: u8) -> Result<usize, RuleError> {
    let cap = army_cap(state, seat);
    if state
        .armies
        .iter()
        .filter(|army| army.owner == seat)
        .count()
        >= usize::from(cap)
    {
        return Err(RuleError::ArmyCap(cap));
    }
    state
        .armies
        .iter()
        .position(|army| army.owner == NONE)
        .ok_or(RuleError::Capacity)
}

pub fn recruit_limit(state: &MatchState, city: u8) -> u8 {
    let Ok(record) = lookup_city(state, city) else {
        return 0;
    };
    if tiers::DISTRICTS
        && hex::around(state, record.tile).any(|pos| {
            let t = &state.tiles[usize::from(pos)];
            t.owner == record.owner && t.improvement == BARRACKS && t.claim == city
        })
    {
        BARRACKS_LIMIT
    } else {
        RECRUIT_LIMIT
    }
}

pub(crate) fn validate(
    state: &MatchState,
    seat: u8,
    order: &Order,
) -> Result<CityOrder, RuleError> {
    match *order {
        Order::Recruit { city, unit, count } => recruit(state, seat, city, unit, count),
        Order::FoundCity { army } => found(state, seat, army),
        Order::UpgradeCity { city } => upgrade(state, seat, city),
        _ => Err(RuleError::BadConfig),
    }
}

fn recruit(
    state: &MatchState,
    seat: u8,
    id: u8,
    unit: u8,
    count: u8,
) -> Result<CityOrder, RuleError> {
    let city = lookup_city(state, id)?;
    if city.owner != seat {
        return Err(RuleError::NotOwned);
    }
    let unit = usize::from(unit);
    let mut cost = *UNIT_COST
        .get(unit)
        .ok_or(RuleError::InvalidUnit(unit as u8))?;
    let limit = recruit_limit(state, id);
    if count == 0 || count > limit {
        return Err(RuleError::RecruitLimit(limit));
    }
    let realm = &REALMS[usize::from(realm_id(state, seat))];
    if realm.unique_unit == unit {
        cost = realm.unique_cost;
    }
    let slot = if let Some(slot) = army_on(state, city.tile) {
        if state.armies[slot].owner != seat {
            return Err(RuleError::Occupied);
        }
        slot
    } else {
        army_slot(state, seat)?
    };
    let cap = army_size_cap(state, seat);
    if unit_count(state.armies[slot].units) + u16::from(count) > u16::from(cap) {
        return Err(RuleError::ArmySize(cap));
    }
    cost = cost.map(|value| value.saturating_mul(u16::from(count)));
    stock_cost(&state.realms[usize::from(seat)].stock, cost, "recruiting")?;
    Ok(CityOrder::Recruit {
        slot,
        tile: city.tile,
        unit,
        count,
        cost,
    })
}

fn found(state: &MatchState, seat: u8, id: u8) -> Result<CityOrder, RuleError> {
    let army = lookup_army(state, id)?;
    if army.owner != seat {
        return Err(RuleError::NotOwned);
    }
    let tile = tile_at(state, army.tile)?;
    if !is_land(tile.terrain) {
        return Err(RuleError::Impassable);
    }
    if tile.owner != NONE && tile.owner != seat {
        return Err(RuleError::NotOwned);
    }
    let cap = city_cap(state, seat);
    if city_count(state, seat) >= usize::from(cap) {
        return Err(RuleError::CityCap(cap));
    }
    if state.cities.iter().any(|city| {
        city.owner != NONE && hex::distance(state.header.cols, city.tile, army.tile) < CITY_DISTANCE
    }) {
        return Err(RuleError::CityTooClose(CITY_DISTANCE));
    }
    let slot = state
        .cities
        .iter()
        .position(|city| city.owner == NONE)
        .ok_or(RuleError::Capacity)?;
    let cost = if tech(state, seat, CROWN_TRACK) >= 1 {
        CHARTER_FOUND_COST
    } else {
        FOUND_COST
    };
    stock_cost(
        &state.realms[usize::from(seat)].stock,
        cost,
        "founding a city",
    )?;
    Ok(CityOrder::Found {
        slot,
        tile: army.tile,
        cost,
    })
}

fn upgrade(state: &MatchState, seat: u8, id: u8) -> Result<CityOrder, RuleError> {
    if !tiers::CITY_LEVELS {
        return Err(RuleError::Disabled);
    }
    let city = lookup_city(state, id)?;
    if city.owner != seat {
        return Err(RuleError::NotOwned);
    }
    let index = usize::from(city.level - 1);
    let mut cost = *CITY_COST.get(index).ok_or(RuleError::MaxCity)?;
    let realm = &state.realms[usize::from(seat)];
    let age = city.level + 1;
    if realm.age < age {
        return Err(RuleError::NeedsAge(age));
    }
    if realm_id(state, seat) == REALM_6 {
        cost = cost.map(|value| value.saturating_mul(REALM_6_UPGRADE_PERCENT) / 100);
    }
    stock_cost(&realm.stock, cost, "upgrading a city")?;
    Ok(CityOrder::Upgrade {
        city: usize::from(id),
        cost,
    })
}

pub(crate) fn claim(state: &mut MatchState, slot: usize) {
    let city = state.cities[slot];
    let cols = state.header.cols;
    let radius = if tiers::CITY_LEVELS
        && (city.level >= 3 || (city.level >= 2 && tech(state, city.owner, CROWN_TRACK) >= 4))
    {
        2
    } else {
        1
    };
    let count = state.tile_count();
    for (i, tile) in state.tiles[..count].iter_mut().enumerate() {
        if tile.owner == NONE && hex::distance(cols, city.tile, i as u16) <= radius {
            tile.owner = city.owner;
            tile.claim = slot as u8;
        }
    }
    update_holdings(state, city.owner);
}

pub(crate) fn update_holdings(state: &mut MatchState, seat: u8) {
    if usize::from(seat) >= state.seat_count() {
        return;
    }
    let mut nodes = 0;
    let mut wonders = 0;
    for tile in &state.tiles[..state.tile_count()] {
        if tile.owner != seat {
            continue;
        }
        if tiers::RARE_NODES && (FIRST_NODE..=RUNES).contains(&tile.feature) {
            nodes |= 1 << (tile.feature - FIRST_NODE);
        }
    }
    if tiers::WONDERS {
        for (i, &pos) in state.header.wonder_tiles.iter().enumerate() {
            if state
                .tiles
                .get(usize::from(pos))
                .is_some_and(|tile| tile.owner == seat)
            {
                wonders |= 1 << i;
            }
        }
    }
    state.realms[usize::from(seat)].node_mask = nodes;
    state.realms[usize::from(seat)].wonder_mask = wonders;
}

pub(crate) fn execute(state: &mut MatchState, seat: u8, order: CityOrder) -> Event {
    let result = match order {
        CityOrder::Recruit {
            slot,
            tile,
            unit,
            count,
            cost,
        } => {
            pay(&mut state.realms[usize::from(seat)].stock, cost);
            let army = &mut state.armies[slot];
            army.owner = seat;
            army.tile = tile;
            army.units[unit] = army.units[unit].saturating_add(count);
            event::append(
                state,
                seat,
                event::RECRUITED,
                unit as u8,
                tile,
                u16::from(count),
            )
        }
        CityOrder::Found { slot, tile, cost } => {
            pay(&mut state.realms[usize::from(seat)].stock, cost);
            found_city(state, seat, slot, tile)
        }
        CityOrder::Upgrade { city, cost } => {
            pay(&mut state.realms[usize::from(seat)].stock, cost);
            state.cities[city].level += 1;
            claim(state, city);
            let city = state.cities[city];
            event::append(
                state,
                seat,
                event::CITY_UPGRADED,
                NONE,
                city.tile,
                u16::from(city.level),
            )
        }
    };
    refresh(state);
    result
}

fn found_city(state: &mut MatchState, seat: u8, slot: usize, tile: u16) -> Event {
    state.cities[slot] = City {
        tile,
        owner: seat,
        level: 1,
        capital: 0,
        walls: 0,
        last_seen: [0; MAX_SEATS],
        _pad: [0; 2],
    };
    let center = &mut state.tiles[usize::from(tile)];
    center.city = slot as u8;
    center.claim = slot as u8;
    center.owner = seat;
    claim(state, slot);
    event::append(state, seat, event::CITY_FOUNDED, slot as u8, tile, 1)
}

pub(crate) fn capture(state: &mut MatchState, seat: u8, slot: usize) {
    let city = &mut state.cities[slot];
    let old = city.owner;
    city.owner = seat;
    city.walls = 0;
    city.level = city.level.saturating_sub(1).max(1);
    let capital = city.capital != 0;
    let tile = city.tile;
    let count = state.tile_count();
    for t in &mut state.tiles[..count] {
        if usize::from(t.claim) == slot {
            t.owner = seat;
        }
    }
    let divisor = if capital {
        CAPITAL_CAPTURE_DIVISOR
    } else {
        CAPTURE_DIVISOR
    };
    let loot = state.realms[usize::from(old)]
        .stock
        .map(|amount| amount / divisor);
    for (i, count) in loot.into_iter().enumerate() {
        state.realms[usize::from(old)].stock[i] -= count;
        let stock = &mut state.realms[usize::from(seat)].stock[i];
        *stock = stock.saturating_add(count);
    }
    let renown = if capital {
        CAPITAL_RENOWN
    } else {
        CAPTURE_RENOWN
    };
    let points = &mut state.realms[usize::from(seat)].capture_renown;
    *points = points.saturating_add(renown);
    update_holdings(state, old);
    update_holdings(state, seat);
    event::append(state, seat, event::CITY_CAPTURED, old, tile, renown);
    crate::round::eliminate_if_empty(state, old);
}
