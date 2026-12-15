//! The Council action: advance an age when ready, otherwise research the best affordable track.
use engine::data::*;
use engine::research::{next_age, research_cost};
use engine::*;

use crate::ctx::Ctx;
use crate::profile::{self, REAVER};

pub fn choose(state: &MatchState, ctx: &Ctx) -> Option<Order> {
    let realm = &state.realms[usize::from(ctx.seat)];
    if realm.council_used >= COUNCIL_ACTIONS {
        return None;
    }
    if age_ready(state, ctx) {
        return Some(Order::AdvanceAge);
    }
    (0..4u8)
        .filter_map(|track| {
            let cost = research_cost(state, ctx.seat, track)?;
            (u32::from(cost) <= realm.stock[LORE]).then(|| (track_score(state, ctx, track, cost), track))
        })
        .max()
        .map(|(_, track)| Order::Research { track })
}

pub(crate) fn age_ready(state: &MatchState, ctx: &Ctx) -> bool {
    let Some((needed, cost)) = next_age(state, ctx.seat) else {
        return false;
    };
    let realm = &state.realms[usize::from(ctx.seat)];
    let techs: u16 = realm.techs.iter().map(|&t| u16::from(t)).sum();
    if techs < u16::from(needed) {
        return false;
    }
    let buffer = ctx.upkeep[GRAIN];
    let grain = u32::from(cost[GRAIN]) + buffer;
    realm.stock[GRAIN] >= grain && realm.stock[GOLD] >= u32::from(cost[GOLD])
}

fn track_score(state: &MatchState, ctx: &Ctx, track: u8, cost: u16) -> i32 {
    let i = usize::from(track);
    let level = state.realms[usize::from(ctx.seat)].techs[i];
    let mut score = profile::track_weight(ctx, i) * 12 - i32::from(cost);
    score += match (i, level) {
        (CROWN_TRACK, 0) if ctx.cities.len() + 1 >= usize::from(ctx.city_cap) => 30,
        (CROWN_TRACK, 1) if ctx.cities.len() >= usize::from(ctx.city_cap) => 16,
        (LORE_TRACK, 0) => 10,
        (COIN, 0) => 6,
        (WAR, 0) if ctx.temper == REAVER => 10,
        (WAR, 1) if ctx.at_war_with_anyone(state) => 10,
        (WAR, 2) if ctx.at_war_with_anyone(state) => 8,
        _ => 0,
    };
    score
}
