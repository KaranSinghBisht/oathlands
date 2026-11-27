use crate::data::*;
use crate::event;
use crate::map::seeded;
use crate::orders::{army_size_cap, realm_id, unit_count};
use crate::*;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct RuinReward {
    /// Resource index 0–4, or 5 for a unit reward.
    pub kind: u8,
    pub amount: u16,
}

pub(crate) fn arrive(
    state: &MatchState,
    seat: u8,
    to: u16,
    units: &mut [u8; 3],
) -> Option<RuinReward> {
    if !tiers::RUINS || state.tiles.get(usize::from(to))?.feature != RUIN {
        return None;
    }
    let rng = seeded(&state.header.seed);
    let kind = rng.sample(u32::from(to), 8) as usize % RUIN_REWARDS.len();
    let factor = if realm_id(state, seat) == REALM_4 {
        REALM_4_RUIN
    } else {
        1
    };
    let mut amount = RUIN_REWARDS[kind] * factor;
    if kind > LORE {
        let cap = u16::from(army_size_cap(state, seat));
        amount = amount.min(cap.saturating_sub(unit_count(*units)));
        units[FOOT] = units[FOOT].saturating_add(amount as u8);
    }
    Some(RuinReward {
        kind: kind as u8,
        amount,
    })
}

pub(crate) fn consume(state: &mut MatchState, seat: u8, tile: u16, reward: RuinReward) {
    crate::sight::remember_ruin(state, tile);
    state.tiles[usize::from(tile)].feature = 0;
    let realm = &mut state.realms[usize::from(seat)];
    if let Some(stock) = realm.stock.get_mut(usize::from(reward.kind)) {
        *stock = stock.saturating_add(u32::from(reward.amount));
    }
    realm.ruins_taken = realm.ruins_taken.saturating_add(1);
    event::append(
        state,
        seat,
        event::RUIN_TAKEN,
        reward.kind,
        tile,
        reward.amount,
    );
}

pub(crate) fn take(state: &mut MatchState, seat: u8, tile: u16, slot: usize) {
    let mut units = state.armies[slot].units;
    if let Some(reward) = arrive(state, seat, tile, &mut units) {
        state.armies[slot].units = units;
        consume(state, seat, tile, reward);
    }
}
