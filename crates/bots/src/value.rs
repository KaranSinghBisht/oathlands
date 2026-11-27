//! What one more unit of each resource per round is worth to the realm right now (tenths of a point).
use engine::data::*;
use engine::research::next_age;
use engine::*;

use crate::ctx::Ctx;

pub fn resource_values(state: &MatchState, ctx: &Ctx) -> [i32; 5] {
    let realm = &state.realms[usize::from(ctx.seat)];
    let early = ctx.round <= 8;
    let mut grain = 10;
    if ctx.net(GRAIN) <= 2 {
        grain += 8;
    }
    if ctx.net(GRAIN) >= 10 {
        grain -= 4;
    }
    let mut timber = if early { 10 } else { 7 };
    if ctx.stock[TIMBER] > 40 {
        timber /= 2;
    } else if ctx.stock[TIMBER] < 12 && ctx.net(TIMBER) <= 3 {
        timber += 6;
    }
    let wants_iron = realm.techs[CROWN_TRACK] >= 1 || realm.age >= 2 || ctx.realm == REALM_1;
    let mut iron = if wants_iron { 7 } else { 3 };
    if ctx.stock[IRON] > 25 {
        iron /= 2;
    }
    let age_gold = next_age(state, ctx.seat).map_or(0, |(_, cost)| u32::from(cost[GOLD]));
    let mut gold = if ctx.stock[GOLD] < age_gold { 8 } else { 5 };
    if ctx.stock[GOLD] > 50 {
        gold /= 2;
    }
    let lore = if ctx.round + 3 >= ctx.last_round { 6 } else { 12 };
    [grain, timber, iron, gold, lore]
}

/// Score of a steady yield, scaled so a farm early on is worth about 30.
pub fn yield_score(values: &[i32; 5], yields: [i32; 5]) -> i32 {
    let total: i32 = values.iter().zip(yields).map(|(v, y)| v * y).sum();
    total * 3 / 2
}

/// The extra yield the realm's traits and techs add to an improvement.
pub fn improvement_yield(state: &MatchState, ctx: &Ctx, what: u8) -> [i32; 5] {
    let mut out = IMPROVEMENTS.get(usize::from(what)).map_or([0; 5], |i| i.yield_);
    let guilds = i32::from(state.realms[usize::from(ctx.seat)].techs[COIN] >= 3);
    match (what, ctx.realm) {
        (FARM, REALM_6) => out[GRAIN] += REALM_6_FARM,
        (LUMBER, REALM_2) => out[TIMBER] += REALM_2_LUMBER,
        (MINE, REALM_1) => out[IRON] += REALM_1_MINE,
        (MARKET, REALM_0) => out[GOLD] += REALM_0_MARKET,
        _ => {}
    }
    match what {
        FARM => out[GRAIN] += guilds,
        LUMBER => out[TIMBER] += guilds,
        MINE => out[IRON] += guilds,
        _ => {}
    }
    out
}
