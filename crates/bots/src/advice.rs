//! The advisers' plan for an agent: the house planner, run on what the seat knows (`knowledge::fogged`)
//! with the temperament that suits its realm, as the ordered orders for the rest of its turn.
//!
//! Every entry is legal when the entries before it are applied to the real state, and no entry attacks or
//! pillages anything the seat cannot see when the state is read. An entry that fails either test is banned
//! and the turn is planned again, so the agent never receives an order the relay would refuse.
use std::string::String;
use std::vec::Vec;

use engine::data::UNMET;
use engine::orders::MoveKind;
use engine::*;

use crate::ctx::stance_of;
use crate::knowledge;

/// One recommended order, why, and whether it is a decision the agent must own (war or a broken oath).
#[derive(Clone, Debug)]
pub struct Advice {
    pub order: Order,
    pub because: String,
    pub grave: bool,
}

/// Plans attempted before falling back to dropping the entries that do not fit.
const REPLANS: usize = 8;

/// The plan for the rest of the seat's turn, ending with `EndTurn`. Empty when the seat cannot act.
pub fn advise(state: &MatchState, seat: u8, now: i64) -> Vec<Advice> {
    let i = usize::from(seat);
    let alive = state.seats.get(i).is_some_and(|s| s.status == ALIVE);
    if state.header.phase != PLAYING || !alive || state.realms[i].ended != 0 {
        return Vec::new();
    }
    let mut fog = knowledge::fogged(state, seat);
    fog.seats[i].temperament = crate::profile::adviser_temper(state.seats[i].realm);
    let orders = settle(state, &fog, seat, now);
    crate::reasons::describe(state, &fog, seat, now, &orders)
}

/// Plans on the seat's knowledge until every entry fits the real state.
fn settle(state: &MatchState, fog: &MatchState, seat: u8, now: i64) -> Vec<Order> {
    let mut banned = Vec::new();
    for _ in 0..REPLANS {
        let orders = crate::plan_without(fog, seat, now, &banned);
        match first_unfit(state, seat, now, &orders) {
            None => return orders,
            Some(Order::EndTurn) => break,
            Some(order) => banned.push(order),
        }
    }
    fit_only(state, seat, now, &crate::plan_without(fog, seat, now, &banned))
}

fn first_unfit(state: &MatchState, seat: u8, now: i64, orders: &[Order]) -> Option<Order> {
    let sight = engine::sight(state, seat);
    let mut real = engine::boxed_zeroed();
    *real = *state;
    orders
        .iter()
        .copied()
        .find(|&order| !fair(state, seat, &sight, &real, order) || engine::apply(&mut real, seat, order, now).is_err())
}

/// The entries that fit, in order, skipping the rest.
fn fit_only(state: &MatchState, seat: u8, now: i64, orders: &[Order]) -> Vec<Order> {
    let sight = engine::sight(state, seat);
    let mut real = engine::boxed_zeroed();
    *real = *state;
    orders
        .iter()
        .copied()
        .filter(|&order| fair(state, seat, &sight, &real, order) && engine::apply(&mut real, seat, order, now).is_ok())
        .collect()
}

/// Whether the order depends only on what the seat knows at read time (`state`), checked on `real`, the
/// real state after the entries before it.
fn fair(state: &MatchState, seat: u8, sight: &TileSet, real: &MatchState, order: Order) -> bool {
    match order {
        Order::Move { army, to, .. } => match engine::move_kind(real, army, to) {
            Ok(MoveKind::Attack | MoveKind::Pillage) => knowledge::seen(state, seat, sight, to),
            _ => true,
        },
        Order::ProposeTreaty { realm_seat, .. }
        | Order::AnswerTreaty { realm_seat, .. }
        | Order::DeclareWar { realm_seat }
        | Order::RenounceAlliance { realm_seat }
        | Order::SendTribute { realm_seat, .. } => stance_of(state, seat, realm_seat) != UNMET,
        _ => true,
    }
}
