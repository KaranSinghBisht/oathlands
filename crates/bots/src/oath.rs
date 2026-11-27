//! The Chancellor's one betrayal: in the last three rounds, break an oath if a simulated strike wins.
use engine::data::*;
use engine::*;

use crate::ctx::stance_of;
use crate::profile::CHANCELLOR;
use crate::Planner;

pub fn betrayal(planner: &Planner) -> Option<Order> {
    let state = &*planner.sim;
    let seat = planner.seat;
    let i = usize::from(seat);
    let late = state.header.round + 2 >= state.header.rounds_total;
    if state.seats[i].temperament != CHANCELLOR
        || state.header.mode == BANNERS
        || !late
        || state.realms[i].oaths_broken > 0
        || leads(state, seat)
    {
        return None;
    }
    (0..state.seat_count() as u8)
        .filter(|&o| o != seat && matches!(stance_of(state, seat, o), TRUCE | ALLIANCE))
        .find(|&partner| strike_wins(planner, partner))
        .map(|partner| Order::DeclareWar { realm_seat: partner })
}

fn strike_wins(planner: &Planner, partner: u8) -> bool {
    let mut trial = Planner::new(&planner.sim, planner.seat, planner.now);
    if !trial.push(Order::DeclareWar { realm_seat: partner }) {
        return false;
    }
    let captures = cities(&trial.sim, planner.seat);
    trial.run_orders();
    cities(&trial.sim, planner.seat) > captures && leads(&trial.sim, planner.seat)
}

fn cities(state: &MatchState, seat: u8) -> usize {
    state.cities.iter().filter(|c| c.owner == seat).count()
}

fn leads(state: &MatchState, seat: u8) -> bool {
    let mine = engine::renown(state, seat);
    (0..state.seat_count() as u8)
        .filter(|&o| o != seat && state.is_living(o))
        .all(|o| engine::renown(state, o) < mine)
}
