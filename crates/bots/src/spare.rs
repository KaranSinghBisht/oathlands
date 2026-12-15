//! What the advisers do with Orders the house planner leaves unspent (`advise` only; house bots never call this):
//! take a ruin in reach, step an army back into supply, fill a short garrison one unit at a time, and bring an army
//! that has nothing left to do back to a city. After
//! each, the house planner gets the turn back. Grain and gold held for the next age or a city stay held: spending
//! them on troops cost the adviser-led seat Renown in the native comparison (`sim --adviser`).
use alloc::vec::Vec;

use engine::orders::{recruit_limit, MoveKind};
use engine::*;

use crate::ctx::{garrison_units, Ctx};
use crate::economy::{age_reserve, eats_reserve, feedable, reserved, unit_cost};
use crate::goals::Goals;
use crate::fields::Field;
use crate::{fields, military, profile, Planner};

/// Spends what the house planner left, one order at a time.
pub(crate) fn spend(planner: &mut Planner) {
    for _ in 0..crate::MAX_ORDERS {
        if planner.sim.realms[usize::from(planner.seat)].orders_left == 0 {
            return;
        }
        let Some(order) = next(planner) else {
            return;
        };
        if !planner.push(order) {
            return;
        }
        planner.run_orders();
    }
}

fn next(planner: &Planner) -> Option<Order> {
    let state = &*planner.sim;
    let ctx = Ctx::new(state, planner.seat);
    let goals = Goals::new(state, &ctx);
    let legal = |order: &Order| !planner.banned.contains(order) && check(state, ctx.seat, order, planner.now).is_ok();
    let mut options = ruins(state, &ctx, &goals);
    options.extend(resupply(state, &ctx, &goals));
    options.extend(fill(state, &ctx, &goals));
    options.extend(home(state, &ctx, &goals));
    options.into_iter().find(legal)
}

/// A free reward in reach: an army no city needs steps onto an untaken ruin it knows of, whatever its goal (a settler
/// waiting for the founding cost, say). The engine's check decides what is in reach.
fn ruins(state: &MatchState, ctx: &Ctx, goals: &Goals) -> Vec<Order> {
    let mut out = toward_ruins(state, ctx, goals);
    for &army in &ctx.armies {
        let a = state.armies[usize::from(army)];
        if goals.spare(state, ctx, army) < crate::ctx::units_of(a.units) {
            continue;
        }
        for &ruin in state.header.ruin_tiles.iter().filter(|&&t| t != NO_TILE && goals.ruins.at(t) == 0) {
            let step = matches!(engine::move_kind(state, army, ruin), Ok(MoveKind::Move | MoveKind::Explore));
            let order = Order::Move { army, to: ruin, half: false };
            if step && ctx.dist(a.tile, ruin) <= 2 && crate::guard::allows(state, ctx, goals, order) {
                out.push(order);
            }
        }
    }
    out
}

/// An army left standing out of supply would lose a unit when the round turns: a step back into supply, toward home.
fn resupply(state: &MatchState, ctx: &Ctx, goals: &Goals) -> Vec<Order> {
    let mut out = Vec::new();
    for &army in &ctx.armies {
        let a = state.armies[usize::from(army)];
        if engine::round::supplied(state, army) {
            continue;
        }
        let toward = destination(state, ctx, goals, a.tile);
        let mut steps: Vec<(u8, u16)> = (0..state.tile_count() as u16)
            .filter(|&to| ctx.dist(a.tile, to) <= 2 && crate::ctx::supplied_at(state, ctx.seat, to))
            .filter(|&to| matches!(engine::move_kind(state, army, to), Ok(MoveKind::Move | MoveKind::Explore | MoveKind::Merge)))
            .map(|to| (toward.as_ref().map_or(0, |(_, field)| field.at(to)), to))
            .collect();
        steps.sort();
        out.extend(steps.into_iter().map(|(_, to)| Order::Move { army, to, half: false }));
    }
    out
}

/// A step for every army whose goal is a ruin, so leftover Orders go where the notes point. The notes name a ruin only
/// when this finds a step (`counsel::opportunity`).
pub(crate) fn toward_ruins(state: &MatchState, ctx: &Ctx, goals: &Goals) -> Vec<Order> {
    let mut out = Vec::new();
    for &army in &ctx.armies {
        let a = state.armies[usize::from(army)];
        if military::goal_name(state, ctx, goals, army, &a) != Some("ruin") {
            continue;
        }
        let mut steps: Vec<(i32, u16)> = (0..state.tile_count() as u16)
            .filter(|&to| ctx.dist(a.tile, to) <= 2)
            .filter(|&to| matches!(engine::move_kind(state, army, to), Ok(MoveKind::Move | MoveKind::Explore)))
            .map(|to| (goals.ruins.progress(state, a.tile, to), to))
            .filter(|&(progress, _)| progress > 0)
            .collect();
        steps.sort_by_key(|&(progress, to)| (core::cmp::Reverse(progress), to));
        let legal = |o: &Order| check(state, ctx.seat, o, state.header.round_started_at).is_ok();
        out.extend(steps.into_iter().map(|(_, to)| Order::Move { army, to, half: false }).filter(|o| legal(o) && crate::guard::allows(state, ctx, goals, *o)));
    }
    out
}

/// Recruits for the city whose garrison is furthest below what it wants, largest affordable batch first (the house
/// planner raises two at a time), while the realm can feed every unit and keeps what it holds back.
fn fill(state: &MatchState, ctx: &Ctx, goals: &Goals) -> Vec<Order> {
    let Some((city, deficit)) = ctx
        .cities
        .iter()
        .map(|&c| {
            let tile = state.cities[usize::from(c)].tile;
            (c, goals.wanted_at(state, tile).saturating_sub(garrison_units(state, ctx.seat, tile)))
        })
        .filter(|&(_, deficit)| deficit > 0)
        .max_by_key(|&(c, deficit)| (deficit, core::cmp::Reverse(c)))
    else {
        return Vec::new();
    };
    let found = reserved(state, ctx, goals);
    let age = age_reserve(state, ctx);
    let top = deficit.min(u16::from(recruit_limit(state, city))) as u8;
    let mut out = Vec::new();
    for unit in profile::unit_order(state, ctx, true) {
        for count in (1..=top).rev() {
            let cost = unit_cost(ctx, unit).map(|c| c * u16::from(count));
            if !eats_reserve(ctx, &found, cost) && !eats_reserve(ctx, &age, cost) && feedable(ctx, state, unit, count, false) {
                out.push(Order::Recruit { city, unit: unit as u8, count });
            }
        }
    }
    out
}

/// Where an army with no goal of its own goes home to: the nearest city short of defenders, else the nearest city,
/// with that city's distance field. The reason for the step names the same city (`reasons::home_reason`).
pub(crate) fn destination(state: &MatchState, ctx: &Ctx, goals: &Goals, from: u16) -> Option<(u8, Field)> {
    let short: Vec<u8> = ctx
        .cities
        .iter()
        .copied()
        .filter(|&c| {
            let tile = state.cities[usize::from(c)].tile;
            garrison_units(state, ctx.seat, tile) < goals.wanted_at(state, tile)
        })
        .collect();
    let pool = if short.is_empty() { &ctx.cities } else { &short };
    pool.iter()
        .map(|&c| (c, fields::build(state, ctx.seat, &[state.cities[usize::from(c)].tile])))
        .min_by_key(|(c, field)| (field.from(state, from), *c))
}

/// A step home for every army with no goal of its own (nothing to settle, explore, defend or strike), or an explorer
/// whose every way into the fog is closed, toward its `destination`; it may join the garrison there.
fn home(state: &MatchState, ctx: &Ctx, goals: &Goals) -> Vec<Order> {
    let mut out = Vec::new();
    for &army in &ctx.armies {
        let a = state.armies[usize::from(army)];
        // The house plan runs first, so an explorer still standing here has no legal step toward the fog left.
        let idle = matches!(military::goal_name(state, ctx, goals, army, &a), None | Some("explore"));
        if !idle || ctx.is_city_tile(state, a.tile) || goals.spare(state, ctx, army) == 0 {
            continue;
        }
        let Some((_, field)) = destination(state, ctx, goals, a.tile) else {
            continue;
        };
        let mut steps: Vec<(i32, u16)> = (0..state.tile_count() as u16)
            .filter(|&to| ctx.dist(a.tile, to) <= 2)
            .filter(|&to| matches!(engine::move_kind(state, army, to), Ok(MoveKind::Move | MoveKind::Explore | MoveKind::Merge)))
            .map(|to| (field.progress(state, a.tile, to), to))
            .filter(|&(progress, _)| progress > 0)
            .collect();
        steps.sort_by_key(|&(progress, to)| (core::cmp::Reverse(progress), to));
        out.extend(steps.into_iter().map(|(_, to)| Order::Move { army, to, half: false }));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ctx::supplied_at;
    use crate::profile::ADVISER;
    use crate::testkit::generated;
    use engine::data::*;

    #[test]
    fn an_army_out_of_supply_gets_a_step_back_into_it() {
        for seed in 0..60 {
            let mut state = generated(seed);
            state.header.round = 5;
            state.seats[0].temperament = ADVISER;
            let ctx = Ctx::new(&state, 0);
            let Some(&army) = ctx.armies.first() else { continue };
            let out = (0..state.tile_count() as u16).find(|&t| {
                let land = state.tiles[usize::from(t)].terrain <= WASTES && state.tiles[usize::from(t)].owner == NONE;
                land && !supplied_at(&state, 0, t)
                    && crate::fields::neighbours(&state, t).any(|n| supplied_at(&state, 0, n) && state.tiles[usize::from(n)].owner == NONE && state.tiles[usize::from(n)].terrain <= WASTES)
            });
            let Some(out) = out else { continue };
            state.armies[usize::from(army)].tile = out;
            assert!(!engine::round::supplied(&state, army));
            let ctx = Ctx::new(&state, 0);
            let goals = Goals::new(&state, &ctx);
            let steps = resupply(&state, &ctx, &goals);
            assert!(!steps.is_empty(), "seed {seed}: no step back into supply");
            for step in steps {
                let Order::Move { to, .. } = step else { panic!("{step:?}") };
                assert!(supplied_at(&state, 0, to), "seed {seed}: {step:?} stays out of supply");
            }
            let mut planner = Planner::new(&state, 0, state.header.round_started_at);
            planner.orders.clear();
            let chosen = next(&planner);
            assert!(chosen.is_some_and(|o| matches!(o, Order::Move { to, .. } if supplied_at(&state, 0, to))), "seed {seed}: spare chose {chosen:?}");
            return;
        }
        panic!("no map in 60 seeds had land just out of supply");
    }
}
