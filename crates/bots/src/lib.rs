//! Oathlands house bots. A turn is planned on a private copy of the state: every chosen order is applied
//! there first, so the emitted sequence is legal when replayed in order on the real state.
#![cfg_attr(not(feature = "std"), no_std)]
#![forbid(unsafe_code)]

extern crate alloc;

use alloc::boxed::Box;
use alloc::vec::Vec;

use engine::*;

mod boxed;
mod council;
mod ctx;
mod diplomacy;
mod economy;
mod fields;
mod goals;
mod guard;
mod hold;
pub mod knowledge;
mod military;
pub mod names;
mod oath;
mod rivals;
pub mod profile;
mod sites;
mod trade;
pub mod value;

#[cfg(feature = "std")]
mod advice;
#[cfg(feature = "std")]
mod counsel;
#[cfg(feature = "std")]
mod reasons;
#[cfg(feature = "std")]
mod reasons_diplomacy;
#[cfg(feature = "std")]
mod spare;
#[cfg(test)]
mod testkit;
#[cfg(feature = "std")]
pub use advice::{advise, is_decision, Advice};
#[cfg(feature = "std")]
pub use counsel::counsel;
#[cfg(feature = "std")]
pub use reasons::MAX_REASON;

pub use ctx::{army_power, Ctx};
pub use diplomacy::leaders;

/// The seat's view of the realms it has met, for traces.
pub fn assess(state: &MatchState, seat: u8) -> alloc::string::String {
    rivals::assess(state, &Ctx::new(state, seat))
}

/// Room in the order buffer. The last slot is always `EndTurn`.
pub const MAX_ORDERS: usize = 12;

/// A scored order the planner may choose. `checked` means it already passed `engine::check`.
#[derive(Clone, Copy, Debug)]
pub struct Cand {
    pub score: i32,
    pub order: Order,
    pub checked: bool,
}

impl Cand {
    pub fn new(score: i32, order: Order) -> Self {
        Self { score, order, checked: false }
    }

    pub fn checked(score: i32, order: Order) -> Self {
        Self { score, order, checked: true }
    }
}

/// Plans the seat's whole turn into `out`, ending with `Order::EndTurn`. Returns the number of orders.
pub fn plan_turn(state: &MatchState, seat: u8, now: i64, out: &mut [Order; MAX_ORDERS]) -> usize {
    let mut planner = Planner::new(state, seat, now);
    if planner.active() {
        planner.play();
    }
    planner.finish(out)
}

/// The advisers' turn for the seat while refusing the `banned` orders, ending with `Order::EndTurn`: the house
/// plan, then what the advisers do with any Orders it leaves (`spare`).
#[cfg(feature = "std")]
pub(crate) fn plan_without(state: &MatchState, seat: u8, now: i64, banned: &[Order]) -> Vec<Order> {
    let mut planner = Planner::new(state, seat, now);
    planner.banned.extend_from_slice(banned);
    if planner.active() {
        planner.play();
        spare::spend(&mut planner);
    }
    let mut orders = planner.orders;
    orders.truncate(MAX_ORDERS - 1);
    orders.push(Order::EndTurn);
    orders
}

pub(crate) struct Planner {
    pub sim: Box<MatchState>,
    pub seat: u8,
    pub now: i64,
    pub orders: Vec<Order>,
    /// Orders the planner must not choose (empty for house bots).
    pub banned: Vec<Order>,
}

impl Planner {
    pub fn new(state: &MatchState, seat: u8, now: i64) -> Self {
        let mut sim = engine::boxed_zeroed();
        *sim = *state;
        Self { sim, seat, now, orders: Vec::with_capacity(MAX_ORDERS), banned: Vec::new() }
    }

    fn active(&self) -> bool {
        let i = usize::from(self.seat);
        self.sim.header.phase == PLAYING
            && self.sim.is_living(self.seat)
            && self.sim.realms[i].ended == 0
    }

    fn room(&self) -> bool {
        self.orders.len() < MAX_ORDERS - 1
    }

    /// Applies the order to the private copy and keeps it if the engine accepts it.
    pub fn push(&mut self, order: Order) -> bool {
        if !self.room() || self.banned.contains(&order) || engine::apply(&mut self.sim, self.seat, order, self.now).is_err() {
            return false;
        }
        self.orders.push(order);
        true
    }

    fn play(&mut self) {
        let ctx = Ctx::new(&self.sim, self.seat);
        let mut diplomatic = diplomacy::choose(&self.sim, &ctx);
        if let Some(order) = oath::betrayal(self) {
            diplomatic.insert(0, order);
        }
        for order in diplomatic {
            self.push(order);
        }
        self.council();
        self.trade();
        self.run_orders();
        self.trade();
        self.run_orders();
        self.council();
    }

    fn council(&mut self) {
        let ctx = Ctx::new(&self.sim, self.seat);
        if let Some(order) = council::choose(&self.sim, &ctx) {
            self.push(order);
        }
    }

    fn trade(&mut self) {
        let ctx = Ctx::new(&self.sim, self.seat);
        if let Some(order) = trade::choose(&self.sim, &ctx) {
            self.push(order);
        }
    }

    /// Spends the Orders one at a time on the best legal candidate.
    pub fn run_orders(&mut self) {
        for _ in 0..MAX_ORDERS {
            let left = self.sim.realms[usize::from(self.seat)].orders_left;
            if left == 0 || !self.room() {
                return;
            }
            let Some(order) = best_order(&self.sim, self.seat, self.now, &self.banned) else {
                return;
            };
            if !self.push(order) {
                return;
            }
        }
    }

    fn finish(self, out: &mut [Order; MAX_ORDERS]) -> usize {
        let n = self.orders.len().min(MAX_ORDERS - 1);
        out[..n].copy_from_slice(&self.orders[..n]);
        out[n] = Order::EndTurn;
        n + 1
    }
}

/// Every scored candidate for the seat's next Order, best first.
pub fn ranked_candidates(state: &MatchState, seat: u8, now: i64) -> Vec<Cand> {
    let ctx = Ctx::new(state, seat);
    let goals = goals::Goals::new(state, &ctx);
    let mut list = Vec::new();
    economy::candidates(state, &ctx, &goals, now, &mut list);
    military::candidates(state, &ctx, &goals, now, &mut list);
    hold::filter(state, &ctx, &goals, &mut list);
    guard::filter(state, &ctx, &goals, &mut list);
    let salt = tie_salt(state, seat);
    for (i, cand) in list.iter_mut().enumerate() {
        cand.score = cand.score * 8 + ((salt ^ (i as u32).wrapping_mul(0x9E37_79B9)) >> 29) as i32;
    }
    list.sort_by_key(|c| core::cmp::Reverse(c.score));
    list
}

fn best_order(state: &MatchState, seat: u8, now: i64, banned: &[Order]) -> Option<Order> {
    ranked_candidates(state, seat, now)
        .into_iter()
        .filter(|c| c.score > 0 && !banned.contains(&c.order))
        .find(|c| c.checked || check(state, seat, &c.order, now).is_ok())
        .map(|c| c.order)
}

/// Deterministic tie-breaking salt from the seed, the round and the seat.
fn tie_salt(state: &MatchState, seat: u8) -> u32 {
    let s = &state.header.seed;
    let base = u32::from_le_bytes([s[0], s[1], s[2], s[3]]);
    let mut h = base ^ (u32::from(state.header.round) << 8) ^ u32::from(seat);
    h ^= h >> 16;
    h = h.wrapping_mul(0x7FEB_352D);
    h ^= h >> 15;
    h.wrapping_mul(0x846C_A68B) ^ (h >> 16)
}

/// A one-line account of the seat's current goals and best candidates, for traces.
pub fn explain(state: &MatchState, seat: u8, now: i64) -> alloc::string::String {
    use core::fmt::Write;
    let ctx = Ctx::new(state, seat);
    let goals = goals::Goals::new(state, &ctx);
    let mut out = alloc::string::String::new();
    let _ = write!(out, "site {:?} settler {:?} wanted {:?} main {:?} need {} muster {:?} |", goals.site, goals.settler, goals.wanted, goals.main, goals.need, goals.muster);
    for &a in &ctx.armies {
        let army = &state.armies[usize::from(a)];
        let goal = military::goal_name(state, &ctx, &goals, a, army);
        let _ = write!(out, " a{a}@{} {:?} {:?} fp{} e{} d{}", army.tile, army.units, goal, goals.field_power(state, &ctx, a), goals.enemy.from(state, army.tile), goals.defend.from(state, army.tile));
    }
    let _ = write!(out, " |");
    for c in ranked_candidates(state, seat, now).iter().take(5) {
        let _ = write!(out, " {:?}={}", c.order, c.score / 8);
    }
    out
}
