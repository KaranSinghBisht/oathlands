//! Advisers only: what a move may take out of one of the seat's cities. At war a city is never emptied. A city a
//! hostile army can reach (an enemy within `NOTE_REACH`, or any army that could strike it this round) keeps the
//! defenders the notes name ("keep N defenders there or strike first", `keep`); only a strike may take more, and never
//! the last defender. House bots are untouched. Forbidding every other move from such a city cost 0.04 rank.
use alloc::vec::Vec;

use engine::orders::MoveKind;
use engine::*;

use crate::ctx::{garrison_units, units_of, Ctx};
use crate::goals::Goals;
use crate::Cand;

/// Tiles from a city within which an enemy army makes the notes say "garrison it or strike first" (`counsel::threat`).
pub(crate) const NOTE_REACH: u8 = 4;

/// Whether a hostile army threatens the city on `tile`, as the notes read it.
pub(crate) fn threatened(ctx: &Ctx, tile: u16) -> bool {
    ctx.threat_to(tile) > 0 || ctx.foes.iter().any(|f| ctx.dist(f.tile, tile) <= NOTE_REACH)
}

/// Defenders a threatened city keeps: what its garrison target asks for against the armies in reach, at least one.
pub(crate) fn keep(state: &MatchState, goals: &Goals, tile: u16) -> u16 {
    goals.wanted_at(state, tile).max(1)
}

/// Whether the advisers may give this order as far as the cities it leaves are concerned.
pub(crate) fn allows(state: &MatchState, ctx: &Ctx, goals: &Goals, order: Order) -> bool {
    let Order::Move { army, to, half } = order else {
        return true;
    };
    let a = &state.armies[usize::from(army)];
    if !ctx.adviser || !ctx.is_city_tile(state, a.tile) {
        return true;
    }
    let total = units_of(a.units);
    let after = garrison_units(state, ctx.seat, a.tile) - total + if half { total / 2 } else { 0 };
    if threatened(ctx, a.tile) {
        let strike = matches!(engine::move_kind(state, army, to), Ok(MoveKind::Attack));
        return after >= if strike { 1 } else { keep(state, goals, a.tile) };
    }
    !ctx.at_war_with_anyone(state) || after >= 1
}

/// Whether the order, given at war, would leave one of the seat's cities with no unit (on the real state, so it also
/// holds when the decisions a plan was made with, a truce say, are not taken).
#[cfg(feature = "std")]
pub(crate) fn empties_at_war(state: &MatchState, seat: u8, order: Order) -> bool {
    let Order::Move { army, half, .. } = order else {
        return false;
    };
    let a = &state.armies[usize::from(army)];
    let war = (0..state.seat_count() as u8).any(|o| crate::ctx::stance_of(state, seat, o) == engine::data::AT_WAR);
    let city = state.cities.iter().any(|c| c.owner == seat && c.tile == a.tile);
    let total = units_of(a.units);
    war && city && garrison_units(state, seat, a.tile) - total + if half { total / 2 } else { 0 } == 0
}

/// Drops the advisers' move candidates that would strip a city (`allows`).
pub(crate) fn filter(state: &MatchState, ctx: &Ctx, goals: &Goals, out: &mut Vec<Cand>) {
    if ctx.adviser {
        out.retain(|c| allows(state, ctx, goals, c.order));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{ADVISER, WARDEN};
    use crate::testkit::generated;
    use engine::data::*;

    /// Seat 0 at war with seat 1, its starting army on the capital, and a free neighbouring tile to step to.
    fn at_war(seed: u32) -> Option<(alloc::boxed::Box<MatchState>, u8, u16)> {
        let mut state = generated(seed);
        state.header.round = 4;
        state.stances[0][1].kind = AT_WAR;
        state.stances[1][0].kind = AT_WAR;
        let capital = state.cities.iter().find(|c| c.owner == 0)?.tile;
        let army = (0..MAX_ARMIES as u8).find(|&a| state.armies[usize::from(a)].owner == 0 && state.armies[usize::from(a)].tile == capital)?;
        state.armies[usize::from(army)].units = [4, 0, 0];
        let step = crate::fields::neighbours(&state, capital).find(|&t| engine::move_kind(&state, army, t) == Ok(MoveKind::Move))?;
        Some((state, army, step))
    }

    fn allowed(state: &MatchState, order: Order) -> bool {
        let ctx = Ctx::new(state, 0);
        let goals = Goals::new(state, &ctx);
        allows(state, &ctx, &goals, order)
    }

    #[test]
    fn at_war_the_advisers_never_empty_a_city() {
        let (mut state, army, to) = (0..20).find_map(at_war).expect("a map with a free step");
        state.seats[0].temperament = WARDEN;
        assert!(allowed(&state, Order::Move { army, to, half: false }), "house bots are untouched");
        state.seats[0].temperament = ADVISER;
        assert!(!allowed(&state, Order::Move { army, to, half: false }), "the whole garrison may not leave at war");
        assert!(allowed(&state, Order::Move { army, to, half: true }), "half may go: two stay");
    }

    #[test]
    fn a_threatened_city_keeps_the_defenders_its_note_names() {
        let (mut state, army, to) = (0..20).find_map(at_war).expect("a map with a free step");
        state.seats[0].temperament = ADVISER;
        let capital = state.armies[usize::from(army)].tile;
        let near = (0..state.tile_count() as u16)
            .find(|&t| engine::map::hex::distance(state.header.cols, capital, t) == 2 && state.tiles[usize::from(t)].terrain <= WASTES)
            .expect("land two tiles out");
        let foe = (0..MAX_ARMIES).find(|&a| state.armies[a].owner == 1).expect("seat 1 has an army");
        state.armies[foe].tile = near;
        state.armies[foe].units = [6, 0, 0];
        state.tiles[usize::from(near)].explored_by |= 1;
        let ctx = Ctx::new(&state, 0);
        let goals = Goals::new(&state, &ctx);
        assert!(threatened(&ctx, capital));
        let keep = keep(&state, &goals, capital);
        assert_eq!(allowed(&state, Order::Move { army, to, half: true }), 2 >= keep, "half leaves 2; the note asks for {keep}");
        assert!(!allowed(&state, Order::Move { army, to, half: false }));
        let mut notes = alloc::vec::Vec::new();
        crate::counsel(&state, 0, &mut notes);
        assert!(notes.iter().any(|n| n.contains(&alloc::format!("keep {keep} defenders there"))), "{notes:?}");
    }
}
