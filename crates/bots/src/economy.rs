//! City orders: found, upgrade, build and recruit.
use alloc::vec::Vec;

use engine::data::*;
use engine::orders::{build_cost, recruit_limit};
use engine::*;

use crate::ctx::{garrison_units, units_of, Ctx};
use crate::goals::Goals;
use crate::profile::{self, CHANCELLOR, REAVER, WARDEN};
use crate::sites;
use crate::value;
use crate::Cand;

pub fn candidates(state: &MatchState, ctx: &Ctx, goals: &Goals, now: i64, out: &mut Vec<Cand>) {
    found(state, ctx, out);
    for &city in &ctx.cities {
        out.push(Cand::new(upgrade_score(ctx), Order::UpgradeCity { city }));
        recruit(state, ctx, goals, city, now, out);
    }
    builds(state, ctx, goals, out);
}

fn found(state: &MatchState, ctx: &Ctx, out: &mut Vec<Cand>) {
    if ctx.cities.len() >= usize::from(ctx.city_cap) {
        return;
    }
    for &army in &ctx.armies {
        let tile = state.armies[usize::from(army)].tile;
        if let Some(value) = sites::site_value(state, ctx, tile) {
            if value >= sites::found_floor(ctx) {
                out.push(Cand::new(130 + value, Order::FoundCity { army }));
            }
        }
    }
}

fn upgrade_score(ctx: &Ctx) -> i32 {
    58 + if ctx.realm == REALM_6 { 12 } else { 0 }
}

/// Resources held back for a city the settler is about to found.
pub(crate) fn reserved(state: &MatchState, ctx: &Ctx, goals: &Goals) -> [u32; 5] {
    let Some(army) = goals.settler else {
        return [0; 5];
    };
    let tile = state.armies[usize::from(army)].tile;
    if goals.site_field.from(state, tile) > 3 {
        return [0; 5];
    }
    let cost = if state.realms[usize::from(ctx.seat)].techs[CROWN_TRACK] >= 1 {
        CHARTER_FOUND_COST
    } else {
        FOUND_COST
    };
    cost.map(u32::from)
}

/// Grain and gold held back for the next age once the realm has, or nearly has, the techs for it.
pub(crate) fn age_reserve(state: &MatchState, ctx: &Ctx) -> [u32; 5] {
    let Some((needed, cost)) = engine::research::next_age(state, ctx.seat) else {
        return [0; 5];
    };
    let techs: u8 = state.realms[usize::from(ctx.seat)].techs.iter().sum();
    if techs + 1 < needed {
        return [0; 5];
    }
    [u32::from(cost[GRAIN]) + ctx.upkeep[GRAIN], 0, 0, u32::from(cost[GOLD]), 0]
}

pub(crate) fn eats_reserve(ctx: &Ctx, reserve: &[u32; 5], cost: Cost) -> bool {
    (0..5).any(|r| reserve[r] > 0 && cost[r] > 0 && ctx.stock[r] < reserve[r] + u32::from(cost[r]))
}

fn builds(state: &MatchState, ctx: &Ctx, goals: &Goals, out: &mut Vec<Cand>) {
    let reserve = reserved(state, ctx, goals);
    let first = out.len();
    for &city in &ctx.cities {
        walls(state, ctx, city, out);
    }
    for tile in 0..state.tile_count() as u16 {
        let entry = &state.tiles[usize::from(tile)];
        if entry.owner != ctx.seat || entry.improvement != 0 {
            continue;
        }
        if let Some(cand) = resource_build(state, ctx, tile, entry.terrain) {
            out.push(cand);
        }
        if entry.city != NONE {
            continue;
        }
        districts(state, ctx, tile, entry, out);
        fort(state, ctx, tile, entry, out);
    }
    if ctx.round > 1 {
        for cand in &mut out[first..] {
            if let Order::Build { what, .. } = cand.order {
                if build_cost(state, ctx.seat, what).is_some_and(|c| eats_reserve(ctx, &reserve, c)) {
                    cand.score = (cand.score - 30).max(1);
                }
            }
        }
    }
}

fn resource_build(state: &MatchState, ctx: &Ctx, tile: u16, terrain: u8) -> Option<Cand> {
    let what = match terrain {
        PLAINS => FARM,
        FOREST => LUMBER,
        HILLS => MINE,
        _ => return None,
    };
    let score = improvement_score(state, ctx, what)?;
    Some(Cand::new(score + jitter_tile(tile), Order::Build { tile, what }))
}

/// Worth of an improvement: its yield at current resource values, less its cost.
fn improvement_score(state: &MatchState, ctx: &Ctx, what: u8) -> Option<i32> {
    let values = value::resource_values(state, ctx);
    let cost = build_cost(state, ctx.seat, what)?;
    let price: i32 = cost.iter().map(|&c| i32::from(c)).sum();
    let gain = value::yield_score(&values, value::improvement_yield(state, ctx, what));
    Some(gain + 12 - price)
}

fn jitter_tile(tile: u16) -> i32 {
    i32::from((tile.wrapping_mul(37) >> 3) % 3)
}

fn adjacent_city(state: &MatchState, ctx: &Ctx, tile: u16, entry: &Tile) -> bool {
    entry.claim != NONE
        && state
            .cities
            .get(usize::from(entry.claim))
            .is_some_and(|c| c.owner == ctx.seat && ctx.dist(c.tile, tile) == 1)
}

fn districts(state: &MatchState, ctx: &Ctx, tile: u16, entry: &Tile, out: &mut Vec<Cand>) {
    if !adjacent_city(state, ctx, tile, entry) {
        return;
    }
    let site = match entry.terrain {
        WASTES => 4,
        PLAINS => -2,
        _ => 0,
    };
    let chancellor = i32::from(ctx.temper == CHANCELLOR) * 6;
    let reaver = i32::from(ctx.temper == REAVER) * 14 + i32::from(ctx.realm == REALM_3) * 6;
    let extras = [(MARKET, 8 + chancellor), (ACADEMY, 6 + chancellor), (BARRACKS, 4 + reaver)];
    for (what, extra) in extras {
        if let Some(score) = improvement_score(state, ctx, what) {
            out.push(Cand::new(score + extra + site, Order::Build { tile, what }));
        }
    }
    if state.realms[usize::from(ctx.seat)].age >= 2 {
        out.push(Cand::new(56 + site, Order::Build { tile, what: WONDER }));
    }
}

fn fort(state: &MatchState, ctx: &Ctx, tile: u16, entry: &Tile, out: &mut Vec<Cand>) {
    let threatened = ctx.threat_to(tile) > 0 && adjacent_city(state, ctx, tile, entry);
    let holds = ctx.realm == REALM_1 && entry.terrain == HILLS && ctx.round >= 4;
    let score = if threatened { 22 } else if holds { 16 } else { return };
    out.push(Cand::new(score, Order::Build { tile, what: FORT }));
}

fn walls(state: &MatchState, ctx: &Ctx, city: u8, out: &mut Vec<Cand>) {
    let c = &state.cities[usize::from(city)];
    if c.walls != 0 {
        return;
    }
    let threat = if ctx.threat_to(c.tile) > 0 { 40 } else { 0 };
    let score = 16
        + threat
        + if ctx.realm == REALM_1 { 14 } else { 0 }
        + if ctx.temper == WARDEN { 8 } else { 0 }
        + if c.capital != 0 { 4 } else { 0 };
    out.push(Cand::new(score, Order::Build { tile: c.tile, what: WALLS }));
}

fn field_units(state: &MatchState, ctx: &Ctx) -> u16 {
    ctx.armies
        .iter()
        .map(|&a| state.armies[usize::from(a)])
        .filter(|a| !ctx.is_city_tile(state, a.tile))
        .map(|a| units_of(a.units))
        .sum()
}

fn recruit(state: &MatchState, ctx: &Ctx, goals: &Goals, city: u8, now: i64, out: &mut Vec<Cand>) {
    let tile = state.cities[usize::from(city)].tile;
    let here = garrison_units(state, ctx.seat, tile);
    let deficit = goals.wanted_at(state, tile).saturating_sub(here);
    let field_need = profile::field_target(state, ctx, goals.need).saturating_sub(field_units(state, ctx));
    let (score, want, garrison) = if deficit > 0 {
        let threat = if ctx.threat_to(tile) > 0 { 25 } else { 0 };
        (52 + 6 * i32::from(deficit.min(6)) + threat, deficit, true)
    } else if field_need > 0 && goals.muster == Some(city) {
        let need = i32::from(field_need.min(8));
        let score = if ctx.temper == REAVER { 36 + 4 * need } else { 30 + 3 * need };
        (score, field_need, false)
    } else {
        return;
    };
    let threatened = ctx.threat_to(tile) > 0;
    let reserve = reserved(state, ctx, goals);
    let raiders = ctx.temper == REAVER && !garrison && ctx.round >= 2 && ctx.total_units(state) < 8;
    let ages = if raiders { [0; 5] } else { age_reserve(state, ctx) };
    let limit = recruit_limit(state, city);
    let least = if threatened { 1 } else { 2 };
    for unit in profile::unit_order(state, ctx, garrison) {
        let top = want.max(3).min(u16::from(limit)) as u8;
        for count in (least..=top).rev() {
            let order = Order::Recruit { city, unit: unit as u8, count };
            let cost = unit_cost(ctx, unit).map(|c| c * u16::from(count));
            let urgent = threatened || (!garrison && ctx.temper == REAVER && ctx.round >= 3);
            if (!urgent && eats_reserve(ctx, &reserve, cost)) || (!threatened && eats_reserve(ctx, &ages, cost)) {
                continue;
            }
            if feedable(ctx, state, unit, count, threatened) && check(state, ctx.seat, &order, now).is_ok() {
                out.push(Cand::checked(score, order));
                return;
            }
        }
    }
}

pub(crate) fn unit_cost(ctx: &Ctx, unit: usize) -> Cost {
    let realm = &REALMS[usize::from(ctx.realm.min(7))];
    if realm.unique_unit == unit {
        realm.unique_cost
    } else {
        UNIT_COST[unit]
    }
}

/// Whether the realm can still feed its armies after recruiting: no deficit, unless a city is threatened.
pub(crate) fn feedable(ctx: &Ctx, state: &MatchState, unit: usize, count: u8, threatened: bool) -> bool {
    let gold_eater = ctx.realm == REALM_0 && unit == FOOT;
    let resource = if gold_eater { GOLD } else { GRAIN };
    let units: u32 = ctx
        .armies
        .iter()
        .map(|&a| state.armies[usize::from(a)].units)
        .map(|u| {
            if gold_eater {
                u32::from(u[FOOT])
            } else if ctx.realm == REALM_0 {
                u32::from(u[BOW]) + u32::from(u[HORSE])
            } else {
                u32::from(units_of(u))
            }
        })
        .sum();
    let after = (units + u32::from(count)).div_ceil(UPKEEP_DIVISOR) as i32;
    let net = ctx.income[resource] - after;
    let cost = i32::from(unit_cost(ctx, unit)[resource]) * i32::from(count);
    let stock = ctx.stock[resource] as i32 - cost;
    net >= 0 || (threatened && stock >= 3 * -net)
}
