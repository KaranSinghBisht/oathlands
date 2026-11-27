use crate::data::*;
use crate::map::{hex, is_land};
use crate::orders::{realm_id, unit_count};
use crate::ruins::{self, RuinReward};
use crate::sight::has_wonder;
use crate::*;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Preview {
    pub attacker_wins: bool,
    /// Power in whole units, rounded down for display.
    pub attacker_power: u32,
    pub defender_power: u32,
    pub attacker_power_milli: u32,
    pub defender_power_milli: u32,
    pub attacker_losses: u8,
    pub defender_losses: u8,
    pub attacker_remaining: [u8; 3],
    pub defender_remaining: [u8; 3],
    pub retreat: Option<u16>,
    pub attacker_ruin: Option<RuinReward>,
    pub defender_ruin: Option<RuinReward>,
}

pub fn battle_preview(state: &MatchState, army: u8, to: u16) -> Option<Preview> {
    crate::orders::battle_preview_half(state, army, to, false)
}

pub fn battle_preview_half(state: &MatchState, army: u8, to: u16, half: bool) -> Option<Preview> {
    crate::orders::battle_preview_half(state, army, to, half)
}

#[derive(Clone, Copy)]
pub(crate) struct Field {
    pub from: u16,
    pub to: u16,
    pub defender: u8,
    pub army: Option<usize>,
    pub city: Option<usize>,
}

fn scale(power: u32, factor: u32) -> u32 {
    (u64::from(power) * u64::from(factor) / u64::from(SCALE)) as u32
}

fn bonus_stance(state: &MatchState, seat: u8, enemy: u8, mut power: u32) -> u32 {
    let realm = &state.realms[usize::from(seat)];
    if realm.shaken_until > state.header.round {
        power = scale(power, SHAKEN_POWER);
    }
    if realm.wronged_until[usize::from(enemy)] > state.header.round {
        power = scale(power, WRONGED_POWER);
    }
    power
}

fn strength(state: &MatchState, seat: u8, unit: usize) -> u32 {
    let node_mask = state.realms[usize::from(seat)].node_mask;
    let mut value = UNIT_STRENGTH[unit];
    let node = [2, 1, 0][unit];
    if tiers::RARE_NODES && node_mask & (1 << node) != 0 {
        value += 1;
    }
    if let Some(realm) = REALMS.get(usize::from(realm_id(state, seat))) {
        if realm.unique_unit == unit {
            value += realm.strength_bonus;
        }
    }
    value
}

fn softened(factor: u32, siege: bool) -> u32 {
    if siege {
        SCALE + (factor - SCALE) / 2
    } else {
        factor
    }
}

struct Side {
    seat: u8,
    enemy: u8,
    units: [u8; 3],
    enemies: [u8; 3],
    defending: bool,
}

fn unit_power(state: &MatchState, field: Field, side: &Side) -> u32 {
    let id = realm_id(state, side.seat);
    let rules = &state.realms[usize::from(side.seat)];
    let target = &state.tiles[usize::from(field.to)];
    let fort = target.improvement == FORT;
    let enemy_count = u32::from(unit_count(side.enemies)).max(1);
    let age = AGE_POWER[usize::from(rules.age.clamp(1, 4) - 1)];
    let mut total = 0u64;
    for (unit, count) in side.units.into_iter().enumerate() {
        let prey = u32::from(side.enemies[COUNTERS[unit]]);
        let numerator = enemy_count * SCALE + COUNTER_MAX_BONUS * prey;
        let special = match (side.defending, unit, id) {
            (true, FOOT, REALM_1) => REALM_1_FOOT_DEFENCE,
            (true, FOOT, _) => FOOT_DEFENCE,
            (true, BOW, _) if fort || target.city != NONE => BOW_DEFENCE,
            (false, HORSE, REALM_7) if !fort && target.city == NONE && field.army.is_some() => {
                REALM_7_RIDER_POWER
            }
            _ => SCALE,
        };
        total += u64::from(count)
            * u64::from(strength(state, side.seat, unit))
            * u64::from(numerator)
            * u64::from(age)
            * u64::from(special);
    }
    (total / (u64::from(enemy_count) * u64::from(SCALE) * u64::from(SCALE))) as u32
}

fn militia_power(state: &MatchState, defender: u8, city: &City) -> u32 {
    let mut power = MILITIA[usize::from(city.level.clamp(1, 3) - 1)] * SCALE;
    if state.realms[usize::from(defender)].techs[CROWN_TRACK] >= 2 {
        power = scale(power, MASONRY_POWER);
    }
    if has_wonder(state, defender, BASTION) {
        power *= 2;
    }
    power
}

fn defender_power(state: &MatchState, field: Field, side: &Side) -> u32 {
    let attacker = &state.realms[usize::from(side.enemy)];
    let target = &state.tiles[usize::from(field.to)];
    let siege = attacker.techs[WAR] >= 3;
    let id = realm_id(state, side.seat);
    let terrain = if realm_id(state, side.enemy) == REALM_5
        && side.enemies[FOOT] != 0
        && state.tiles[usize::from(field.from)].terrain == WATER
    {
        SCALE
    } else {
        TERRAIN_POWER
            .get(usize::from(target.terrain))
            .copied()
            .unwrap_or(SCALE)
    };
    let realm_defence = if id == REALM_1 {
        REALM_1_FORT_WALLS
    } else {
        FORT_POWER
    };
    let fort = if target.improvement == FORT {
        realm_defence
    } else {
        SCALE
    };
    let mut power = scale(
        unit_power(state, field, side),
        softened(terrain.max(fort), siege),
    );
    if let Some(slot) = field.city {
        let city = &state.cities[slot];
        power += militia_power(state, side.seat, city);
        if tiers::DISTRICTS && city.walls != 0 {
            let walls = if id == REALM_1 {
                REALM_1_FORT_WALLS
            } else {
                WALLS_POWER
            };
            power = scale(power, softened(walls, siege));
        }
    }
    power
}

fn power(state: &MatchState, field: Field, side: &Side) -> u32 {
    let mut power = if side.defending {
        defender_power(state, field, side)
    } else {
        let units = unit_power(state, field, side);
        if state.realms[usize::from(side.seat)].techs[WAR] >= 4 {
            scale(units, GRAND_HOST_POWER)
        } else {
            units
        }
    };
    let tile = if side.defending { field.to } else { field.from };
    if realm_id(state, side.seat) == REALM_2 && state.tiles[usize::from(tile)].terrain == FOREST {
        power = scale(power, REALM_2_FOREST_POWER);
    }
    bonus_stance(state, side.seat, side.enemy, power)
}

pub(crate) fn remove_units(mut units: [u8; 3], loss: u16) -> [u8; 3] {
    let total = unit_count(units);
    let loss = loss.min(total);
    if loss == 0 {
        return units;
    }
    let drop = units.map(|count| (u32::from(count) * u32::from(loss) / u32::from(total)) as u8);
    for (count, drop) in units.iter_mut().zip(drop) {
        *count -= drop;
    }
    for _ in u16::from(drop[0]) + u16::from(drop[1]) + u16::from(drop[2])..loss {
        let mut largest = 0;
        for i in 1..units.len() {
            if units[i] > units[largest] {
                largest = i;
            }
        }
        units[largest] = units[largest].saturating_sub(1);
    }
    units
}

fn retreat(state: &MatchState, field: Field) -> Option<u16> {
    let cols = state.header.cols;
    let distance = hex::distance(cols, field.from, field.to);
    hex::around(state, field.to)
        .filter(|&pos| {
            let tile = &state.tiles[usize::from(pos)];
            is_land(tile.terrain)
                && (tile.owner == NONE || tile.owner == field.defender)
                && hex::distance(cols, field.from, pos) > distance
                && crate::orders::army_on(state, pos).is_none()
        })
        .min()
}

pub(crate) fn resolve(state: &MatchState, attacker: u8, units: [u8; 3], field: Field) -> Preview {
    let defence = field.army.map_or([0; 3], |slot| state.armies[slot].units);
    let attacking = Side {
        seat: attacker,
        enemy: field.defender,
        units,
        enemies: defence,
        defending: false,
    };
    let defending = Side {
        seat: field.defender,
        enemy: attacker,
        units: defence,
        enemies: units,
        defending: true,
    };
    let a = power(state, field, &attacking);
    let d = power(state, field, &defending);
    let a_count = unit_count(units);
    let d_count = unit_count(defence);
    let won = a > d;
    let (a_loss, d_loss) = if won {
        (winner_loss(a_count, d, a), loser_loss(d_count))
    } else {
        (loser_loss(a_count), winner_loss(d_count, a, d))
    };
    let retreat = if won && field.city.is_none() && d_count > d_loss {
        retreat(state, field)
    } else {
        None
    };
    let d_loss = if won && retreat.is_none() {
        d_count
    } else {
        d_loss
    };
    let mut attacker_remaining = remove_units(units, a_loss);
    let mut defender_remaining = remove_units(defence, d_loss);
    let attacker_ruin = won
        .then(|| ruins::arrive(state, attacker, field.to, &mut attacker_remaining))
        .flatten();
    let defender_ruin = retreat
        .and_then(|tile| ruins::arrive(state, field.defender, tile, &mut defender_remaining));
    Preview {
        attacker_wins: won,
        attacker_power: a / SCALE,
        defender_power: d / SCALE,
        attacker_power_milli: a,
        defender_power_milli: d,
        attacker_losses: a_loss as u8,
        defender_losses: d_loss as u8,
        attacker_remaining,
        defender_remaining,
        retreat,
        attacker_ruin,
        defender_ruin,
    }
}

fn loser_loss(count: u16) -> u16 {
    (u32::from(count) * LOSER_LOSS_PERCENT).div_ceil(100) as u16
}

fn winner_loss(count: u16, loser: u32, winner: u32) -> u16 {
    let denominator = 100 * u64::from(winner.max(1));
    let loss = (u64::from(count) * WINNER_LOSS_PERCENT * u64::from(loser)).div_ceil(denominator) as u16;
    // A winner always keeps at least one unit, so a victory never leaves an empty army.
    loss.min(count.saturating_sub(1))
}

#[cfg(test)]
mod tests {
    extern crate std;

    use super::*;

    #[test]
    fn rules_worked_example() {
        let mut aligned = std::vec![0u64; MATCH_STATE_SIZE / 8];
        let state = from_bytes_mut(bytemuck::cast_slice_mut(&mut aligned)).unwrap();
        init(
            state,
            Config {
                mode: CROWN,
                team_size: 0,
                seats_total: 2,
                agents_required: 0,
                bots_fill: true,
                map_size: 0,
                rounds_total: LENGTHS[0],
            },
            [0; 32],
            0,
        )
        .unwrap();
        state.seats[0].realm = REALM_0;
        state.seats[1].realm = REALM_6;
        state.realms[0].age = 1;
        state.realms[1].age = 1;
        state.tiles[1].terrain = HILLS;
        state.armies[1] = Army {
            tile: 1,
            owner: 1,
            units: [0, 5, 0],
            water_since: 0,
            _pad: [0],
        };
        let field = Field {
            from: 0,
            to: 1,
            defender: 1,
            army: Some(1),
            city: None,
        };
        let result = resolve(state, 0, [6, 0, 3], field);
        assert_eq!(
            (result.attacker_power_milli, result.defender_power_milli),
            (36_000, 30_000)
        );
        assert_eq!((result.attacker_losses, result.defender_losses), (3, 3));
        assert!(result.attacker_wins);
        assert!(result.retreat.is_some());
        assert_eq!(result.defender_remaining, [0, 2, 0]);
    }
}
