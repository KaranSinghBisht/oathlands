use crate::battle::{self, Field};
use crate::data::*;
use crate::map::{hex, is_land};
use crate::orders::*;

mod execute;
use crate::sight::{has_wonder, terrain_known};
pub(crate) use execute::execute;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum MoveKind {
    Move,
    Explore,
    Merge,
    Attack,
    Pillage,
}

pub(crate) struct Movement {
    source: usize,
    destination: usize,
    to: u16,
    remaining: [u8; 3],
    moved: [u8; 3],
    merge: bool,
    kind: MoveKind,
    fight: Option<(Field, Preview)>,
}

pub fn move_kind(state: &MatchState, army: u8, to: u16) -> Result<MoveKind, RuleError> {
    let owner = lookup_army(state, army)?.owner;
    available_to_move(state, owner)?;
    validate(state, owner, army, to, false).map(|m| m.kind)
}

pub(crate) fn battle_preview_half(
    state: &MatchState,
    army: u8,
    to: u16,
    half: bool,
) -> Option<Preview> {
    let owner = lookup_army(state, army).ok()?.owner;
    available_to_move(state, owner).ok()?;
    validate(state, owner, army, to, half)
        .ok()?
        .fight
        .map(|(_, preview)| preview)
}

fn available_to_move(state: &MatchState, owner: u8) -> Result<(), RuleError> {
    if state.header.phase != PLAYING {
        return Err(RuleError::NotPlaying);
    }
    let seat = active_seat(state, owner)?;
    if state.realms[seat].ended != 0 {
        return Err(RuleError::TurnEnded);
    }
    need_orders(&state.realms[seat])
}

pub(crate) fn validate(
    state: &MatchState,
    seat: u8,
    id: u8,
    to: u16,
    half: bool,
) -> Result<Movement, RuleError> {
    let army = lookup_army(state, id)?;
    if army.owner != seat {
        return Err(RuleError::NotOwned);
    }
    let target = tile_at(state, to)?;
    if army.tile == to {
        return Err(RuleError::NoPath);
    }
    let (moved, remaining) = split(army.units, half)?;
    let (kind, merge, field) = classify(state, seat, army.tile, to, target)?;
    reach(state, seat, army.tile, to, moved)?;
    let fight = field.map(|field| (field, battle::resolve(state, seat, moved, field)));
    let destination = if let Some(slot) = merge {
        merge_slot(state, seat, slot, moved)?
    } else {
        open_slot(state, seat, id, half, fight)?
    };
    Ok(Movement {
        source: usize::from(id),
        destination,
        to,
        remaining,
        moved,
        merge: merge.is_some(),
        kind,
        fight,
    })
}

fn merge_slot(
    state: &MatchState,
    seat: u8,
    slot: usize,
    moved: [u8; 3],
) -> Result<usize, RuleError> {
    let cap = city::army_size_cap(state, seat);
    if unit_count(moved) + unit_count(state.armies[slot].units) > u16::from(cap) {
        return Err(RuleError::ArmySize(cap));
    }
    Ok(slot)
}

fn open_slot(
    state: &MatchState,
    seat: u8,
    id: u8,
    half: bool,
    fight: Option<(Field, Preview)>,
) -> Result<usize, RuleError> {
    if let Some((field, preview)) = fight {
        if !preview.attacker_wins {
            return Ok(usize::from(id));
        }
        let cap = city::city_cap(state, seat);
        if field.city.is_some() && city::city_count(state, seat) >= usize::from(cap) {
            return Err(RuleError::CityCap(cap));
        }
    }
    if half {
        city::army_slot(state, seat)
    } else {
        Ok(usize::from(id))
    }
}

fn split(units: [u8; 3], half: bool) -> Result<([u8; 3], [u8; 3]), RuleError> {
    if !half {
        return Ok((units, [0; 3]));
    }
    let total = unit_count(units);
    if total < 2 {
        return Err(RuleError::CannotSplit);
    }
    let remaining = battle::remove_units(units, total / 2);
    Ok((core::array::from_fn(|i| units[i] - remaining[i]), remaining))
}

pub(crate) fn rider_only(units: [u8; 3]) -> bool {
    units[FOOT] == 0 && units[BOW] == 0 && units[HORSE] != 0
}

fn can_enter(state: &MatchState, seat: u8, from_owner: u8, owner: u8) -> bool {
    if owner == NONE || owner == seat || owner == from_owner {
        return true;
    }
    matches!(stance(state, seat, owner), AT_WAR | ALLIANCE)
}

fn passable(state: &MatchState, seat: u8, tile: u16) -> bool {
    let terrain = state.tiles[usize::from(tile)].terrain;
    is_land(terrain)
        || (tiers::WATER_MOVEMENT
            && terrain == WATER
            && realm_id(state, seat) == REALM_5
            && hex::around(state, tile).any(|i| is_land(state.tiles[usize::from(i)].terrain)))
}

fn classify(
    state: &MatchState,
    seat: u8,
    from: u16,
    to: u16,
    target: &Tile,
) -> Result<(MoveKind, Option<usize>, Option<Field>), RuleError> {
    if !can_enter(
        state,
        seat,
        state.tiles[usize::from(from)].owner,
        target.owner,
    ) {
        return Err(RuleError::ClosedBorder(target.owner));
    }
    if !passable(state, seat, to) {
        return Err(RuleError::Impassable);
    }
    let army = army_on(state, to);
    if let Some(slot) = army.filter(|&slot| state.armies[slot].owner == seat) {
        return Ok((MoveKind::Merge, Some(slot), None));
    }
    if let Some(field) = target_field(state, seat, from, to, target, army)? {
        return Ok((MoveKind::Attack, None, Some(field)));
    }
    if target.city != NONE && lookup_city(state, target.city)?.owner != seat {
        return Err(RuleError::GuestInCity);
    }
    let kind = if tiers::PILLAGE
        && target.improvement != 0
        && target.improvement != WONDER
        && at_war(state, seat, target.owner)
    {
        MoveKind::Pillage
    } else if !terrain_known(state, seat, to) {
        MoveKind::Explore
    } else {
        MoveKind::Move
    };
    Ok((kind, None, None))
}

fn target_field(
    state: &MatchState,
    seat: u8,
    from: u16,
    to: u16,
    target: &Tile,
    army: Option<usize>,
) -> Result<Option<Field>, RuleError> {
    let city_owner = if target.city == NONE {
        NONE
    } else {
        lookup_city(state, target.city)?.owner
    };
    let city = at_war(state, seat, city_owner).then_some(usize::from(target.city));
    let defender = match (army, city) {
        (Some(slot), _) => {
            let other = state.armies[slot].owner;
            if !at_war(state, seat, other) || target.terrain == WATER {
                return Err(RuleError::CannotAttack(other));
            }
            if city.is_some() && city_owner != other {
                return Err(RuleError::Occupied);
            }
            other
        }
        (None, Some(_)) => city_owner,
        (None, None) => return Ok(None),
    };
    Ok(Some(Field {
        from,
        to,
        defender,
        army,
        city,
    }))
}

#[inline(never)]
fn reachable(state: &MatchState, seat: u8, from: u16, to: u16, max: u8, own_only: bool) -> bool {
    let mut queue = [0u16; MAX_TILES];
    let mut visited = TileSet::default();
    visited.insert(from);
    queue[0] = from;
    let mut len = 1;
    let mut head = 0;
    for _ in 0..max {
        let end = len;
        while head < end {
            let current = queue[head];
            head += 1;
            if expand(
                state,
                seat,
                current,
                to,
                own_only,
                &mut visited,
                &mut queue,
                &mut len,
            ) {
                return true;
            }
        }
    }
    false
}

#[allow(clippy::too_many_arguments)]
fn expand(
    state: &MatchState,
    seat: u8,
    current: u16,
    to: u16,
    own_only: bool,
    visited: &mut TileSet,
    queue: &mut [u16; MAX_TILES],
    len: &mut usize,
) -> bool {
    for next in hex::around(state, current) {
        let tile = &state.tiles[usize::from(next)];
        if own_only && tile.owner != seat
            || !can_enter(
                state,
                seat,
                state.tiles[usize::from(current)].owner,
                tile.owner,
            )
            || !passable(state, seat, next)
            || !visited.insert(next)
        {
            continue;
        }
        if next == to {
            return true;
        }
        if army_on(state, next).is_some() || (tile.city != NONE && at_war(state, seat, tile.owner))
        {
            continue;
        }
        if let Some(slot) = queue.get_mut(*len) {
            *slot = next;
            *len += 1;
        }
    }
    false
}

fn reach(
    state: &MatchState,
    seat: u8,
    from: u16,
    to: u16,
    units: [u8; 3],
) -> Result<(), RuleError> {
    let base = if rider_only(units) {
        if realm_id(state, seat) == REALM_3 {
            REALM_3_RIDER_RANGE
        } else {
            RIDER_MOVE_RANGE
        }
    } else {
        FOOT_MOVE_RANGE
    };
    let internal = u8::from(state.realms[usize::from(seat)].techs[WAR] >= 2)
        + u8::from(has_wonder(state, seat, GATE));
    let d = hex::distance(state.header.cols, from, to);
    if d == 1 || (d <= base && reachable(state, seat, from, to, base, false)) {
        return Ok(());
    }
    if internal != 0
        && d <= base + internal
        && state.tiles[usize::from(from)].owner == seat
        && reachable(state, seat, from, to, base + internal, true)
    {
        return Ok(());
    }
    Err(RuleError::NoPath)
}
