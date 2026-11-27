//! Where to found the next city.
use engine::data::*;
use engine::sight::{last_seen_city, last_seen_feature, terrain_known};
use engine::*;

use crate::ctx::Ctx;
use crate::fields::neighbours;

/// Value of the tiles a new city on `tile` would claim. `None` if the seat cannot found there.
pub fn site_value(state: &MatchState, ctx: &Ctx, tile: u16) -> Option<i32> {
    let entry = &state.tiles[usize::from(tile)];
    if !terrain_known(state, ctx.seat, tile) || entry.terrain > WASTES {
        return None;
    }
    if entry.owner != NONE && entry.owner != ctx.seat {
        return None;
    }
    if too_close(state, ctx, tile) {
        return None;
    }
    let mut value = match entry.terrain {
        PLAINS => 3,
        WASTES => -2,
        _ => 1,
    };
    let mut coast = false;
    for n in neighbours(state, tile) {
        value += claim_value(state, ctx, n);
        coast |= state.tiles[usize::from(n)].terrain == WATER && terrain_known(state, ctx.seat, n);
    }
    if coast && ctx.realm == REALM_5 {
        value += 6;
    }
    Some(value)
}

fn claim_value(state: &MatchState, ctx: &Ctx, tile: u16) -> i32 {
    let entry = &state.tiles[usize::from(tile)];
    if !terrain_known(state, ctx.seat, tile) {
        return 2;
    }
    if entry.owner != NONE && entry.owner != ctx.seat {
        return 0;
    }
    let owned_penalty = if entry.owner == ctx.seat { 2 } else { 0 };
    let base = match entry.terrain {
        PLAINS => 4,
        FOREST => 4,
        HILLS => 3,
        WASTES => 1,
        WATER if ctx.realm == REALM_5 => 0,
        WATER => 1,
        _ => 0,
    };
    let feature = match last_seen_feature(state, ctx.seat, tile) {
        Some(f) if (FIRST_NODE..=RUNES).contains(&f) => 5,
        _ => 0,
    };
    base + feature - owned_penalty
}

fn too_close(state: &MatchState, ctx: &Ctx, tile: u16) -> bool {
    (0..MAX_CITIES as u8).any(|c| {
        let city = &state.cities[usize::from(c)];
        let known = city.owner == ctx.seat || last_seen_city(state, ctx.seat, c).is_some();
        city.owner != NONE && known && ctx.dist(city.tile, tile) < CITY_DISTANCE
    })
}

/// The best site near the realm's cities, with its value after distance penalties.
pub fn best_site(state: &MatchState, ctx: &Ctx) -> Option<(u16, i32)> {
    if ctx.cities.len() >= usize::from(ctx.city_cap) || ctx.cities.is_empty() {
        return None;
    }
    let mut best: Option<(u16, i32)> = None;
    for tile in 0..state.tile_count() as u16 {
        let near = ctx
            .cities
            .iter()
            .map(|&c| ctx.dist(state.cities[usize::from(c)].tile, tile))
            .min()
            .unwrap_or(u8::MAX);
        if near > 6 {
            continue;
        }
        let Some(value) = site_value(state, ctx, tile) else {
            continue;
        };
        let score = value * 2 - i32::from(near.saturating_sub(3)) * 5 - danger(ctx, tile);
        if best.is_none_or(|(_, s)| score > s) {
            best = Some((tile, score));
        }
    }
    best.filter(|&(_, score)| score >= 18)
}

fn danger(ctx: &Ctx, tile: u16) -> i32 {
    (ctx.threat_to(tile) / 2) as i32
}
