use crate::data::*;
use crate::event;
use crate::map::{hex, is_land};
use crate::orders::*;

pub(crate) struct Construction {
    tile: u16,
    what: u8,
    city: u8,
    wonder: u8,
    cost: Cost,
}

pub fn build_cost(state: &MatchState, seat: u8, what: u8) -> Option<Cost> {
    let mut cost = IMPROVEMENTS.get(usize::from(what))?.cost;
    if what == 0 {
        return None;
    }
    if realm_id(state, seat) == REALM_1 && matches!(what, FORT | WALLS) {
        cost = cost.map(|v| v * REALM_1_BUILD_PERCENT / 100);
    }
    Some(cost)
}

fn purpose(what: u8) -> &'static str {
    match what {
        FARM => "a farm",
        LUMBER => "a lumber camp",
        MINE => "a mine",
        FORT => "a fort",
        MARKET => "a market",
        ACADEMY => "an academy",
        BARRACKS => "a barracks",
        WALLS => "walls",
        _ => "a wonder",
    }
}

pub(crate) fn validate(
    state: &MatchState,
    seat: u8,
    tile: u16,
    what: u8,
) -> Result<Construction, RuleError> {
    let target = tile_at(state, tile)?;
    let cost = build_cost(state, seat, what).ok_or(RuleError::InvalidImprovement(what))?;
    if target.owner != seat {
        return Err(RuleError::NotOwned);
    }
    if !is_land(target.terrain) {
        return Err(RuleError::Impassable);
    }
    if matches!(what, MARKET | ACADEMY | BARRACKS | WALLS) && !tiers::DISTRICTS
        || what == WONDER && !tiers::WONDERS
    {
        return Err(RuleError::Disabled);
    }
    let rules = &state.realms[usize::from(seat)];
    let data = &IMPROVEMENTS[usize::from(what)];
    if let Some((track, level)) = data.tech {
        if rules.techs[track] < level {
            return Err(RuleError::NeedsTech {
                track: track as u8,
                level,
            });
        }
    }
    if data
        .terrain
        .is_some_and(|terrain| terrain != target.terrain)
    {
        return Err(RuleError::WrongTerrain);
    }
    let (city, wonder) = placement(state, seat, tile, target, what)?;
    stock_cost(&rules.stock, cost, purpose(what))?;
    Ok(Construction {
        tile,
        what,
        city,
        wonder,
        cost,
    })
}

fn placement(
    state: &MatchState,
    seat: u8,
    tile: u16,
    target: &Tile,
    what: u8,
) -> Result<(u8, u8), RuleError> {
    if what == WALLS {
        let city = lookup_city(state, target.city)?;
        if city.owner != seat {
            return Err(RuleError::NotOwned);
        }
        if city.walls != 0 {
            return Err(RuleError::AlreadyBuilt);
        }
        return Ok((target.city, NONE));
    }
    if target.improvement != 0 {
        return Err(RuleError::AlreadyBuilt);
    }
    if !matches!(what, MARKET | ACADEMY | BARRACKS | WONDER) {
        return Ok((NONE, NONE));
    }
    if target.city != NONE {
        return Err(RuleError::NeedsAdjacentCity);
    }
    let city = lookup_city(state, target.claim).map_err(|_| RuleError::NeedsAdjacentCity)?;
    if city.owner != seat || hex::distance(state.header.cols, city.tile, tile) != 1 {
        return Err(RuleError::NeedsAdjacentCity);
    }
    let duplicate = hex::around(state, city.tile).any(|pos| {
        let entry = &state.tiles[usize::from(pos)];
        entry.improvement == what && entry.claim == target.claim
    });
    if duplicate {
        return Err(RuleError::AlreadyBuilt);
    }
    let wonder = if what == WONDER {
        choose_wonder(state, seat)?
    } else {
        NONE
    };
    Ok((target.claim, wonder))
}

fn choose_wonder(state: &MatchState, seat: u8) -> Result<u8, RuleError> {
    if state.realms[usize::from(seat)].age < 2 {
        return Err(RuleError::NeedsAge(2));
    }
    state
        .header
        .wonder_tiles
        .iter()
        .position(|&tile| tile == NO_TILE)
        .map(|id| id as u8)
        .ok_or(RuleError::Capacity)
}

pub(crate) fn execute(state: &mut MatchState, seat: u8, plan: Construction) -> Event {
    pay(&mut state.realms[usize::from(seat)].stock, plan.cost);
    if plan.what == WALLS {
        state.cities[usize::from(plan.city)].walls = 1;
    } else {
        let tile = &mut state.tiles[usize::from(plan.tile)];
        tile.improvement = plan.what;
        if plan.what == WONDER {
            state.header.wonder_tiles[usize::from(plan.wonder)] = plan.tile;
            super::city::update_holdings(state, seat);
        }
    }
    let result = event::append(
        state,
        seat,
        event::BUILT,
        plan.wonder,
        plan.tile,
        u16::from(plan.what),
    );
    crate::sight::refresh(state);
    result
}
