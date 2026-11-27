use crate::data::*;
use crate::diplomacy;
use crate::map::hex;
use crate::orders::{lookup_army, realm_id, stance, unit_count};
use crate::*;

mod memory;
pub(crate) use memory::remember_ruin;
pub use memory::{last_seen_city, last_seen_feature, last_seen_improvement, CitySighting};

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct TileSet(pub [u64; 5]);

impl TileSet {
    pub fn contains(&self, tile: u16) -> bool {
        let tile = usize::from(tile);
        tile < MAX_TILES && self.0[tile / 64] & (1 << (tile % 64)) != 0
    }

    pub fn insert(&mut self, tile: u16) -> bool {
        let tile = usize::from(tile);
        if tile >= MAX_TILES {
            return false;
        }
        let word = &mut self.0[tile / 64];
        let bit = 1 << (tile % 64);
        let absent = *word & bit == 0;
        *word |= bit;
        absent
    }

    pub fn iter(&self) -> impl Iterator<Item = u16> {
        let mut words = self.0;
        let mut i = 0;
        core::iter::from_fn(move || {
            while let Some(word) = words.get_mut(i) {
                if *word != 0 {
                    let bit = word.trailing_zeros() as usize;
                    *word &= *word - 1;
                    let tile = i * 64 + bit;
                    return (tile < MAX_TILES).then_some(tile as u16);
                }
                i += 1;
            }
            None
        })
    }

    fn extend(&mut self, other: &Self) {
        for (word, other) in self.0.iter_mut().zip(other.0) {
            *word |= other;
        }
    }
}

type Rows = [u32; MAX_ROWS];

fn spread(rows: &mut Rows, width: u8, height: u8) {
    let mask = (1u32 << width) - 1;
    let old = *rows;
    for y in 0..usize::from(height) {
        let above = if y > 0 { old[y - 1] } else { 0 };
        let adjacent = above | old.get(y + 1).copied().unwrap_or(0);
        let diagonals = if y % 2 == 0 {
            adjacent << 1
        } else {
            adjacent >> 1
        };
        rows[y] = (old[y] | old[y] >> 1 | old[y] << 1 | adjacent | diagonals) & mask;
    }
}

fn mark(rows: &mut Rows, tile: u16, width: u8) {
    let width = usize::from(width);
    let tile = usize::from(tile);
    rows[tile / width] |= 1 << (tile % width);
}

fn flatten(rows: &Rows, width: u8) -> TileSet {
    let mut result = TileSet::default();
    for (y, &bits) in rows.iter().enumerate() {
        let offset = y * usize::from(width);
        let word = offset / 64;
        let shift = offset % 64;
        result.0[word] |= u64::from(bits) << shift;
        if shift != 0 {
            if let Some(next) = result.0.get_mut(word + 1) {
                *next |= u64::from(bits) >> (64 - shift);
            }
        }
    }
    result
}

fn bonus(state: &MatchState, seat: u8) -> u8 {
    let extra = state.realms[usize::from(seat)].techs[LORE_TRACK] >= 2;
    u8::from(extra)
        + u8::from(realm_id(state, seat) == REALM_7)
        + u8::from(has_wonder(state, seat, GATE))
}

fn army_radius(state: &MatchState, army: &Army, extra: u8) -> u8 {
    let terrain = state
        .tiles
        .get(usize::from(army.tile))
        .map_or(WATER, |t| t.terrain);
    1 + extra
        + u8::from(terrain == HILLS)
        + u8::from(realm_id(state, army.owner) == REALM_4 && army.units[BOW] != 0)
}

#[inline(never)]
fn direct(state: &MatchState, seat: u8) -> TileSet {
    let count = state.tile_count();
    if !state.is_living(seat) || count == 0 {
        return TileSet::default();
    }
    let width = state.header.cols;
    let height = state.header.rows;
    let mut near = [0; MAX_ROWS];
    let mut far = [0; MAX_ROWS];
    let mut farther = [0; MAX_ROWS];
    for (i, tile) in state.tiles[..count].iter().enumerate() {
        if tile.owner == seat {
            let rows = if tile.improvement == FORT {
                &mut far
            } else {
                &mut near
            };
            mark(rows, i as u16, width);
        }
    }
    for army in &state.armies {
        if army.owner != seat || usize::from(army.tile) >= count {
            continue;
        }
        let rows = match army_radius(state, army, 0) {
            1 => &mut near,
            2 => &mut far,
            _ => &mut farther,
        };
        mark(rows, army.tile, width);
    }
    spread(&mut farther, width, height);
    for (new, extra) in far.iter_mut().zip(farther) {
        *new |= extra;
    }
    spread(&mut far, width, height);
    for (new, extra) in near.iter_mut().zip(far) {
        *new |= extra;
    }
    for _ in 0..=bonus(state, seat) {
        spread(&mut near, width, height);
    }
    flatten(&near, width)
}

pub fn sight(state: &MatchState, seat: u8) -> TileSet {
    let mut result = direct(state, seat);
    if !state.is_living(seat) {
        return result;
    }
    for ally in 0..state.seat_count() as u8 {
        if ally != seat && stance(state, seat, ally) == ALLIANCE {
            result.extend(&direct(state, ally));
        }
    }
    result
}

pub fn is_concealed(state: &MatchState, army: u8, viewer_seat: u8) -> bool {
    let Ok(army) = lookup_army(state, army) else {
        return false;
    };
    concealed(state, army, viewer_seat)
}

fn concealed(state: &MatchState, army: &Army, viewer: u8) -> bool {
    if !tiers::FOREST_CONCEALMENT
        || army.owner == viewer
        || stance(state, army.owner, viewer) == ALLIANCE
        || realm_id(state, army.owner) != REALM_2
        || state.tiles[usize::from(army.tile)].terrain != FOREST
    {
        return false;
    }
    let cols = state.header.cols;
    !hex::around(state, army.tile).any(|pos| state.tiles[usize::from(pos)].owner == viewer)
        && !state.armies.iter().any(|a| {
            a.owner == viewer
                && unit_count(a.units) != 0
                && hex::distance(cols, a.tile, army.tile) <= 1
        })
}

pub fn has_wonder(state: &MatchState, seat: u8, wonder: u8) -> bool {
    tiers::WONDERS
        && wonder < WONDER_COUNT
        && state
            .realms
            .get(usize::from(seat))
            .is_some_and(|r| r.wonder_mask & (1 << wonder) != 0)
}

pub fn sees_all_treaties(state: &MatchState, seat: u8) -> bool {
    realm_id(state, seat) == REALM_7 || has_wonder(state, seat, LIBRARY)
}

pub fn sees_met_stock(state: &MatchState, seat: u8, other: u8) -> bool {
    realm_id(state, seat) == REALM_7 && stance(state, seat, other) != UNMET
}

/// The initial capital tile is the reference point for the realm's capital bearings.
pub fn knows_capital_bearings(state: &MatchState, seat: u8) -> bool {
    realm_id(state, seat) == REALM_7
}

/// Illumination reveals terrain independently of the last things actually seen on it.
pub fn terrain_known(state: &MatchState, seat: u8, tile: u16) -> bool {
    state.is_living(seat)
        && usize::from(tile) < state.tile_count()
        && (state.tiles[usize::from(tile)].explored_by & (1 << seat) != 0
            || state.realms[usize::from(seat)].techs[LORE_TRACK] >= 4)
}

/// Cartography can reveal the location of a nearby feature without revealing an army.
pub fn feature_known(state: &MatchState, seat: u8, tile: u16) -> bool {
    if !state.is_living(seat) || usize::from(tile) >= state.tile_count() {
        return false;
    }
    if state.tiles[usize::from(tile)].explored_by & (1 << seat) != 0 {
        return true;
    }
    state.realms[usize::from(seat)].techs[LORE_TRACK] >= 2
        && hex::span(state, tile, 4).any(|pos| state.tiles[usize::from(pos)].owner == seat)
}

#[inline(never)]
pub(crate) fn refresh(state: &mut MatchState) {
    let count = state.seat_count();
    let mut current = [TileSet::default(); MAX_SEATS];
    for (seat, result) in current[..count].iter_mut().enumerate() {
        *result = direct(state, seat as u8);
    }
    for seat in 0..count as u8 {
        if state.is_living(seat) {
            let mut visible = current[usize::from(seat)];
            for (ally, view) in current[..count].iter().enumerate() {
                if stance(state, seat, ally as u8) == ALLIANCE {
                    visible.extend(view);
                }
            }
            discover(state, seat, &visible);
        }
    }
}

fn discover(state: &mut MatchState, seat: u8, visible: &TileSet) {
    for i in visible.iter() {
        let tile = &mut state.tiles[usize::from(i)];
        let owner = tile.owner;
        tile.explored_by |= 1 << seat;
        memory::remember_improvement(tile, seat);
        if owner != NONE && owner != seat {
            diplomacy::meet(state, seat, owner, i);
        }
    }
    memory::remember_sites(state, seat, visible);
    for i in 0..MAX_ARMIES {
        let army = state.armies[i];
        if state.is_living(army.owner)
            && visible.contains(army.tile)
            && !concealed(state, &army, seat)
        {
            diplomacy::meet(state, seat, army.owner, army.tile);
        }
    }
}
