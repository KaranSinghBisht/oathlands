//! Breadth-first distance fields over the tiles a seat believes it may walk.
use engine::data::*;
use engine::map::hex;
use engine::sight::terrain_known;
use engine::*;

use crate::ctx::stance_of;

pub const FAR: u8 = u8::MAX;

pub struct Field(pub [u8; MAX_TILES]);

impl Field {
    pub fn empty() -> Self {
        Self([FAR; MAX_TILES])
    }

    pub fn at(&self, tile: u16) -> u8 {
        self.0.get(usize::from(tile)).copied().unwrap_or(FAR)
    }

    /// Distance of a tile that may itself be closed to the walker (e.g. foreign land it stands on).
    pub fn from(&self, state: &MatchState, tile: u16) -> u8 {
        let own = self.at(tile);
        if own != FAR {
            return own;
        }
        let near = neighbours(state, tile)
            .map(|n| self.at(n))
            .min()
            .unwrap_or(FAR);
        near.saturating_add(1)
    }

    /// How many steps closer `to` is than `from`; zero or negative means no progress.
    pub fn progress(&self, state: &MatchState, from: u16, to: u16) -> i32 {
        let a = i32::from(self.from(state, from));
        let b = i32::from(self.at(to));
        if a == i32::from(FAR) || b == i32::from(FAR) {
            return 0;
        }
        a - b
    }
}

pub fn neighbours(state: &MatchState, tile: u16) -> impl Iterator<Item = u16> {
    let count = state.tile_count();
    hex::neighbors(state.header.cols, state.header.rows, tile)
        .into_iter()
        .filter(move |&t| usize::from(t) < count)
}

/// Whether the seat believes its armies may walk the tile.
pub fn walkable(state: &MatchState, seat: u8, tile: u16) -> bool {
    let entry = &state.tiles[usize::from(tile)];
    if terrain_known(state, seat, tile) && entry.terrain > WASTES {
        return false;
    }
    let owner = entry.owner;
    owner == NONE
        || owner == seat
        || matches!(stance_of(state, seat, owner), AT_WAR | ALLIANCE)
        || !terrain_known(state, seat, tile)
}

/// Multi-source distance field. Sources are always distance 0, even if not walkable.
pub fn build(state: &MatchState, seat: u8, sources: &[u16]) -> Field {
    let mut field = Field::empty();
    let mut queue = [0u16; MAX_TILES];
    let (mut head, mut len) = (0usize, 0usize);
    for &s in sources {
        if usize::from(s) < state.tile_count() && field.0[usize::from(s)] == FAR {
            field.0[usize::from(s)] = 0;
            queue[len] = s;
            len += 1;
        }
    }
    while head < len {
        let current = queue[head];
        head += 1;
        let next = field.0[usize::from(current)].saturating_add(1);
        for n in neighbours(state, current) {
            let i = usize::from(n);
            if field.0[i] == FAR && walkable(state, seat, n) && len < MAX_TILES {
                field.0[i] = next;
                queue[len] = n;
                len += 1;
            }
        }
    }
    field
}
