//! Where to found the next city.
use engine::data::*;
use engine::sight::{last_seen_city, last_seen_feature, terrain_known};
use engine::*;

use crate::ctx::Ctx;
use crate::fields::neighbours;

/// Least site value a house bot founds on, and least `best_site` score it marches a settler to.
const FOUND_VALUE: i32 = 12;
const SITE_SCORE: i32 = 18;

/// The advisers settle poorer land rather than none: a second or third city on it still beat waiting for a better
/// site in the native comparison (`sim --adviser`: more cities, more Renown, a better rank).
const ADVISER_FOUND_VALUE: i32 = 8;
const ADVISER_SITE_SCORE: i32 = 12;

/// Least site value the seat founds a city on where an army stands.
pub fn found_floor(ctx: &Ctx) -> i32 {
    if ctx.adviser {
        ADVISER_FOUND_VALUE
    } else {
        FOUND_VALUE
    }
}

/// Tiles a field army may be from a site before the advisers count the detour, and its cost per further tile.
const DETOUR_FREE: u8 = 2;
const DETOUR_COST: i32 = 6;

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

/// A city lies within the founding distance. House bots count the cities they know of. The advisers count every city
/// in their copy (`knowledge::fogged` keeps cities): a site the engine would refuse is never named or marched to. The
/// view shows that refusal anyway once an army stands there (`canFoundCity`), and counting only known cities sent the
/// settler back and forth (returns away from cities 5.4% → 9.6% of moves in `sim --adviser`). No hidden city is named.
fn too_close(state: &MatchState, ctx: &Ctx, tile: u16) -> bool {
    (0..MAX_CITIES as u8).any(|c| {
        let city = &state.cities[usize::from(c)];
        let known = ctx.adviser || city.owner == ctx.seat || last_seen_city(state, ctx.seat, c).is_some();
        city.owner != NONE && known && ctx.dist(city.tile, tile) < CITY_DISTANCE
    })
}

/// The best site near the realm's cities, with its value after distance penalties.
pub fn best_site(state: &MatchState, ctx: &Ctx) -> Option<(u16, i32)> {
    if ctx.cities.len() >= usize::from(ctx.city_cap) || ctx.cities.is_empty() {
        return None;
    }
    let reach = walkable_reach(state, ctx);
    let mut best: Option<(u16, i32)> = None;
    for tile in 0..state.tile_count() as u16 {
        if reach.as_ref().is_some_and(|field| field.at(tile) == crate::fields::FAR) {
            continue;
        }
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
        let score = value * 2 - i32::from(near.saturating_sub(3)) * 5 - danger(ctx, tile) - detour(state, ctx, tile);
        if best.is_none_or(|(_, s)| score > s) {
            best = Some((tile, score));
        }
    }
    let floor = if ctx.adviser { ADVISER_SITE_SCORE } else { SITE_SCORE };
    best.filter(|&(_, score)| score >= floor)
}

/// Advisers only: how far the seat's cities and armies can walk. A site they cannot reach (behind closed borders,
/// water or mountains) is no site: naming it left a shut-in realm waiting for a settler that never came.
fn walkable_reach(state: &MatchState, ctx: &Ctx) -> Option<crate::fields::Field> {
    if !ctx.adviser {
        return None;
    }
    let cities = ctx.cities.iter().map(|&c| state.cities[usize::from(c)].tile);
    let armies = ctx.armies.iter().map(|&a| state.armies[usize::from(a)].tile);
    let sources: alloc::vec::Vec<u16> = cities.chain(armies).collect();
    Some(crate::fields::build(state, ctx.seat, &sources))
}

/// Advisers only: how far the site lies from the nearest army already out in the field, so a settler on its way
/// keeps its target instead of turning back when a site it has not reached looks a little better.
fn detour(state: &MatchState, ctx: &Ctx, tile: u16) -> i32 {
    if !ctx.adviser {
        return 0;
    }
    ctx.armies
        .iter()
        .map(|&a| state.armies[usize::from(a)].tile)
        .filter(|&t| !ctx.is_city_tile(state, t))
        .map(|t| i32::from(ctx.dist(t, tile).saturating_sub(DETOUR_FREE)) * DETOUR_COST)
        .min()
        .unwrap_or(0)
}

fn danger(ctx: &Ctx, tile: u16) -> i32 {
    (ctx.threat_to(tile) / 2) as i32
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use super::*;
    use crate::profile::{ADVISER, WARDEN};
    use crate::testkit::generated;

    /// Sites a house bot would march to, with their score.
    fn scored(state: &MatchState, ctx: &Ctx) -> Vec<(u16, i32)> {
        (0..state.tile_count() as u16)
            .filter_map(|tile| {
                let near = ctx.cities.iter().map(|&c| ctx.dist(state.cities[usize::from(c)].tile, tile)).min()?;
                let value = site_value(state, ctx, tile).filter(|_| near <= 6)?;
                let score = value * 2 - i32::from(near.saturating_sub(3)) * 5 - danger(ctx, tile);
                (score >= SITE_SCORE).then_some((tile, score))
            })
            .collect()
    }

    /// How much better the far site may score: less than the advisers' detour for the four tiles past the free two.
    const GAP: i32 = 12;

    /// An army standing next to a good site, with a slightly better one five or more tiles away.
    fn setup(state: &mut MatchState) -> Option<(u16, u16)> {
        state.seats[0].temperament = WARDEN;
        let house = Ctx::new(state, 0);
        let (far, best) = best_site(state, &house)?;
        let (near, stand) = scored(state, &house)
            .into_iter()
            .filter(|&(b, score)| house.dist(far, b) >= 5 && best - score < GAP)
            .find_map(|(b, _)| {
                neighbours(state, b)
                    .find(|&n| state.tiles[usize::from(n)].terrain <= WASTES && state.tiles[usize::from(n)].city == NONE)
                    .map(|n| (b, n))
            })?;
        let army = *house.armies.first()?;
        state.armies[usize::from(army)].tile = stand;
        Some((far, near))
    }

    #[test]
    fn an_advisers_settler_keeps_the_site_beside_it_where_a_house_bot_turns_back() {
        for seed in 0..200 {
            let mut state = generated(seed);
            let Some((far, near)) = setup(&mut state) else {
                continue;
            };
            let house = best_site(&state, &Ctx::new(&state, 0)).map(|(t, _)| t);
            state.seats[0].temperament = ADVISER;
            let adviser = best_site(&state, &Ctx::new(&state, 0)).map(|(t, _)| t);
            assert_eq!(house, Some(far), "seed {seed}: the house bot keeps the better, farther site");
            assert!(adviser.is_some() && adviser != Some(far), "seed {seed}: the advisers turned back to {far} from beside {near}");
            return;
        }
        panic!("no map in 200 seeds offered two sites to compare");
    }

    /// A tile near seat 0's capital worth 8 to 11: below a house bot's floor, at or above the advisers'.
    fn modest_site(state: &MatchState, ctx: &Ctx) -> Option<u16> {
        let capital = state.cities.iter().find(|c| c.owner == 0)?.tile;
        (0..state.tile_count() as u16).find(|&t| {
            let value = site_value(state, ctx, t).unwrap_or(-1);
            ctx.dist(capital, t) <= 4 && (8..12).contains(&value)
        })
    }

    #[test]
    fn an_army_on_a_modest_site_founds_for_the_advisers_and_not_for_a_house_bot() {
        let founds = |state: &MatchState| {
            crate::ranked_candidates(state, 0, 1_000).iter().any(|c| matches!(c.order, Order::FoundCity { .. }))
        };
        for seed in 0..100 {
            let mut state = generated(seed);
            state.seats[0].temperament = WARDEN;
            let ctx = Ctx::new(&state, 0);
            let (Some(tile), Some(&army)) = (modest_site(&state, &ctx), ctx.armies.first()) else {
                continue;
            };
            state.armies[usize::from(army)].tile = tile;
            state.realms[0].stock = [40, 40, 10, 10, 0];
            assert!(!founds(&state), "seed {seed}: a house bot founds on a site worth 8 to 11");
            state.seats[0].temperament = ADVISER;
            assert!(founds(&state), "seed {seed}: the advisers pass over a site worth 8 to 11");
            return;
        }
        panic!("no map in 100 seeds had a modest site near seat 0's capital");
    }
}
