mod build;
pub(crate) mod city;
mod movement;

use crate::data::{Cost, AT_WAR, COUNCIL_ACTIONS, PEACE};
use crate::diplomacy::{self, Diplomatic};
use crate::event;
use crate::research::{self, Council};
use crate::*;

pub use build::build_cost;
pub use city::{army_cap, army_size_cap, city_cap, recruit_limit};
pub(crate) use movement::{battle_preview_half, rider_only};
pub use movement::{move_kind, MoveKind};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Order {
    Move {
        army: u8,
        to: u16,
        half: bool,
    },
    Recruit {
        city: u8,
        unit: u8,
        count: u8,
    },
    Build {
        tile: u16,
        what: u8,
    },
    FoundCity {
        army: u8,
    },
    UpgradeCity {
        city: u8,
    },
    Research {
        track: u8,
    },
    AdvanceAge,
    ProposeTreaty {
        realm_seat: u8,
        kind: u8,
        rounds: u8,
    },
    AnswerTreaty {
        realm_seat: u8,
        accept: bool,
    },
    DeclareWar {
        realm_seat: u8,
    },
    RenounceAlliance {
        realm_seat: u8,
    },
    SendTribute {
        realm_seat: u8,
        resource: u8,
        amount: u16,
    },
    Trade {
        give: u8,
        get: u8,
        amount: u16,
    },
    EndTurn,
    Abdicate,
}

enum Plan {
    Move(movement::Movement),
    City(city::CityOrder),
    Build(build::Construction),
    Council(Council),
    Diplomacy(Diplomatic),
    Trade(Diplomatic),
    End,
    Abdicate,
}

pub(crate) fn active_seat(state: &MatchState, seat: u8) -> Result<usize, RuleError> {
    let i = usize::from(seat);
    if i >= state.seat_count() || state.seats[i].kind == EMPTY {
        return Err(RuleError::InvalidSeat(seat));
    }
    if state.seats[i].status == ELIMINATED {
        return Err(RuleError::SeatEliminated);
    }
    let realm = state.seats[i].realm;
    if usize::from(realm) >= MAX_SEATS {
        return Err(RuleError::InvalidRealm(realm));
    }
    Ok(i)
}

/// The seat a key may sign for directly: its own agent seat. After abdication the seat is the creator's to steward,
/// so the former agent's key no longer controls it.
pub fn signer_seat(state: &MatchState, authority: &[u8; 32]) -> Option<u8> {
    if *authority == [0; 32] {
        return None;
    }
    state.seats[..state.seat_count()]
        .iter()
        .position(|s| s.kind == AGENT && s.status != ABDICATED && s.authority == *authority)
        .map(|i| i as u8)
}

fn plan(state: &MatchState, seat: u8, order: &Order, now: i64) -> Result<Plan, RuleError> {
    if state.header.phase != PLAYING {
        return Err(RuleError::NotPlaying);
    }
    let i = active_seat(state, seat)?;
    let realm = &state.realms[i];
    if realm.ended != 0 && !matches!(order, Order::Abdicate) {
        return Err(RuleError::TurnEnded);
    }
    if now.saturating_sub(state.header.round_started_at) >= crate::data::TIMEOUT
        && !matches!(order, Order::EndTurn | Order::Abdicate)
    {
        return Err(RuleError::RoundOver);
    }
    match *order {
        Order::Move { army, to, half } => {
            need_orders(realm)?;
            Ok(Plan::Move(movement::validate(state, seat, army, to, half)?))
        }
        Order::Build { tile, what } => {
            need_orders(realm)?;
            Ok(Plan::Build(build::validate(state, seat, tile, what)?))
        }
        Order::Recruit { .. } | Order::FoundCity { .. } | Order::UpgradeCity { .. } => {
            need_orders(realm)?;
            Ok(Plan::City(city::validate(state, seat, order)?))
        }
        Order::Research { .. } | Order::AdvanceAge => {
            if realm.council_used >= COUNCIL_ACTIONS {
                return Err(RuleError::NoCouncil);
            }
            Ok(Plan::Council(research::validate(state, seat, order)?))
        }
        Order::Trade { give, get, amount } => Ok(Plan::Trade(diplomacy::trade(
            state, seat, give, get, amount,
        )?)),
        Order::EndTurn => Ok(Plan::End),
        Order::Abdicate if state.seats[i].kind == AGENT && state.seats[i].status != ABDICATED => {
            Ok(Plan::Abdicate)
        }
        Order::Abdicate => Err(RuleError::InvalidSeat(seat)),
        _ => {
            let free = matches!(*order, Order::DeclareWar { realm_seat } if stance(state, seat, realm_seat) == PEACE);
            if !free && realm.diplomacy_left == 0 {
                return Err(RuleError::NoDiplomacy);
            }
            Ok(Plan::Diplomacy(diplomacy::validate(state, seat, order)?))
        }
    }
}

fn need_orders(realm: &RealmState) -> Result<(), RuleError> {
    if realm.orders_left == 0 {
        Err(RuleError::NoOrders)
    } else {
        Ok(())
    }
}

pub fn check(state: &MatchState, seat: u8, order: &Order, now: i64) -> Result<(), RuleError> {
    plan(state, seat, order, now).map(|_| ())
}

pub fn apply(state: &mut MatchState, seat: u8, order: Order, now: i64) -> Result<Event, RuleError> {
    let action = plan(state, seat, &order, now)?;
    let i = usize::from(seat);
    let realm = &mut state.realms[i];
    realm.move_counter = realm.move_counter.saturating_add(1);
    state.seats[i].acted = 1;
    if matches!(action, Plan::Move(_) | Plan::Build(_) | Plan::City(_)) {
        realm.orders_left = realm.orders_left.saturating_sub(1);
    }
    let event = match action {
        Plan::Move(action) => movement::execute(state, seat, action),
        Plan::City(action) => city::execute(state, seat, action),
        Plan::Build(action) => build::execute(state, seat, action),
        Plan::Council(action) => research::execute(state, seat, action),
        Plan::Diplomacy(action) | Plan::Trade(action) => diplomacy::execute(state, seat, action),
        Plan::End => {
            state.realms[i].ended = 1;
            let event = event::simple(state, seat, event::TURN_ENDED, 0);
            if round_ready(state, now) {
                round::tick(state, now);
            }
            event
        }
        Plan::Abdicate => {
            state.seats[i].status = ABDICATED;
            state.seats[i].kind = BOT;
            event::simple(state, seat, event::ABDICATED, 0)
        }
    };
    Ok(event)
}

pub(crate) fn stock_cost(
    stock: &[u32; 5],
    cost: Cost,
    purpose: &'static str,
) -> Result<(), RuleError> {
    for (resource, (&have, needed)) in stock.iter().zip(cost).enumerate() {
        if have < u32::from(needed) {
            return Err(RuleError::Stock {
                resource: resource as u8,
                needed,
                have,
                purpose,
            });
        }
    }
    Ok(())
}

pub(crate) fn pay(stock: &mut [u32; 5], cost: Cost) {
    for (available, needed) in stock.iter_mut().zip(cost) {
        *available = available.saturating_sub(u32::from(needed));
    }
}

pub(crate) fn realm_id(state: &MatchState, seat: u8) -> u8 {
    state.seats.get(usize::from(seat)).map_or(NONE, |s| s.realm)
}

pub(crate) fn tile_at(state: &MatchState, tile: u16) -> Result<&Tile, RuleError> {
    let i = usize::from(tile);
    if i >= state.tile_count() {
        return Err(RuleError::InvalidTile(tile));
    }
    Ok(&state.tiles[i])
}

pub(crate) fn lookup_army(state: &MatchState, id: u8) -> Result<&Army, RuleError> {
    let army = state
        .armies
        .get(usize::from(id))
        .ok_or(RuleError::InvalidArmy(id))?;
    if !state.is_living(army.owner) || unit_count(army.units) == 0 {
        return Err(RuleError::InvalidArmy(id));
    }
    tile_at(state, army.tile)?;
    Ok(army)
}

pub(crate) fn lookup_city(state: &MatchState, id: u8) -> Result<&City, RuleError> {
    let city = state
        .cities
        .get(usize::from(id))
        .ok_or(RuleError::InvalidCity(id))?;
    if !state.is_living(city.owner) || !(1..=3).contains(&city.level) {
        return Err(RuleError::InvalidCity(id));
    }
    tile_at(state, city.tile)?;
    Ok(city)
}

pub(crate) fn army_on(state: &MatchState, tile: u16) -> Option<usize> {
    state
        .armies
        .iter()
        .position(|army| army.owner != NONE && army.tile == tile && unit_count(army.units) != 0)
}

pub(crate) fn stance(state: &MatchState, a: u8, b: u8) -> u8 {
    state
        .stances
        .get(usize::from(a))
        .and_then(|row| row.get(usize::from(b)))
        .map_or(crate::data::UNMET, |stance| stance.kind)
}

pub(crate) fn at_war(state: &MatchState, a: u8, b: u8) -> bool {
    a != b && stance(state, a, b) == AT_WAR
}

pub(crate) fn unit_count(units: [u8; 3]) -> u16 {
    units.into_iter().map(u16::from).sum()
}

pub(crate) fn clear_army(army: &mut Army) {
    army.owner = NONE;
    army.units = [0; 3];
    army.tile = NO_TILE;
    army.water_since = 0;
}
