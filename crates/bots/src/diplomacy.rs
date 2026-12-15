//! Treaties, war and tribute, per temperament. Alliances are scarce and need a common cause; truces keep the
//! peace only with realms the bot has no wish to fight; wars start for reasons (`rivals::motive`).
use alloc::vec::Vec;

use engine::data::*;
use engine::event::TRIBUTE_SENT;
use engine::*;

use crate::ctx::{stance_of, Ctx};
use crate::profile::{CHANCELLOR, REAVER, WARDEN};
use crate::rivals::{self, others};

pub use crate::rivals::leaders;

/// Diplomatic orders for this turn, most important first. Banners mode has fixed stances.
pub fn choose(state: &MatchState, ctx: &Ctx) -> Vec<Order> {
    let mut orders = Vec::new();
    if state.header.mode == BANNERS {
        return orders;
    }
    let target = declaration(state, ctx);
    if let Some(realm_seat) = target {
        orders.push(Order::DeclareWar { realm_seat });
    }
    answers(state, ctx, target, &mut orders);
    renounce(state, ctx, target, &mut orders);
    proposals(state, ctx, target, &mut orders);
    orders.truncate(4);
    orders
}

fn answers(state: &MatchState, ctx: &Ctx, target: Option<u8>, orders: &mut Vec<Order>) {
    for other in others(state, ctx.seat) {
        let offer = state.stances[usize::from(other)][usize::from(ctx.seat)];
        if !matches!(offer.offer_kind, TRUCE | ALLIANCE) || offer.offer_expires_round <= ctx.round {
            continue;
        }
        let accept = target != Some(other) && accepts(state, ctx, other, offer.offer_kind);
        orders.push(Order::AnswerTreaty { realm_seat: other, accept });
    }
}

fn accepts(state: &MatchState, ctx: &Ctx, other: u8, kind: u8) -> bool {
    if kind == ALLIANCE {
        return accepts_alliance(state, ctx, other);
    }
    if stance_of(state, ctx.seat, other) == AT_WAR {
        return accepts_peace(state, ctx, other);
    }
    let (bar, _) = rivals::war_bar(ctx);
    let wary = if ctx.temper == CHANCELLOR { bar } else { bar - 2 };
    if rivals::motive(state, ctx, other) >= wary {
        return false;
    }
    match ctx.temper {
        REAVER => rivals::their_force(state, ctx, other) > rivals::my_force(state, ctx),
        CHANCELLOR => rivals::runaway(state) != Some(other),
        _ => true,
    }
}

/// Whether to end a war with a truce the other side offers.
fn accepts_peace(state: &MatchState, ctx: &Ctx, other: u8) -> bool {
    let age = rivals::stance_age(state, ctx.seat, other);
    let winning = rivals::winning(state, ctx, other);
    let losing = rivals::losing_to(state, ctx, other);
    match ctx.temper {
        REAVER => losing || paid_by(state, ctx, other) || (age >= 8 && !winning),
        CHANCELLOR => losing || (!winning && rivals::runaway(state) != Some(other)),
        _ => losing || !winning || age >= 6,
    }
}

fn accepts_alliance(state: &MatchState, ctx: &Ctx, other: u8) -> bool {
    if rivals::alliances_of(state, ctx.seat) >= rivals::alliance_cap(state) {
        return false;
    }
    let (bar, _) = rivals::war_bar(ctx);
    let Some(cause) = rivals::common_cause(state, ctx, other) else {
        return false;
    };
    let fighting = stance_of(state, ctx.seat, cause) == AT_WAR;
    let willing = ctx.temper != REAVER || fighting;
    willing && rivals::motive(state, ctx, other) < bar && rivals::runaway(state) != Some(other)
}

fn paid_by(state: &MatchState, ctx: &Ctx, other: u8) -> bool {
    state.chronicle.iter().any(|e| {
        e.kind == TRIBUTE_SENT && e.seat == other && e.other == ctx.seat && e.round + 1 >= ctx.round
    })
}

/// The realm this seat goes to war with this turn, if any.
fn declaration(state: &MatchState, ctx: &Ctx) -> Option<u8> {
    if rivals::wars_of(state, ctx.seat) >= 1 {
        return None;
    }
    if let Some(duty) = alliance_duty(state, ctx) {
        return Some(duty);
    }
    if let Some(victim) = treachery(state, ctx) {
        return Some(victim);
    }
    let (bar, from) = rivals::war_bar(ctx);
    let dominant = dominant(state, ctx);
    if ctx.round < from && !dominant {
        return None;
    }
    let bar = if dominant { bar - 2 } else { bar };
    others(state, ctx.seat)
        .filter(|&o| stance_of(state, ctx.seat, o) == PEACE)
        .map(|o| (rivals::motive(state, ctx, o) + prey_bonus(state, ctx, o), o))
        .filter(|&(m, o)| m >= bar && ready(state, ctx, o))
        .max_by_key(|&(m, o)| (m, core::cmp::Reverse(rivals::border_gap(state, ctx, o)), core::cmp::Reverse(o)))
        .map(|(_, o)| o)
}

/// A Reaver, or Morrowveil (whose oaths cost little), breaks a truce once a match for a target too good
/// to wait for: a strong motive and an army ready to use it.
fn treachery(state: &MatchState, ctx: &Ctx) -> Option<u8> {
    let broken = state.realms[usize::from(ctx.seat)].oaths_broken;
    let (bar, from) = rivals::war_bar(ctx);
    let margin = match () {
        _ if broken > 0 => return None,
        _ if ctx.realm == REALM_7 => 4,
        _ if ctx.temper == REAVER => 5,
        _ => return None,
    };
    if ctx.round < from + 1 {
        return None;
    }
    others(state, ctx.seat)
        .filter(|&o| stance_of(state, ctx.seat, o) == TRUCE)
        .map(|o| (rivals::motive(state, ctx, o), o))
        .filter(|&(m, o)| m >= bar + margin && ready(state, ctx, o))
        .max_by_key(|&(m, o)| (m, core::cmp::Reverse(o)))
        .map(|(_, o)| o)
}

/// Far ahead on Renown with a real army: pick a fight to press the lead.
fn dominant(state: &MatchState, ctx: &Ctx) -> bool {
    let ranks = leaders(state);
    let mine = engine::renown(state, ctx.seat);
    let next = ranks.iter().find(|&&s| s != ctx.seat).map_or(0, |&s| engine::renown(state, s));
    ctx.round >= 6 && mine * 2 >= next * 3 && ctx.total_units(state) >= 10
}

/// An ally at war with a realm this seat borders: join the war.
fn alliance_duty(state: &MatchState, ctx: &Ctx) -> Option<u8> {
    if ctx.temper == WARDEN && rivals::my_force(state, ctx) < 20 {
        return None;
    }
    others(state, ctx.seat)
        .filter(|&ally| stance_of(state, ctx.seat, ally) == ALLIANCE)
        .flat_map(|ally| others(state, ctx.seat).filter(move |&x| x != ally && stance_of(state, ally, x) == AT_WAR))
        .filter(|&x| stance_of(state, ctx.seat, x) == PEACE && rivals::border_gap(state, ctx, x) <= 5)
        .find(|&x| !rivals::losing_to(state, ctx, x))
}

/// A Reaver smells blood: a visible army of the realm in reach that one of ours clearly outmatches.
fn prey_bonus(state: &MatchState, ctx: &Ctx, other: u8) -> i32 {
    if ctx.temper != REAVER {
        return 0;
    }
    let prey = ctx.strangers.iter().filter(|f| f.owner == other).any(|f| {
        ctx.armies.iter().any(|&a| {
            let mine = &state.armies[usize::from(a)];
            let power = crate::ctx::army_power(state, ctx.seat, mine.units);
            ctx.dist(mine.tile, f.tile) <= 4 && power * 10 >= f.power * 13 && power >= 7
        })
    });
    2 * i32::from(prey)
}

/// Whether the seat has the army to start this war: a strike that can take a city, or a raiding party.
fn ready(state: &MatchState, ctx: &Ctx, other: u8) -> bool {
    let strike = rivals::strike_power(state, ctx);
    let city = rivals::softest_city(state, ctx, other).is_some_and(|(_, d)| strike * 10 >= d * 9);
    let raid = ctx.temper == REAVER && ctx.total_units(state) >= 5 && strike >= 12;
    city || raid
}

fn renounce(state: &MatchState, ctx: &Ctx, target: Option<u8>, orders: &mut Vec<Order>) {
    let (bar, _) = rivals::war_bar(ctx);
    let done = others(state, ctx.seat).find(|&o| {
        let old = rivals::stance_age(state, ctx.seat, o) >= ALLIANCE_MIN_AGE;
        let pointless = rivals::common_cause(state, ctx, o).is_none();
        let tempted = ctx.temper == REAVER && rivals::motive(state, ctx, o) >= bar;
        stance_of(state, ctx.seat, o) == ALLIANCE && old && target != Some(o) && (pointless || tempted)
    });
    if let Some(realm_seat) = done {
        orders.push(Order::RenounceAlliance { realm_seat });
    }
}

fn outgoing(state: &MatchState, ctx: &Ctx, other: u8) -> bool {
    let entry = &state.stances[usize::from(ctx.seat)][usize::from(other)];
    entry.offer_kind != 0 && entry.offer_expires_round > ctx.round
}

fn proposals(state: &MatchState, ctx: &Ctx, target: Option<u8>, orders: &mut Vec<Order>) {
    let offer = alliance_offer(state, ctx, target, orders);
    let spurned = |o: &Order| matches!(*o, Order::ProposeTreaty { realm_seat, .. } if ctx.adviser && refused_lately(state, ctx, realm_seat, ALLIANCE));
    if let Some(order) = offer.filter(|o| !spurned(o)) {
        orders.push(order);
    }
    for other in others(state, ctx.seat) {
        if orders.len() >= 4 || outgoing(state, ctx, other) || mentioned(orders, other) || target == Some(other) {
            continue;
        }
        let stance = stance_of(state, ctx.seat, other);
        let Some(order) = truce_offer(state, ctx, other, stance) else {
            continue;
        };
        if ctx.adviser && refused_lately(state, ctx, other, TRUCE) {
            continue;
        }
        if stance == AT_WAR && rivals::losing_to(state, ctx, other) && ctx.round % 3 == 0 {
            if let Some(gift) = tribute(ctx, other) {
                orders.push(gift);
            }
        }
        orders.push(order);
    }
}

/// Rounds an adviser waits before offering again a treaty a realm refused (the refusal stays in the chronicle).
const REFUSAL_ROUNDS: u8 = 3;

/// Whether `other` refused the seat's offer of `kind` within the last `REFUSAL_ROUNDS` rounds.
fn refused_lately(state: &MatchState, ctx: &Ctx, other: u8, kind: u8) -> bool {
    state.chronicle.iter().any(|e| {
        e.seq != 0
            && e.kind == engine::event::TREATY_REFUSED
            && e.seat == other
            && e.other == ctx.seat
            && e.a == u16::from(kind)
            && e.round + REFUSAL_ROUNDS > ctx.round
    })
}

fn mentioned(orders: &[Order], other: u8) -> bool {
    orders.iter().any(|o| match *o {
        Order::AnswerTreaty { realm_seat, .. }
        | Order::DeclareWar { realm_seat }
        | Order::RenounceAlliance { realm_seat }
        | Order::ProposeTreaty { realm_seat, .. } => realm_seat == other,
        _ => false,
    })
}

fn truce_offer(state: &MatchState, ctx: &Ctx, other: u8, stance: u8) -> Option<Order> {
    let truce = |rounds| Order::ProposeTreaty { realm_seat: other, kind: TRUCE, rounds };
    let age = rivals::stance_age(state, ctx.seat, other);
    if stance == AT_WAR {
        let losing = rivals::losing_to(state, ctx, other);
        let winning = rivals::winning(state, ctx, other);
        let tired = match ctx.temper {
            REAVER => age >= 8 && !winning,
            CHANCELLOR => age >= 3 && !winning && rivals::runaway(state) != Some(other),
            _ => age >= 2 && !winning,
        };
        return (losing || tired).then(|| truce(if ctx.temper == REAVER { 3 } else { 5 }));
    }
    if stance != PEACE || ctx.temper == REAVER || ctx.round % 3 != ctx.seat % 3 {
        return None;
    }
    let (bar, _) = rivals::war_bar(ctx);
    let close = rivals::border_gap(state, ctx, other) <= 3;
    if ctx.temper == CHANCELLOR {
        let flank = ctx.round >= 5 && rivals::runaway(state) != Some(other) && rivals::motive(state, ctx, other) < bar;
        return (close && flank).then(|| truce(8));
    }
    let feared = rivals::their_force(state, ctx, other) > rivals::my_force(state, ctx);
    let peaceful = rivals::motive(state, ctx, other) < bar - 2;
    (feared && close && peaceful).then(|| truce(5))
}

/// One alliance offer to the partner with the best common cause, within the cap.
fn alliance_offer(state: &MatchState, ctx: &Ctx, target: Option<u8>, orders: &[Order]) -> Option<Order> {
    if rivals::alliances_of(state, ctx.seat) >= rivals::alliance_cap(state) {
        return None;
    }
    let (bar, _) = rivals::war_bar(ctx);
    others(state, ctx.seat)
        .filter(|&o| matches!(stance_of(state, ctx.seat, o), PEACE | TRUCE))
        .filter(|&o| target != Some(o) && !outgoing(state, ctx, o) && !mentioned(orders, o))
        .filter(|&o| rivals::motive(state, ctx, o) < bar && rivals::runaway(state) != Some(o))
        .filter(|&o| match rivals::common_cause(state, ctx, o) {
            Some(cause) => ctx.temper == CHANCELLOR || stance_of(state, ctx.seat, cause) == AT_WAR,
            None => false,
        })
        .max_by_key(|&o| (engine::renown(state, o), core::cmp::Reverse(o)))
        .map(|realm_seat| Order::ProposeTreaty { realm_seat, kind: ALLIANCE, rounds: 0 })
}

fn tribute(ctx: &Ctx, other: u8) -> Option<Order> {
    let gold = ctx.stock[GOLD] / 3;
    (gold >= 4).then_some(Order::SendTribute { realm_seat: other, resource: GOLD as u8, amount: gold as u16 })
}
