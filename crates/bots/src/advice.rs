//! The advisers' plan for an agent: the house planner, run on what the seat knows (`knowledge::fogged`)
//! with the temperament that suits its realm, as the ordered orders for the rest of its turn.
//!
//! Every entry is legal when the entries before it are applied to the real state, and no entry attacks or
//! pillages anything the seat cannot see when the state is read. An entry that fails either test is banned
//! and the turn is planned again, so the agent never receives an order the relay would refuse.
//!
//! Diplomatic decisions (treaties, answers, tribute, war) are the agent's to take; war is also `grave`. They come
//! first, and every routine entry after them is kept only if it is legal both with all of them taken and with none, so
//! skipping them never strands what follows. When the plan would go to war, the rest is planned again with war ruled
//! out. One consequence is accepted: breaking a truce spends a diplomatic action, so a treaty entry that fits only
//! when the war is skipped is dropped rather than listed after a war it would no longer fit behind.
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

/// Whether `follow_counsel` leaves the order to the agent.
fn is_grave(order: &Order) -> bool {
    matches!(order, Order::DeclareWar { .. })
}

/// Whether the order is a diplomatic decision (treaty, answer, renouncing, tribute or war) rather than a routine step
/// (an Order, a Council action, a trade, the turn's end).
pub fn is_decision(order: &Order) -> bool {
    matches!(
        order,
        Order::ProposeTreaty { .. }
            | Order::AnswerTreaty { .. }
            | Order::RenounceAlliance { .. }
            | Order::SendTribute { .. }
            | Order::DeclareWar { .. }
    )
}

/// The plan for the rest of the seat's turn, ending with `EndTurn`. Empty when the seat cannot act. Decisions come
/// first; every routine entry after them is legal in order both with all of them taken and with none.
pub fn advise(state: &MatchState, seat: u8, now: i64) -> Vec<Advice> {
    let i = usize::from(seat);
    let alive = state.seats.get(i).is_some_and(|s| s.status == ALIVE);
    if state.header.phase != PLAYING || !alive || state.realms[i].ended != 0 {
        return Vec::new();
    }
    let mut fog = knowledge::fogged(state, seat);
    fog.seats[i].temperament = crate::profile::ADVISER;
    let orders = settle(state, &fog, seat, now, &[]);
    let grave: Vec<Order> = fit_only(state, seat, now, &orders.iter().copied().filter(is_grave).collect::<Vec<_>>());
    let base = if grave.is_empty() { orders } else { settle(state, &fog, seat, now, &war_bans(state, &grave)) };
    let mut decisions = grave;
    decisions.extend(base.iter().copied().filter(|o| is_decision(o) && !is_grave(o)));
    let decisions = fit_only(state, seat, now, &decisions);
    let routine: Vec<Order> = base.into_iter().filter(|o| !is_decision(o)).collect();
    let mut out = crate::reasons::describe(state, &fog, seat, now, &decisions);
    out.extend(crate::reasons::describe(state, &fog, seat, now, &fit_both(state, seat, now, &decisions, &routine)));
    out
}

/// Every declaration of war the seat could make, and refusing an offer from a realm the grave entries would fight:
/// with war ruled out the planner still picks that target and refuses its offer, which is the agent's call too.
fn war_bans(state: &MatchState, grave: &[Order]) -> Vec<Order> {
    let mut bans: Vec<Order> = (0..state.seat_count() as u8).map(|realm_seat| Order::DeclareWar { realm_seat }).collect();
    for order in grave {
        if let Order::DeclareWar { realm_seat } = *order {
            bans.push(Order::AnswerTreaty { realm_seat, accept: false });
        }
    }
    bans
}

/// Plans on the seat's knowledge, never choosing `banned`, until every entry fits the real state.
fn settle(state: &MatchState, fog: &MatchState, seat: u8, now: i64, banned: &[Order]) -> Vec<Order> {
    let mut banned = banned.to_vec();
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

/// The routine entries that fit in order both after the grave entries and without them.
fn fit_both(state: &MatchState, seat: u8, now: i64, grave: &[Order], routine: &[Order]) -> Vec<Order> {
    let sight = engine::sight(state, seat);
    let mut without = engine::boxed_zeroed();
    *without = *state;
    let mut with = engine::boxed_zeroed();
    *with = *state;
    for &order in grave {
        let _ = engine::apply(&mut with, seat, order, now);
    }
    let fits = |real: &MatchState, order: Order| {
        fair(state, seat, &sight, real, order) && engine::check(real, seat, &order, now).is_ok()
    };
    let mut out = Vec::with_capacity(routine.len());
    for &order in routine {
        // On the path `follow_counsel` takes (no decision), a city is never emptied at war: a truce the plan was made
        // with may not be taken. After a war the agent declares, the next read plans again.
        let safe = !crate::guard::empties_at_war(&without, seat, order);
        if safe && fits(&without, order) && fits(&with, order) {
            let _ = engine::apply(&mut without, seat, order, now);
            let _ = engine::apply(&mut with, seat, order, now);
            out.push(order);
        }
    }
    out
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
