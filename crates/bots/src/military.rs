//! Army orders: attack, pillage, settle, defend, explore and march on the enemy.
use alloc::vec::Vec;

use engine::data::*;
use engine::orders::MoveKind;
use engine::sight::has_wonder;
use engine::*;

use crate::ctx::{army_power, units_of, Ctx};
use crate::fields::{Field, FAR};
use crate::goals::Goals;
use crate::profile;
use crate::Cand;

pub fn candidates(state: &MatchState, ctx: &Ctx, goals: &Goals, now: i64, out: &mut Vec<Cand>) {
    for &army in &ctx.armies {
        army_moves(state, ctx, goals, army, now, out);
    }
}

fn move_range(state: &MatchState, ctx: &Ctx, army: &Army) -> u8 {
    let riders = army.units[FOOT] == 0 && army.units[BOW] == 0;
    let base = match (riders, ctx.realm) {
        (true, REALM_3) => REALM_3_RIDER_RANGE,
        (true, _) => RIDER_MOVE_RANGE,
        _ => FOOT_MOVE_RANGE,
    };
    let realm = &state.realms[usize::from(ctx.seat)];
    let inside = state.tiles[usize::from(army.tile)].owner == ctx.seat;
    let bonus = u8::from(realm.techs[WAR] >= 2) + u8::from(has_wonder(state, ctx.seat, GATE));
    base + if inside { bonus } else { 0 }
}

fn army_moves(state: &MatchState, ctx: &Ctx, goals: &Goals, army: u8, now: i64, out: &mut Vec<Cand>) {
    let a = state.armies[usize::from(army)];
    let total = units_of(a.units);
    let spare = goals.spare(state, ctx, army);
    let range = move_range(state, ctx, &a);
    let goal = goal_name(state, ctx, goals, army, &a);
    let marching = matches!(goal, Some("war")) && ctx.threat_to(a.tile) == 0;
    let leave_penalty = if marching {
        i32::from(total - spare) * 3
    } else {
        i32::from(total - spare) * 14 + i32::from(total > spare) * 20
    };
    let half_ok = total >= 2 && spare >= total / 2 && spare < total;
    for to in 0..state.tile_count() as u16 {
        let d = ctx.dist(a.tile, to);
        if d == 0 || d > range {
            continue;
        }
        let Ok(kind) = engine::move_kind(state, army, to) else {
            continue;
        };
        if state.tiles[usize::from(to)].terrain == WATER && kind != MoveKind::Attack {
            continue;
        }
        let Some(score) = move_score(state, ctx, goals, army, &a, to, kind) else {
            continue;
        };
        let order = Order::Move { army, to, half: false };
        let penalty = if kind == MoveKind::Attack { leave_penalty / 3 } else { leave_penalty };
        out.push(Cand::checked(score - penalty, order));
        if kind == MoveKind::Attack && total >= 4 && total > spare {
            if let Some(score) = half_attack_score(state, army, to) {
                out.push(Cand::new(score, Order::Move { army, to, half: true }));
            }
        }
        if half_ok && matches!(kind, MoveKind::Move | MoveKind::Explore) {
            let order = Order::Move { army, to, half: true };
            if check(state, ctx.seat, &order, now).is_ok() {
                out.push(Cand::checked(score - 4, order));
            }
        }
    }
}

fn move_score(
    state: &MatchState,
    ctx: &Ctx,
    goals: &Goals,
    army: u8,
    a: &Army,
    to: u16,
    kind: MoveKind,
) -> Option<i32> {
    match kind {
        MoveKind::Attack => attack_score(state, army, to),
        MoveKind::Pillage => Some(pillage_score(ctx, a)),
        MoveKind::Merge => merge_score(state, ctx, goals, a, to),
        MoveKind::Move | MoveKind::Explore => {
            let score = travel_score(state, ctx, goals, army, a, to, kind);
            (score > 0).then_some(score - danger(state, ctx, a, to))
        }
    }
}

fn attack_score(state: &MatchState, army: u8, to: u16) -> Option<i32> {
    let preview = engine::battle_preview(state, army, to)?;
    if !preview.attacker_wins {
        return None;
    }
    let mut score = 62 + i32::from(preview.defender_losses) * 5 - i32::from(preview.attacker_losses) * 4;
    let tile = &state.tiles[usize::from(to)];
    if tile.city != NONE {
        let capital = state.cities.get(usize::from(tile.city)).is_some_and(|c| c.capital != 0);
        score += 90 + if capital { 60 } else { 0 };
    }
    Some(score.max(20))
}

/// A garrison strikes out with half its units when half is enough to win.
fn half_attack_score(state: &MatchState, army: u8, to: u16) -> Option<i32> {
    let preview = engine::battle::battle_preview_half(state, army, to, true)?;
    preview.attacker_wins.then(|| {
        let tile = &state.tiles[usize::from(to)];
        let city = if tile.city != NONE { 90 } else { 0 };
        (56 + city + i32::from(preview.defender_losses) * 5 - i32::from(preview.attacker_losses) * 4).max(16)
    })
}

fn pillage_score(ctx: &Ctx, a: &Army) -> i32 {
    let riders = a.units[FOOT] == 0 && a.units[BOW] == 0;
    let ashkar = if ctx.realm == REALM_3 { 18 } else { 0 };
    32 + if riders { 8 } else { 0 } + ashkar + profile::aggression(ctx) / 2
}

fn merge_score(state: &MatchState, ctx: &Ctx, goals: &Goals, a: &Army, to: u16) -> Option<i32> {
    if !ctx.at_war_with_anyone(state) || ctx.is_city_tile(state, to) {
        return None;
    }
    let closer = goals.enemy.progress(state, a.tile, to) >= 0;
    closer.then_some(10)
}

/// The one goal an army pursues this decision, so that it never walks back and forth between two.
pub(crate) fn army_goal<'g>(state: &MatchState, ctx: &Ctx, goals: &'g Goals, army: u8, a: &Army) -> Option<(&'g Field, i32)> {
    goal_name(state, ctx, goals, army, a).map(|name| match name {
        "defend" => (&goals.defend, 50),
        "settle" => (&goals.site_field, 44),
        "war" => (&goals.enemy, profile::aggression(ctx)),
        "ruin" => (&goals.ruins, 22),
        "gather" => (&goals.gather, 20),
        "join" => (&goals.join, 30),
        _ => (&goals.frontier, explore_value(ctx)),
    })
}

fn explore_value(ctx: &Ctx) -> i32 {
    match ctx.round {
        0..=8 => 14,
        9..=14 => 6,
        _ => 2,
    }
}

/// Big enough to strike: five units, or three riders for raiding.
fn massed(a: &Army) -> bool {
    let units = units_of(a.units);
    units >= 5 || (a.units[FOOT] == 0 && a.units[BOW] == 0 && units >= 3)
}

pub(crate) fn goal_name(state: &MatchState, ctx: &Ctx, goals: &Goals, army: u8, a: &Army) -> Option<&'static str> {
    let defending = goals.defend.from(state, a.tile);
    let leads = goals.main == Some(army) && !goals.peril;
    if defending != 0 && defending <= 6 && !leads {
        return Some("defend");
    }
    if goals.settler == Some(army) {
        return Some("settle");
    }
    if goals.staging && goals.spare(state, ctx, army) > 0 && goals.gather.from(state, a.tile) != FAR {
        return (goals.gather.from(state, a.tile) > 0).then_some("gather");
    }
    if in_war_reach(state, ctx, goals, army, a) {
        return war_goal(state, ctx, goals, army, a);
    }
    if goals.ruins.from(state, a.tile) <= 6 {
        return Some("ruin");
    }
    (goals.frontier.from(state, a.tile) != FAR).then_some("explore")
}

/// At war, with units to spare and an enemy target within reach: the army's goal is the war's (`war_goal`).
pub(crate) fn in_war_reach(state: &MatchState, ctx: &Ctx, goals: &Goals, army: u8, a: &Army) -> bool {
    ctx.at_war_with_anyone(state) && goals.enemy.from(state, a.tile) <= 16 && goals.spare(state, ctx, army) > 0
}

/// A field army at war: the main army marches once it has the power the target needs, and otherwise waits at
/// the camp; the other field armies join it.
fn war_goal(state: &MatchState, _ctx: &Ctx, goals: &Goals, army: u8, a: &Army) -> Option<&'static str> {
    let camped = goals.gather.from(state, a.tile);
    let regroup = (camped > 0 && camped != FAR).then_some("gather");
    if goals.main != Some(army) {
        let main_tile = goals.main.map(|m| state.armies[usize::from(m)].tile);
        if main_tile.is_some_and(|t| t != a.tile) && goals.join.from(state, a.tile) <= 5 {
            return Some("join");
        }
        return if massed(a) { Some("war") } else { regroup };
    }
    if massed(a) {
        Some("war")
    } else {
        regroup
    }
}

fn travel_score(
    state: &MatchState,
    ctx: &Ctx,
    goals: &Goals,
    army: u8,
    a: &Army,
    to: u16,
    kind: MoveKind,
) -> i32 {
    let Some((field, value)) = army_goal(state, ctx, goals, army, a) else {
        return 0;
    };
    let progress = field.progress(state, a.tile, to);
    if progress <= 0 {
        return 0;
    }
    let bonus = if kind == MoveKind::Explore { 4 } else { 0 };
    value * progress + bonus + jitter(ctx, army, to)
}

fn jitter(ctx: &Ctx, army: u8, to: u16) -> i32 {
    let h = u32::from(to).wrapping_mul(2_654_435_761)
        ^ u32::from(army).wrapping_mul(40_503)
        ^ u32::from(ctx.round).wrapping_mul(977);
    (h >> 29) as i32
}

/// Penalty for stepping where visible hostile armies would crush the army.
fn danger(state: &MatchState, ctx: &Ctx, a: &Army, to: u16) -> i32 {
    let mine = army_power(state, ctx.seat, a.units);
    let threat = ctx.threat_to(to);
    if threat > mine * 6 / 5 {
        30
    } else {
        0
    }
}
