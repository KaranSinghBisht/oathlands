//! Temperament and realm leanings, as numbers the planners weigh.
use engine::data::*;
use engine::*;

use crate::ctx::{Ctx, Foe};

pub const WARDEN: u8 = 0;
pub const REAVER: u8 = 1;
pub const CHANCELLOR: u8 = 2;
/// An agent's advisers (`advise` sets it on its private copy only): they plan with `adviser_temper`, plus the
/// habits keyed on `Ctx::adviser`. No seat of a real match carries it.
pub const ADVISER: u8 = 3;

/// Research weight per track (war, crown, coin, lore) for a temperament.
const TRACK_WEIGHTS: [[i32; 4]; 3] = [[3, 5, 4, 4], [6, 4, 2, 3], [2, 4, 5, 6]];

/// Realm leanings per track, added to the temperament weights.
const REALM_TRACKS: [[i32; 4]; 8] = [
    [0, 0, 3, 0],
    [1, 2, 0, 0],
    [1, 0, 0, 1],
    [2, 0, 0, 0],
    [0, 0, 0, 3],
    [0, 0, 1, 1],
    [0, 3, 0, 0],
    [0, 1, 0, 1],
];

/// The temperament an agent's advisers plan with, by realm. Over 800 four-seat and 400 eight-seat matches the
/// Warden's plan did best, or within noise of the best, for every realm (`progress/counsel.md`).
const ADVISER_TEMPERS: [u8; 8] = [WARDEN; 8];

pub fn adviser_temper(realm: u8) -> u8 {
    ADVISER_TEMPERS.get(usize::from(realm)).copied().unwrap_or(WARDEN)
}

pub fn track_weight(ctx: &Ctx, track: usize) -> i32 {
    let realm = REALM_TRACKS.get(usize::from(ctx.realm)).map_or(0, |r| r[track]);
    TRACK_WEIGHTS[usize::from(ctx.temper)][track] + realm
}

/// Units the realm wants outside its garrisons, ready to strike.
/// At war the target grows with `need`, the power the strike needs for the softest enemy city.
pub fn field_target(state: &MatchState, ctx: &Ctx, need: u32) -> u16 {
    let war = ctx.at_war_with_anyone(state);
    let round = u16::from(ctx.round);
    let base = match ctx.temper {
        REAVER if round >= 3 => 2 * round,
        WARDEN | CHANCELLOR if war => 8,
        WARDEN if round >= 8 => 4,
        CHANCELLOR if ctx.round + 5 >= ctx.last_round => 10,
        CHANCELLOR if round >= 6 => 4,
        _ => 0,
    };
    let realm = match ctx.realm {
        REALM_3 if round >= 3 => 3,
        REALM_7 if round >= 5 => 2,
        _ => 0,
    };
    let per_unit = crate::ctx::army_power(state, ctx.seat, [0, 1, 0]).max(1);
    let siege = if war { (need / per_unit) as u16 + 1 } else { 0 };
    let shut_in = if ctx.boxed { crate::boxed::FIELD_UNITS } else { 0 };
    (base.max(siege).max(shut_in) + realm).min(u16::from(ctx.size_cap) * 2)
}

/// How much the bot values closing on enemy land while at war.
pub fn aggression(ctx: &Ctx) -> i32 {
    let base = [30, 50, 36][usize::from(ctx.temper)];
    base + if ctx.realm == REALM_3 { 8 } else { 0 }
}

/// Unit types in order of preference for a recruit.
pub fn unit_order(state: &MatchState, ctx: &Ctx, garrison: bool) -> [usize; 3] {
    let mut scores = [100i32, 100, 80];
    let share = enemy_shares(ctx.foes.iter().chain(ctx.strangers.iter()));
    scores[FOOT] += share[HORSE] * 12 / 100;
    scores[BOW] += share[FOOT] * 12 / 100;
    scores[HORSE] += share[BOW] * 12 / 100;
    if garrison {
        scores[BOW] += 60;
        scores[FOOT] += 30;
        scores[HORSE] -= 60;
    } else {
        scores[HORSE] += 30 + if ctx.temper == REAVER { 40 } else { 0 };
    }
    let (unit, bonus) = match ctx.realm {
        REALM_3 => (HORSE, 130),
        REALM_7 if saving_for_age(state, ctx) => (HORSE, 0),
        REALM_7 => (HORSE, 40),
        REALM_2 => (BOW, 80),
        REALM_4 => (BOW, 40),
        REALM_0 if ctx.stock[GOLD] >= 8 => (FOOT, 60),
        REALM_6 => (FOOT, 60),
        REALM_1 => (FOOT, 50),
        _ => (FOOT, 15),
    };
    scores[unit] += bonus;
    if ctx.realm != REALM_3 && state.realms[usize::from(ctx.seat)].stock[GOLD] < 4 {
        scores[HORSE] -= 200;
    }
    let mut order = [FOOT, BOW, HORSE];
    order.sort_by_key(|&u| -scores[u]);
    order
}

/// Whether gold spent on riders now would delay the next age.
fn saving_for_age(state: &MatchState, ctx: &Ctx) -> bool {
    engine::research::next_age(state, ctx.seat).is_some_and(|(_, cost)| ctx.stock[GOLD] < u32::from(cost[GOLD]) + 4)
}

fn enemy_shares<'a>(foes: impl Iterator<Item = &'a Foe>) -> [i32; 3] {
    let mut counts = [0i32; 3];
    for foe in foes {
        for (c, &u) in counts.iter_mut().zip(&foe.units) {
            *c += i32::from(u);
        }
    }
    let total: i32 = counts.iter().sum();
    if total == 0 {
        return [0; 3];
    }
    counts.map(|c| c * 100 / total)
}
