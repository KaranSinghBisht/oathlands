use super::*;
use crate::sight::refresh;
use crate::{event, ruins};

pub(crate) fn execute(state: &mut MatchState, seat: u8, plan: Movement) -> Event {
    let kind = plan.kind;
    let result = if let Some((field, preview)) = plan.fight {
        battle_move(state, seat, &plan, field, preview)
    } else {
        advance_army(state, seat, &plan, plan.moved);
        let (event, value) = match kind {
            MoveKind::Pillage => (event::PILLAGED, pillage(state, seat, plan.to, plan.moved)),
            MoveKind::Explore => (event::EXPLORED, 0),
            _ => (event::MOVED, 0),
        };
        let other = if kind == MoveKind::Pillage {
            state.tiles[usize::from(plan.to)].owner
        } else {
            NONE
        };
        let result = event::append(state, seat, event, other, plan.to, value);
        ruins::take(state, seat, plan.to, plan.destination);
        result
    };
    refresh(state);
    result
}

fn advance_army(state: &mut MatchState, seat: u8, plan: &Movement, units: [u8; 3]) {
    let old_water = state.armies[plan.source].water_since;
    if plan.source != plan.destination {
        state.armies[plan.source].units = plan.remaining;
        if unit_count(plan.remaining) == 0 {
            clear_army(&mut state.armies[plan.source]);
        }
    }
    let destination = &mut state.armies[plan.destination];
    let water = state.tiles[usize::from(plan.to)].terrain == WATER;
    let water_since = if water {
        if old_water == 0 {
            state.header.round
        } else {
            old_water
        }
    } else {
        0
    };
    if plan.merge {
        destination.units = core::array::from_fn(|i| destination.units[i].saturating_add(units[i]));
        if water && destination.water_since != 0 {
            destination.water_since = destination.water_since.min(water_since);
        }
    } else {
        *destination = Army {
            tile: plan.to,
            owner: seat,
            units,
            water_since,
            _pad: [0],
        };
    }
}

fn battle_move(
    state: &mut MatchState,
    seat: u8,
    plan: &Movement,
    field: Field,
    preview: Preview,
) -> Event {
    let winner = if preview.attacker_wins {
        seat
    } else {
        field.defender
    };
    let wins = &mut state.realms[usize::from(winner)].battles_won;
    *wins = wins.saturating_add(1).min(BATTLE_RENOWN_LIMIT);
    let kind = if preview.attacker_wins {
        event::BATTLE_WON
    } else {
        event::BATTLE_LOST
    };
    let packed = u16::from(preview.attacker_losses) | (u16::from(preview.defender_losses) << 8);
    let result = event::append(state, seat, kind, field.defender, plan.to, packed);
    update_defender(state, field, preview);
    if preview.attacker_wins {
        advance_army(state, seat, plan, preview.attacker_remaining);
        if let Some(slot) = field.city {
            city::capture(state, seat, slot);
        }
        if let Some(reward) = preview.attacker_ruin {
            ruins::consume(state, seat, plan.to, reward);
        }
    } else {
        let source = &mut state.armies[plan.source];
        source.units = core::array::from_fn(|i| {
            plan.remaining[i].saturating_add(preview.attacker_remaining[i])
        });
        if unit_count(source.units) == 0 {
            clear_army(source);
        }
    }
    result
}

fn update_defender(state: &mut MatchState, field: Field, preview: Preview) {
    if let Some(slot) = field.army {
        let defender = &mut state.armies[slot];
        defender.units = preview.defender_remaining;
        if let Some(tile) = preview.retreat {
            defender.tile = tile;
        }
        if unit_count(defender.units) == 0 {
            clear_army(defender);
        }
    }
    if let (Some(tile), Some(reward)) = (preview.retreat, preview.defender_ruin) {
        ruins::consume(state, field.defender, tile, reward);
    }
}

fn pillage(state: &mut MatchState, seat: u8, to: u16, units: [u8; 3]) -> u16 {
    let tile = &state.tiles[usize::from(to)];
    let base = IMPROVEMENTS
        .get(usize::from(tile.improvement))
        .map_or(0, |imp| imp.cost[TIMBER]);
    let mut factor = if rider_only(units) { RIDER_PILLAGE } else { 1 };
    if realm_id(state, seat) == REALM_3 {
        factor *= REALM_3_PILLAGE;
    }
    let loot = base * factor / PILLAGE_DIVISOR;
    let tile = &mut state.tiles[usize::from(to)];
    tile.improvement = 0;
    let bank = &mut state.realms[usize::from(seat)].stock[GOLD];
    *bank = bank.saturating_add(u32::from(loot));
    loot
}
