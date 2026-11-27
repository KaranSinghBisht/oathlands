//! Treaties, war and tribute, per temperament.
use alloc::vec::Vec;

use engine::data::*;
use engine::event::TRIBUTE_SENT;
use engine::sight::{last_seen_city, terrain_known};
use engine::*;

use crate::ctx::{army_power, stance_of, Ctx};
use crate::profile::{CHANCELLOR, REAVER, WARDEN};

/// Up to three diplomatic orders for this turn. Banners mode has fixed stances.
pub fn choose(state: &MatchState, ctx: &Ctx) -> Vec<Order> {
    let mut orders = Vec::new();
    if state.header.mode == BANNERS {
        return orders;
    }
    answers(state, ctx, &mut orders);
    if let Some(order) = declaration(state, ctx) {
        orders.push(order);
    }
    proposals(state, ctx, &mut orders);
    orders.truncate(3);
    orders
}

fn others<'a>(state: &'a MatchState, ctx: &Ctx) -> impl Iterator<Item = u8> + 'a {
    let seat = ctx.seat;
    let count = state.seat_count() as u8;
    (0..count).filter(move |&o| o != seat && state.is_living(o))
}

/// Seats ordered by Renown, highest first.
pub fn leaders(state: &MatchState) -> Vec<u8> {
    let mut seats: Vec<u8> = (0..state.seat_count() as u8).filter(|&s| state.is_living(s)).collect();
    seats.sort_by_key(|&s| (-engine::renown(state, s), s));
    seats
}

fn answers(state: &MatchState, ctx: &Ctx, orders: &mut Vec<Order>) {
    for other in others(state, ctx) {
        let offer = state.stances[usize::from(other)][usize::from(ctx.seat)];
        if !matches!(offer.offer_kind, TRUCE | ALLIANCE) || offer.offer_expires_round <= ctx.round {
            continue;
        }
        let accept = accepts(state, ctx, other, offer.offer_kind);
        orders.push(Order::AnswerTreaty { realm_seat: other, accept });
    }
}

fn accepts(state: &MatchState, ctx: &Ctx, other: u8, kind: u8) -> bool {
    let leader = leaders(state).first().copied().unwrap_or(NONE);
    let stronger = engine::renown(state, other) > engine::renown(state, ctx.seat);
    let war = stance_of(state, ctx.seat, other) == AT_WAR;
    match (ctx.temper, kind) {
        (WARDEN, TRUCE) => true,
        (WARDEN, _) => other != leader || !stronger,
        (REAVER, TRUCE) if war => losing_to(state, ctx, other) || paid_by(state, ctx, other),
        (REAVER, TRUCE) => stronger,
        (REAVER, _) => stronger,
        (CHANCELLOR, TRUCE) => other != leader || losing_to(state, ctx, other),
        _ => other != leader,
    }
}

/// Whether the other realm's visible armies outmatch this realm's whole force.
fn losing_to(state: &MatchState, ctx: &Ctx, other: u8) -> bool {
    let theirs: u32 = ctx.foes.iter().filter(|f| f.owner == other).map(|f| f.power).sum();
    let ours: u32 = ctx
        .armies
        .iter()
        .map(|&a| army_power(state, ctx.seat, state.armies[usize::from(a)].units))
        .sum();
    theirs > ours * 6 / 5
}

fn paid_by(state: &MatchState, ctx: &Ctx, other: u8) -> bool {
    state.chronicle.iter().any(|e| {
        e.kind == TRIBUTE_SENT && e.seat == other && e.other == ctx.seat && e.round + 1 >= ctx.round
    })
}

/// A met realm whose cities, land or armies lie within reach of this realm's cities.
fn neighbour(state: &MatchState, ctx: &Ctx, other: u8) -> bool {
    let near = |tile: u16| {
        ctx.cities
            .iter()
            .any(|&mine| ctx.dist(state.cities[usize::from(mine)].tile, tile) <= 7)
    };
    let city = (0..MAX_CITIES as u8).any(|c| {
        last_seen_city(state, ctx.seat, c).is_some_and(|seen| seen.owner == other)
            && near(state.cities[usize::from(c)].tile)
    });
    let land = (0..state.tile_count() as u16).any(|t| {
        state.tiles[usize::from(t)].owner == other && terrain_known(state, ctx.seat, t) && near(t)
    });
    city || land || ctx.strangers.iter().any(|f| f.owner == other && near(f.tile))
}

fn declaration(state: &MatchState, ctx: &Ctx) -> Option<Order> {
    let ranks = leaders(state);
    let wars = others(state, ctx).filter(|&o| stance_of(state, ctx.seat, o) == AT_WAR).count();
    let units = ctx.total_units(state);
    let mine = engine::renown(state, ctx.seat);
    let next = ranks.iter().find(|&&s| s != ctx.seat).map_or(0, |&s| engine::renown(state, s));
    let dominant = ctx.round >= 6 && mine * 2 >= next * 3 && units >= 10;
    let target = match ctx.temper {
        REAVER if ctx.round >= 3 && wars < 2 && units >= 5 => weakest_neighbour(state, ctx),
        WARDEN if ctx.round >= 8 && wars == 0 && mine * 5 >= next * 7 && units >= 10 => {
            weakest_neighbour(state, ctx)
        }
        CHANCELLOR => chancellor_target(state, ctx, &ranks, units),
        _ => None,
    };
    let target = target
        .or_else(|| if ctx.temper == REAVER && wars < 2 { easy_prey(state, ctx) } else { None })
        .or_else(|| if dominant && wars == 0 { weakest_neighbour(state, ctx) } else { None })?;
    Some(Order::DeclareWar { realm_seat: target })
}

/// A realm at unsworn peace with an army in reach that one of ours clearly outmatches.
fn easy_prey(state: &MatchState, ctx: &Ctx) -> Option<u8> {
    if ctx.round < 3 {
        return None;
    }
    ctx.strangers
        .iter()
        .filter(|f| {
            ctx.armies.iter().any(|&a| {
                let mine = &state.armies[usize::from(a)];
                let power = army_power(state, ctx.seat, mine.units);
                ctx.dist(mine.tile, f.tile) <= 4 && power * 10 >= f.power * 13 && power >= 7
            })
        })
        .min_by_key(|f| (f.power, f.owner))
        .map(|f| f.owner)
}

fn weakest_neighbour(state: &MatchState, ctx: &Ctx) -> Option<u8> {
    others(state, ctx)
        .filter(|&o| stance_of(state, ctx.seat, o) == PEACE)
        .min_by_key(|&o| (!neighbour(state, ctx, o), reach_to(state, ctx, o) / 3, engine::renown(state, o), o))
}

/// Distance from this realm's cities to the nearest land of the other realm that it has explored.
fn reach_to(state: &MatchState, ctx: &Ctx, other: u8) -> u8 {
    (0..state.tile_count() as u16)
        .filter(|&t| state.tiles[usize::from(t)].owner == other && terrain_known(state, ctx.seat, t))
        .flat_map(|t| ctx.cities.iter().map(move |&c| (t, c)))
        .map(|(t, c)| ctx.dist(state.cities[usize::from(c)].tile, t))
        .min()
        .unwrap_or(u8::MAX)
}

fn chancellor_target(state: &MatchState, ctx: &Ctx, ranks: &[u8], units: u16) -> Option<u8> {
    let leader = *ranks.first()?;
    if leader == ctx.seat || stance_of(state, ctx.seat, leader) != PEACE {
        return None;
    }
    let allied_war = others(state, ctx).any(|o| {
        stance_of(state, ctx.seat, o) == ALLIANCE && stance_of(state, o, leader) == AT_WAR
    });
    let late = ctx.round + 4 >= ctx.last_round && units >= 10;
    (neighbour(state, ctx, leader) && (allied_war || late)).then_some(leader)
}

fn outgoing(state: &MatchState, ctx: &Ctx, other: u8) -> bool {
    let entry = &state.stances[usize::from(ctx.seat)][usize::from(other)];
    entry.offer_kind != 0 && entry.offer_expires_round > ctx.round
}

fn proposals(state: &MatchState, ctx: &Ctx, orders: &mut Vec<Order>) {
    let ranks = leaders(state);
    let leader = ranks.first().copied().unwrap_or(NONE);
    for other in others(state, ctx) {
        if orders.len() >= 3 || outgoing(state, ctx, other) || answered(orders, other) {
            continue;
        }
        let stance = stance_of(state, ctx.seat, other);
        if let Some(order) = proposal(state, ctx, other, stance, leader, &ranks) {
            if stance == AT_WAR && losing_to(state, ctx, other) && ctx.round % 3 == 0 {
                if let Some(gift) = tribute(ctx, other) {
                    orders.push(gift);
                }
            }
            orders.push(order);
        }
    }
}

fn answered(orders: &[Order], other: u8) -> bool {
    orders.iter().any(|o| match *o {
        Order::AnswerTreaty { realm_seat, .. } | Order::DeclareWar { realm_seat } => realm_seat == other,
        _ => false,
    })
}

fn proposal(state: &MatchState, ctx: &Ctx, other: u8, stance: u8, leader: u8, ranks: &[u8]) -> Option<Order> {
    let truce = |rounds| Order::ProposeTreaty { realm_seat: other, kind: TRUCE, rounds };
    match (ctx.temper, stance) {
        (WARDEN, AT_WAR) => Some(truce(5)),
        (WARDEN, PEACE) if ctx.round % 3 == ctx.seat % 3 && neighbour(state, ctx, other) => {
            Some(truce(8))
        }
        (REAVER, AT_WAR) if losing_to(state, ctx, other) => Some(truce(3)),
        (CHANCELLOR, AT_WAR) if other != leader => Some(truce(5)),
        (CHANCELLOR, PEACE | TRUCE) if second(ranks, ctx.seat) == Some(other) => {
            Some(Order::ProposeTreaty { realm_seat: other, kind: ALLIANCE, rounds: 0 })
        }
        _ => None,
    }
}

/// The strongest realm other than the leader and this seat.
fn second(ranks: &[u8], seat: u8) -> Option<u8> {
    let leader = *ranks.first()?;
    ranks.iter().copied().find(|&s| s != leader && s != seat)
}

fn tribute(ctx: &Ctx, other: u8) -> Option<Order> {
    let gold = ctx.stock[GOLD] / 3;
    (gold >= 4).then_some(Order::SendTribute { realm_seat: other, resource: GOLD as u8, amount: gold as u16 })
}
