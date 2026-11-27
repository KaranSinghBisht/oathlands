mod economy;

use crate::data::*;
use crate::event;
use crate::map::{hex, is_land};
use crate::orders::{clear_army, realm_id, stance, unit_count};
use crate::sight::has_wonder;
use crate::*;

pub use economy::income;

pub(crate) fn reset_budget(realm: &mut RealmState) {
    realm.orders_left =
        BASE_ORDERS + u8::from(realm.techs[CROWN_TRACK] >= 3) + u8::from(realm.age >= 4);
    realm.council_used = 0;
    realm.diplomacy_left = DIPLOMACY_ACTIONS;
    realm.traded_in = 0;
    realm.tribute_bonus_used = 0;
    realm.ended = 0;
}

pub fn round_ready(state: &MatchState, now: i64) -> bool {
    state.header.phase == PLAYING
        && (now.saturating_sub(state.header.round_started_at) >= TIMEOUT
            || (0..state.seat_count())
                .all(|i| !state.is_living(i as u8) || state.realms[i].ended != 0))
}

pub fn advance_round(state: &mut MatchState, now: i64) -> Result<(), RuleError> {
    if state.header.phase != PLAYING {
        return Err(RuleError::NotPlaying);
    }
    if !round_ready(state, now) {
        return Err(RuleError::RoundNotReady);
    }
    tick(state, now);
    Ok(())
}

pub(crate) fn tick(state: &mut MatchState, now: i64) {
    for seat in 0..state.seat_count() as u8 {
        eliminate_if_empty(state, seat);
    }
    hand_silent_seats_to_stewards(state);
    if victory::check_victory(state) {
        // After the finish this field records when the match ended.
        state.header.round_started_at = now.max(state.header.round_started_at);
        return;
    }
    state.header.round += 1;
    state.header.round_started_at = now.max(state.header.round_started_at);
    let income = economy::all_income(state);
    for (i, yield_) in income.into_iter().enumerate().take(state.seat_count()) {
        let seat = i as u8;
        if !state.is_living(seat) {
            continue;
        }
        for (stock, amount) in state.realms[i].stock.iter_mut().zip(yield_) {
            *stock = stock.saturating_add(amount.max(0) as u32);
        }
        upkeep(state, seat);
        attrition(state, seat);
        reset_budget(&mut state.realms[i]);
    }
    diplomacy::expire(state);
    expire_timers(state);
    event::simple(
        state,
        NONE,
        event::ROUND_ADVANCED,
        u16::from(state.header.round),
    );
}

fn expire_timers(state: &mut MatchState) {
    let round = state.header.round;
    for realm in &mut state.realms {
        if realm.shaken_until <= round {
            realm.shaken_until = 0;
        }
        for until in &mut realm.wronged_until {
            if *until <= round {
                *until = 0;
            }
        }
    }
}

/// An agent seat that let the timer close two rounds in a row without an accepted action is handed to a steward:
/// the same state change as abdication, so the old key no longer controls the realm. The `acted` flag is reset here
/// for the new round, whatever the seat is.
fn hand_silent_seats_to_stewards(state: &mut MatchState) {
    for seat in 0..state.seat_count() as u8 {
        let i = usize::from(seat);
        let (kind, status, acted) = (state.seats[i].kind, state.seats[i].status, state.seats[i].acted);
        state.seats[i].acted = 0;
        if kind != AGENT || status != ALIVE {
            continue;
        }
        if acted != 0 {
            state.seats[i].missed = 0;
            continue;
        }
        state.seats[i].missed = state.seats[i].missed.saturating_add(1);
        if state.seats[i].missed >= 2 {
            state.seats[i].status = ABDICATED;
            state.seats[i].kind = BOT;
            state.seats[i].missed = 0;
            event::simple(state, seat, event::SILENCED, 0);
        }
    }
}

pub(crate) fn eliminate_if_empty(state: &mut MatchState, seat: u8) {
    if !state.is_living(seat) || state.cities.iter().any(|city| city.owner == seat) {
        return;
    }
    let i = usize::from(seat);
    state.seats[i].status = ELIMINATED;
    state.realms[i].ended = 1;
    for army in &mut state.armies {
        if army.owner == seat {
            clear_army(army);
        }
    }
    for other in 0..state.seat_count() {
        state.stances[i][other] = bytemuck::Zeroable::zeroed();
        state.stances[other][i] = bytemuck::Zeroable::zeroed();
        state.realms[other].wronged_until[i] = 0;
    }
    state.realms[i].wronged_until.fill(0);
    let count = state.tile_count();
    for tile in &mut state.tiles[..count] {
        if tile.owner == seat {
            tile.owner = NONE;
            tile.claim = NONE;
        }
    }
    state.realms[i].node_mask = 0;
    state.realms[i].wonder_mask = 0;
    event::simple(state, seat, event::REALM_ELIMINATED, 0);
}

pub fn upkeep_cost(state: &MatchState, seat: u8) -> [u32; 5] {
    let mut cost = [0; 5];
    if !state.is_living(seat) {
        return cost;
    }
    let (mut units, mut gold_units) = (0u32, 0u32);
    let gold_foot = realm_id(state, seat) == REALM_0;
    for army in &state.armies {
        if army.owner == seat {
            let foot = if gold_foot {
                u32::from(army.units[FOOT])
            } else {
                0
            };
            gold_units += foot;
            units += u32::from(unit_count(army.units)) - foot;
        }
    }
    let realm = &state.realms[usize::from(seat)];
    let salt = tiers::RARE_NODES && realm.node_mask & (1 << (SALT - FIRST_NODE)) != 0;
    let divisor = UPKEEP_DIVISOR * if salt { 2 } else { 1 };
    cost[GRAIN] = units.div_ceil(divisor);
    cost[GOLD] = gold_units.div_ceil(divisor);
    cost
}

fn upkeep(state: &mut MatchState, seat: u8) {
    let cost = upkeep_cost(state, seat);
    let mut unpaid = 0;
    for (available, due) in state.realms[usize::from(seat)].stock.iter_mut().zip(cost) {
        unpaid += due.saturating_sub(*available);
        *available = available.saturating_sub(due);
    }
    if unpaid == 0 || has_wonder(state, seat, GRANARY) {
        return;
    }
    for _ in 0..unpaid / DESERTION_DIVISOR {
        let largest = state
            .armies
            .iter()
            .enumerate()
            .filter(|(_, army)| army.owner == seat)
            .max_by_key(|(i, army)| (unit_count(army.units), MAX_ARMIES - i));
        let Some((slot, _)) = largest else { break };
        lose_unit(&mut state.armies[slot]);
    }
}

fn lose_unit(army: &mut Army) {
    army.units = battle::remove_units(army.units, 1);
    if unit_count(army.units) == 0 {
        clear_army(army);
    }
}

pub fn supplied(state: &MatchState, army: u8) -> bool {
    let Ok(army) = crate::orders::lookup_army(state, army) else {
        return false;
    };
    army_supplied(state, army)
}

fn army_supplied(state: &MatchState, army: &Army) -> bool {
    state.realms[usize::from(army.owner)].techs[WAR] >= 2
        || (realm_id(state, army.owner) == REALM_3 && crate::orders::rider_only(army.units))
        || hex::span(state, army.tile, SUPPLY_RANGE).any(|tile| {
            let owner = state.tiles[usize::from(tile)].owner;
            owner == army.owner || stance(state, army.owner, owner) == ALLIANCE
        })
}

fn attrition(state: &mut MatchState, seat: u8) {
    for slot in 0..MAX_ARMIES {
        let army = state.armies[slot];
        if army.owner != seat {
            continue;
        }
        if tiers::WATER_MOVEMENT
            && army.water_since != 0
            && state.header.round.saturating_sub(army.water_since) > WATER_MAX_ROUNDS
        {
            clear_army(&mut state.armies[slot]);
        } else if usize::from(army.tile) >= state.tile_count() || !army_supplied(state, &army) {
            lose_unit(&mut state.armies[slot]);
        }
    }
}

pub(crate) fn land_owned(state: &MatchState, seat: u8) -> u32 {
    state.tiles[..state.tile_count()]
        .iter()
        .filter(|tile| tile.owner == seat && is_land(tile.terrain))
        .count() as u32
}
