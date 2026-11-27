use crate::data::{BARRACKS, RUIN, WONDER};
use crate::*;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct CitySighting {
    pub owner: u8,
    pub level: u8,
    pub walls: bool,
}

fn packed(tile: &Tile) -> u32 {
    let [a, b, c] = tile.last_improvement;
    u32::from_le_bytes([a, b, c, 0])
}

pub(super) fn remember_improvement(tile: &mut Tile, seat: u8) {
    let shift = seat * 3;
    let value = if tile.improvement > BARRACKS {
        0
    } else {
        u32::from(tile.improvement)
    };
    let previous = packed(tile);
    let next = (previous & !(7 << shift)) | (value << shift);
    if previous != next {
        let [a, b, c, _] = next.to_le_bytes();
        tile.last_improvement = [a, b, c];
    }
}

pub(super) fn remember_sites(state: &mut MatchState, seat: u8, visible: &TileSet) {
    for city in &mut state.cities {
        if city.owner < MAX_SEATS as u8 && visible.contains(city.tile) {
            city.last_seen[usize::from(seat)] =
                (city.owner << 3) | (city.level & 3) << 1 | u8::from(city.walls != 0);
        }
    }
    let header = &mut state.header;
    for (&tile, known) in header.wonder_tiles.iter().zip(&mut header.wonder_seen_by) {
        if visible.contains(tile) {
            *known |= 1 << seat;
        }
    }
    for (i, &tile) in header.ruin_tiles.iter().enumerate() {
        if visible.contains(tile) {
            if state.tiles[usize::from(tile)].feature == RUIN {
                header.ruin_seen_by[i] |= 1 << seat;
            } else {
                header.ruin_gone_by[i] |= 1 << seat;
            }
        }
    }
}

/// Called just before a ruin is taken. A realm that knew of it only through Cartography keeps it on its map, as a
/// realm that saw it does, until the realm sees that it is gone.
pub(crate) fn remember_ruin(state: &mut MatchState, tile: u16) {
    let Some(i) = state.header.ruin_tiles.iter().position(|&pos| pos == tile) else {
        return;
    };
    for seat in 0..state.seat_count() as u8 {
        if super::feature_known(state, seat, tile) {
            state.header.ruin_seen_by[i] |= 1 << seat;
        }
    }
}

pub fn last_seen_city(state: &MatchState, seat: u8, city: u8) -> Option<CitySighting> {
    let record = *state
        .cities
        .get(usize::from(city))?
        .last_seen
        .get(usize::from(seat))?;
    let level = (record >> 1) & 3;
    (level != 0).then_some(CitySighting {
        owner: record >> 3,
        level,
        walls: record & 1 != 0,
    })
}

pub fn last_seen_improvement(state: &MatchState, seat: u8, tile: u16) -> Option<u8> {
    if !state.is_living(seat) || usize::from(tile) >= state.tile_count() {
        return None;
    }
    let entry = &state.tiles[usize::from(tile)];
    if entry.explored_by & (1 << seat) == 0 {
        return None;
    }
    let known_wonder = entry.improvement == WONDER
        && state
            .header
            .wonder_tiles
            .iter()
            .zip(&state.header.wonder_seen_by)
            .any(|(&pos, &seen)| pos == tile && seen & (1 << seat) != 0);
    Some(if known_wonder {
        WONDER
    } else {
        ((packed(entry) >> (seat * 3)) & 7) as u8
    })
}

pub fn last_seen_feature(state: &MatchState, seat: u8, tile: u16) -> Option<u8> {
    if !state.is_living(seat) || usize::from(tile) >= state.tile_count() {
        return None;
    }
    let current = state.tiles[usize::from(tile)].feature;
    let known = super::feature_known(state, seat, tile);
    if let Some(index) = state.header.ruin_tiles.iter().position(|&pos| pos == tile) {
        let seen = state.header.ruin_seen_by[index] & (1 << seat) != 0;
        let gone = state.header.ruin_gone_by[index] & (1 << seat) != 0;
        if !gone && (seen || current == RUIN && known) {
            return Some(RUIN);
        }
        return known.then_some(0);
    }
    known.then_some(current)
}
