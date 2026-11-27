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
    let keep = targets(ctx);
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
