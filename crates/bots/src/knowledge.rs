//! What a seat's advisers may know: a copy of the state with everything outside the seat's knowledge
//! removed, so a plan made on it cannot depend on hidden facts. Kept: the map's shape (mountains and water
//! stay, as the agent view's move list already shows them), every realm's standing, techs and land (Renown
//! is public), and cities (names and counts are public). Removed: foreign armies out of sight or hidden in
//! forest, what unexplored tiles hold, and the stock of realms the seat may not inspect.
use alloc::boxed::Box;

use engine::data::*;
use engine::sight::{feature_known, sees_met_stock, terrain_known};
use engine::*;

/// The seat's knowledge as a state the planner can run on.
pub fn fogged(state: &MatchState, seat: u8) -> Box<MatchState> {
    let mut copy = engine::boxed_zeroed();
    *copy = *state;
    let sight = engine::sight(state, seat);
    hide_armies(state, seat, &sight, &mut copy);
    mask_tiles(state, seat, &mut copy);
    hide_stock(state, seat, &mut copy);
    copy
}

/// Whether the seat sees what stands on the tile, as the agent view's `moves` and `sightings` do.
pub fn seen(state: &MatchState, seat: u8, sight: &TileSet, tile: u16) -> bool {
    sight.contains(tile)
        && !(0..MAX_ARMIES as u8)
            .any(|a| state.armies[usize::from(a)].tile == tile && engine::is_concealed(state, a, seat))
}

fn hide_armies(state: &MatchState, seat: u8, sight: &TileSet, copy: &mut MatchState) {
    for slot in 0..MAX_ARMIES as u8 {
        let army = &state.armies[usize::from(slot)];
        let foreign = army.owner != seat && army.owner != NONE && army.units.iter().any(|&u| u > 0);
        let hidden = !sight.contains(army.tile) || engine::is_concealed(state, slot, seat);
        if foreign && hidden {
            let gone = &mut copy.armies[usize::from(slot)];
            gone.owner = NONE;
            gone.units = [0; 3];
            gone.tile = NO_TILE;
            gone.water_since = 0;
        }
    }
}

/// Unexplored tiles read as bare plains (mountains and water stay); unknown features vanish.
fn mask_tiles(state: &MatchState, seat: u8, copy: &mut MatchState) {
    for t in 0..state.tile_count() as u16 {
        let i = usize::from(t);
        if state.tiles[i].owner == seat {
            continue;
        }
        let tile = &mut copy.tiles[i];
        if !terrain_known(state, seat, t) {
            tile.improvement = 0;
            if tile.terrain <= WASTES {
                tile.terrain = PLAINS;
            }
        }
        if !feature_known(state, seat, t) {
            tile.feature = 0;
        }
    }
}

fn hide_stock(state: &MatchState, seat: u8, copy: &mut MatchState) {
    for other in 0..state.seat_count() as u8 {
        if other != seat && !sees_met_stock(state, seat, other) {
            copy.realms[usize::from(other)].stock = [0; 5];
        }
    }
}
