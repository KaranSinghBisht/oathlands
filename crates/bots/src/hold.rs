//! What the advisers keep back (`Ctx::adviser` only; house bots are untouched): in the first rounds, and while a
//! settler waits on its site, nothing that eats the founding cost; in the last round, no Order on anything that gives no Renown before the end
//! (a build pays nothing back by then, and its cost can be what an upgrade or a wonder needs).
use alloc::vec::Vec;

use engine::data::*;
use engine::orders::build_cost;
use engine::*;

use crate::ctx::Ctx;
use crate::economy::{eats_reserve, unit_cost};
use crate::goals::Goals;
use crate::Cand;

/// Rounds in which a realm with only its capital holds back the founding cost whatever its army is doing. The first
/// site is a race the agent tends to lose: on the relay, house bots move before it every round. A Halloway seat boxed
/// into a corner (devnet match CQesZWAZ, replayed natively) ended with 1 city and 24 Renown; with this hold it founds
/// its second city in round 2 and ends with 3 cities and 56. Over 1,600 matches: one city at the end 3.1% → 2.6%.
const FIRST_CITY_ROUNDS: u8 = 2;

// Later on, the hold starts only once the settler stands on its site. In `sim --adviser` (800 seeds) holding from 3 or
// 6 tiles out cost about 0.8 Renown; holding on arrival brought the second city by round 5 from 88% to 94% of matches
// at no cost (house bots penalise such builds from 3 tiles).

/// Drops the advisers' candidates that spend what the next city needs, or that buy nothing in the last round.
pub(crate) fn filter(state: &MatchState, ctx: &Ctx, goals: &Goals, out: &mut Vec<Cand>) {
    if !ctx.adviser {
        return;
    }
    let last = ctx.round >= ctx.last_round;
    let hold = founding(state, ctx, goals);
    out.retain(|c| keeps(state, ctx, &hold, last, c.order) && !early_settler(state, ctx, goals, c.order));
}

/// The founding cost in the first rounds while the realm has only its capital, and while a settler stands on its site.
fn founding(state: &MatchState, ctx: &Ctx, goals: &Goals) -> [u32; 5] {
    let first = ctx.cities.len() == 1 && ctx.round <= FIRST_CITY_ROUNDS && ctx.cities.len() < usize::from(ctx.city_cap);
    let waiting = goals.settler.is_some_and(|army| goals.site_field.from(state, state.armies[usize::from(army)].tile) == 0);
    if !first && !waiting {
        return [0; 5];
    }
    let charter = state.realms[usize::from(ctx.seat)].techs[CROWN_TRACK] >= 1;
    (if charter { CHARTER_FOUND_COST } else { FOUND_COST }).map(u32::from)
}

/// A settler leaving supply for a site it cannot found on yet: it would lose a unit every round it waits there, so it
/// waits at the edge of supply instead.
fn early_settler(state: &MatchState, ctx: &Ctx, goals: &Goals, order: Order) -> bool {
    let Order::Move { army, to, .. } = order else {
        return false;
    };
    let charter = state.realms[usize::from(ctx.seat)].techs[CROWN_TRACK] >= 1;
    let cost = if charter { CHARTER_FOUND_COST } else { FOUND_COST };
    let short = (0..5).any(|r| ctx.stock[r] < u32::from(cost[r]));
    goals.settler == Some(army)
        && short
        && engine::round::supplied(state, army)
        && !crate::ctx::supplied_at(state, ctx.seat, to)
}

fn keeps(state: &MatchState, ctx: &Ctx, hold: &[u32; 5], last: bool, order: Order) -> bool {
    match order {
        Order::Build { what, .. } => {
            let renown = what == WONDER;
            (renown || !last) && build_cost(state, ctx.seat, what).is_none_or(|cost| !eats_reserve(ctx, hold, cost))
        }
        Order::UpgradeCity { city } => upgrade_cost(state, ctx, city).is_none_or(|cost| !eats_reserve(ctx, hold, cost)),
        Order::Recruit { city, unit, count } => {
            let tile = state.cities[usize::from(city)].tile;
            let cost = unit_cost(ctx, usize::from(unit)).map(|c| c * u16::from(count));
            ctx.threat_to(tile) > 0 || (!last && !eats_reserve(ctx, hold, cost))
        }
        _ => true,
    }
}

/// What growing the city costs, with Halloway's discount (`engine::orders::city`).
fn upgrade_cost(state: &MatchState, ctx: &Ctx, city: u8) -> Option<Cost> {
    let level = state.cities.get(usize::from(city))?.level;
    let cost = *CITY_COST.get(usize::from(level.checked_sub(1)?))?;
    Some(if ctx.realm == REALM_6 { cost.map(|v| v.saturating_mul(REALM_6_UPGRADE_PERCENT) / 100) } else { cost })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{ADVISER, WARDEN};
    use crate::testkit::generated;

    /// Builds (other than a wonder) and upgrades among the seat's candidates.
    fn spending(state: &MatchState) -> usize {
        crate::ranked_candidates(state, 0, state.header.round_started_at)
            .iter()
            .filter(|c| matches!(c.order, Order::UpgradeCity { .. }) || matches!(c.order, Order::Build { what, .. } if what != WONDER))
            .count()
    }

    #[test]
    fn in_the_last_round_the_advisers_build_nothing_that_gives_no_renown() {
        let mut state = generated(5);
        state.header.round = state.header.rounds_total;
        state.realms[0].stock = [60, 60, 30, 30, 0];
        state.seats[0].temperament = WARDEN;
        assert!(spending(&state) > 0, "a house bot still builds in the last round");
        state.seats[0].temperament = ADVISER;
        let left: Vec<Order> = crate::ranked_candidates(&state, 0, state.header.round_started_at)
            .iter()
            .map(|c| c.order)
            .filter(|o| matches!(o, Order::Build { what, .. } if *what != WONDER))
            .collect();
        assert!(left.is_empty(), "the advisers build without Renown in the last round: {left:?}");
    }

    #[test]
    fn a_settler_waiting_on_its_site_keeps_the_founding_cost() {
        for seed in 0..60 {
            let mut state = generated(seed);
            state.header.round = 3;
            state.seats[0].temperament = ADVISER;
            let ctx = Ctx::new(&state, 0);
            let (Some((site, _)), Some(&army)) = (crate::sites::best_site(&state, &ctx), ctx.armies.first()) else {
                continue;
            };
            state.armies[usize::from(army)].tile = site;
            let cost = CHARTER_FOUND_COST.map(u32::from);
            state.realms[0].techs[CROWN_TRACK] = 1;
            state.realms[0].stock = [cost[0] + 3, cost[1] + 3, 10, 10, 0];
            state.realms[0].stock[GRAIN] = cost[GRAIN] - 1;
            if spending(&state) != 0 {
                let ctx = Ctx::new(&state, 0);
                let goals = Goals::new(&state, &ctx);
                panic!("seed {seed}: settler {army} on {site} ({:?}), the advisers still spend: {:?}", goals.settler,
                    crate::ranked_candidates(&state, 0, state.header.round_started_at).iter().map(|c| c.order).collect::<Vec<_>>());
            }
            state.seats[0].temperament = WARDEN;
            assert!(spending(&state) > 0, "seed {seed}: a house bot spends the timber anyway (the contrast)");
            return;
        }
        panic!("no map in 60 seeds gave seat 0 a site to wait on");
    }

    #[test]
    fn in_the_first_rounds_a_one_city_realm_keeps_the_founding_cost() {
        let mut state = generated(9);
        state.realms[0].stock = [12, 12, 2, 6, 0];
        let timber_builds = |state: &MatchState| {
            crate::ranked_candidates(state, 0, state.header.round_started_at)
                .iter()
                .filter(|c| matches!(c.order, Order::Build { what, .. } if build_cost(state, 0, what).is_some_and(|k| k[TIMBER] > 0)))
                .count()
        };
        state.seats[0].temperament = WARDEN;
        assert!(timber_builds(&state) > 0, "a house bot builds in round 1 (the contrast)");
        state.seats[0].temperament = ADVISER;
        assert_eq!(timber_builds(&state), 0, "the advisers spend the first city's timber in round 1");
        state.header.round = FIRST_CITY_ROUNDS + 1;
        assert!(timber_builds(&state) > 0, "after the first rounds the advisers build again");
    }

    /// Seat 0 holding only its capital tile, its starting army one step short of its best site, the step leaving
    /// supply, with too little to found.
    fn short_of_site(seed: u32) -> Option<(alloc::boxed::Box<MatchState>, u8, u16)> {
        let mut state = generated(seed);
        state.header.round = 3;
        state.seats[0].temperament = ADVISER;
        state.realms[0].stock = [4, 4, 2, 6, 0];
        for t in 0..state.tile_count() {
            if state.tiles[t].owner == 0 && state.tiles[t].city == NONE {
                state.tiles[t].owner = NONE;
            }
        }
        let ctx = Ctx::new(&state, 0);
        let army = *ctx.armies.first()?;
        let (site, _) = crate::sites::best_site(&state, &ctx)?;
        if crate::ctx::supplied_at(&state, 0, site) {
            return None;
        }
        let edge = crate::fields::neighbours(&state, site).find(|&t| {
            state.tiles[usize::from(t)].terrain <= WASTES && state.tiles[usize::from(t)].city == NONE && crate::ctx::supplied_at(&state, 0, t)
        })?;
        state.armies[usize::from(army)].tile = edge;
        let ctx = Ctx::new(&state, 0);
        let goals = Goals::new(&state, &ctx);
        (goals.settler == Some(army) && goals.site.map(|(t, _)| t) == Some(site)).then_some((state, army, site))
    }

    #[test]
    fn a_settler_waits_in_supply_until_it_can_found() {
        let (mut state, army, site) = (0..80).find_map(short_of_site).expect("a map with a site just out of supply");
        let into_site = |state: &MatchState| {
            crate::ranked_candidates(state, 0, state.header.round_started_at)
                .iter()
                .any(|c| c.order == Order::Move { army, to: site, half: false })
        };
        assert!(!into_site(&state), "the advisers walk the settler out of supply to wait");
        state.seats[0].temperament = WARDEN;
        assert!(into_site(&state), "the contrast: a house bot steps onto the site");
    }
}
