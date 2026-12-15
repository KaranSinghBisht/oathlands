//! Market trades: turn whatever is plentiful into whatever is short.
use engine::data::*;
use engine::diplomacy::has_market;
use engine::*;

use crate::ctx::Ctx;

/// Stock the realm likes to keep of grain, timber, iron and gold before it sells any.
fn targets(ctx: &Ctx) -> [u32; 4] {
    let grain = 16 + ctx.upkeep[GRAIN] * 2;
    let gold = if ctx.realm == REALM_0 { 10 } else { 14 };
    [grain, 14, 8, gold]
}

pub fn choose(state: &MatchState, ctx: &Ctx) -> Option<Order> {
    let realm = &state.realms[usize::from(ctx.seat)];
    if realm.techs[COIN] == 0 || !has_market(state, ctx.seat) {
        return None;
    }
    let mut keep = targets(ctx);
    if ctx.adviser && crate::council::age_ready(state, ctx) {
        let age = crate::economy::age_reserve(state, ctx);
        keep[GRAIN] = keep[GRAIN].max(age[GRAIN]);
        keep[GOLD] = keep[GOLD].max(age[GOLD]);
    }
    let left = u32::from(TRADE_RECEIVE_LIMIT.saturating_sub(realm.traded_in));
    let short = (0..4)
        .filter(|&r| ctx.stock[r] < keep[r])
        .max_by_key(|&r| (keep[r] - ctx.stock[r]) * 100 / keep[r])?;
    let glut = (0..4)
        .filter(|&r| r != short && ctx.stock[r] >= keep[r] + 4)
        .max_by_key(|&r| (ctx.stock[r] - keep[r]) * 100 / keep[r])?;
    let spare = (ctx.stock[glut] - keep[glut]) / u32::from(TRADE_RATIO);
    let amount = (keep[short] - ctx.stock[short]).min(left).min(spare);
    (amount > 0).then_some(Order::Trade {
        give: glut as u8,
        get: short as u8,
        amount: amount as u16,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::{ADVISER, WARDEN};
    use crate::testkit::generated;

    /// Seat 0 in the Age of Banners with the techs and grain for the next age, gold to spare above it, no iron, and a
    /// market to trade at.
    fn ready_for_crowns() -> alloc::boxed::Box<MatchState> {
        let mut state = generated(4);
        state.header.round = 8;
        state.realms[0].age = 2;
        state.realms[0].techs = [2, 2, 1, 1];
        state.realms[0].stock = [0, 16, 0, 26, 0];
        let upkeep = engine::round::upkeep_cost(&state, 0)[GRAIN];
        state.realms[0].stock[GRAIN] = 25 + upkeep + 1;
        let tile = (0..state.tile_count()).find(|&t| state.tiles[t].owner == 0 && state.tiles[t].city == NONE).expect("land");
        state.tiles[tile].improvement = MARKET;
        state
    }

    fn gold_after(state: &mut MatchState, temper: u8) -> u32 {
        state.seats[0].temperament = temper;
        let ctx = Ctx::new(state, 0);
        let order = choose(state, &ctx).expect("a trade");
        engine::apply(state, 0, order, state.header.round_started_at).expect("legal trade");
        state.realms[0].stock[GOLD]
    }

    #[test]
    fn a_trade_never_spends_the_gold_a_ready_age_needs() {
        let mut probe = ready_for_crowns();
        probe.seats[0].temperament = ADVISER;
        let (_, cost) = engine::research::next_age(&probe, 0).expect("a next age");
        assert!(crate::council::age_ready(&probe, &Ctx::new(&probe, 0)), "the setup must be ready for the age");
        let house = gold_after(&mut ready_for_crowns(), WARDEN);
        assert!(house < u32::from(cost[GOLD]), "the contrast: a house bot trades below the age ({house})");
        let advised = gold_after(&mut ready_for_crowns(), ADVISER);
        assert!(advised >= u32::from(cost[GOLD]), "the advisers traded the age's gold away ({advised})");
    }
}
