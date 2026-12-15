//! A realm whose advisers see no way to grow in peace (`Ctx::adviser` only): room for another city, but no site it may
//! found on and no unexplored tile its cities or armies can reach, because peaceful neighbours' borders, water and
//! mountains close it in. Its advisers then raise a field army and gather it toward the neighbour in the way, so the
//! agent has a force ready and the stream sees the realm act. They do not push for war: on the shut-in matches of
//! `sim --adviser` an agent that took every war decision gained no rank and lost 1.1 Renown. If war is chosen for other
//! reasons, its reason says the realm is shut in (`reasons_diplomacy`).
use alloc::vec::Vec;

use engine::orders::city_cap;
use engine::sight::terrain_known;
use engine::*;

use crate::ctx::Ctx;
use crate::fields::{self, FAR};
use crate::sites;

/// Whether an adviser-led realm is shut in (see the module note).
pub(crate) fn detect(state: &MatchState, ctx: &Ctx) -> bool {
    if !ctx.adviser || ctx.cities.is_empty() || ctx.cities.len() >= usize::from(city_cap(state, ctx.seat)) {
        return false;
    }
    if sites::best_site(state, ctx).is_some() {
        return false;
    }
    let unknown: Vec<u16> = (0..state.tile_count() as u16).filter(|&t| !terrain_known(state, ctx.seat, t)).collect();
    let field = fields::build(state, ctx.seat, &unknown);
    let cities = ctx.cities.iter().map(|&c| state.cities[usize::from(c)].tile);
    let armies = ctx.armies.iter().map(|&a| state.armies[usize::from(a)].tile);
    cities.chain(armies).all(|t| field.from(state, t) == FAR)
}

/// Field units a shut-in realm's advisers keep ready.
pub(crate) const FIELD_UNITS: u16 = 6;

/// The neighbour in the way: the realm at peace whose land lies closest to the seat's, and its softest known city.
pub(crate) fn way_out(state: &MatchState, ctx: &Ctx) -> Option<(u8, u16)> {
    if !ctx.boxed {
        return None;
    }
    crate::rivals::others(state, ctx.seat)
        .filter(|&o| crate::ctx::stance_of(state, ctx.seat, o) == engine::data::PEACE)
        .map(|o| (crate::rivals::border_gap(state, ctx, o), o))
        .filter(|&(gap, _)| gap <= 2)
        .min()
        .and_then(|(_, o)| crate::rivals::softest_city(state, ctx, o).map(|(c, _)| (o, state.cities[usize::from(c)].tile)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{ADVISER, WARDEN};
    use crate::testkit::generated;
    use engine::data::*;

    /// Seat 0 sees the whole map and every land tile it does not own belongs to seat 1, at peace, except a pocket of
    /// unowned land around `free`.
    fn shut_in(seed: u32, free: Option<u16>) -> alloc::boxed::Box<MatchState> {
        let mut state = generated(seed);
        state.header.round = 4;
        let cols = state.header.cols;
        for t in 0..state.tile_count() {
            let pocket = free.is_some_and(|f| engine::map::hex::distance(cols, f, t as u16) <= 1);
            let tile = &mut state.tiles[t];
            tile.explored_by |= 1;
            if tile.owner != 0 && tile.terrain <= WASTES && !pocket {
                tile.owner = 1;
            }
        }
        state.stances[0][1].kind = PEACE;
        state.stances[1][0].kind = PEACE;
        state
    }

    #[test]
    fn a_realm_closed_in_by_a_neighbour_is_boxed_and_raises_a_field_army() {
        let mut state = shut_in(3, None);
        state.seats[0].temperament = WARDEN;
        assert!(!Ctx::new(&state, 0).boxed, "house bots never use the shut-in rules");
        state.seats[0].temperament = ADVISER;
        let ctx = Ctx::new(&state, 0);
        assert!(ctx.boxed);
        assert!(crate::profile::field_target(&state, &ctx, 0) >= FIELD_UNITS);
    }

    #[test]
    fn a_site_no_army_can_walk_to_is_no_way_out() {
        for seed in 0..40 {
            let base = generated(seed);
            let capital = base.cities.iter().find(|c| c.owner == 0).map(|c| c.tile).expect("capital");
            let cols = base.header.cols;
            let lone = (0..base.tile_count() as u16).find(|&t| {
                let land = crate::fields::neighbours(&base, t).all(|n| base.tiles[usize::from(n)].terrain <= WASTES);
                let d = engine::map::hex::distance(cols, capital, t);
                base.tiles[usize::from(t)].terrain == PLAINS && base.tiles[usize::from(t)].owner == NONE && land && (4..=6).contains(&d)
            });
            let Some(lone) = lone else { continue };
            let mut state = shut_in(seed, Some(lone));
            state.seats[0].temperament = WARDEN;
            if sites::best_site(&state, &Ctx::new(&state, 0)).is_none() {
                continue;
            }
            state.seats[0].temperament = ADVISER;
            let ctx = Ctx::new(&state, 0);
            assert_eq!(sites::best_site(&state, &ctx), None, "seed {seed}: the advisers name a site no army can reach");
            assert!(ctx.boxed, "seed {seed}");
            return;
        }
        panic!("no map in 40 seeds had a pocket of land a house bot would settle");
    }
}
