use bytemuck::{Pod, Zeroable};

use crate::data::{RUINS_PER_SEAT, WONDER_COUNT};
use crate::Event;

pub const MAX_SEATS: usize = 8;
pub const MAX_CITIES: usize = 48;
pub const MAX_ARMIES: usize = 48;
pub const MAX_COLS: usize = 19;
pub const MAX_ROWS: usize = 15;
pub const MAX_TILES: usize = MAX_COLS * MAX_ROWS;
pub const CHRONICLE_LEN: usize = 128;
pub const MAX_RUINS: usize = MAX_SEATS * RUINS_PER_SEAT as usize;
pub const NONE: u8 = u8::MAX;
pub const NO_TILE: u16 = u16::MAX;

pub const LOBBY: u8 = 0;
pub const GENERATING: u8 = 1;
pub const PLAYING: u8 = 2;
pub const FINISHED: u8 = 3;
pub const CROWN: u8 = 0;
pub const BANNERS: u8 = 1;
pub const EMPTY: u8 = 0;
pub const AGENT: u8 = 1;
pub const BOT: u8 = 2;
pub const ALIVE: u8 = 0;
pub const ELIMINATED: u8 = 1;
pub const ABDICATED: u8 = 2;

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
pub struct Header {
    pub round_started_at: i64,
    pub last_join_at: i64,
    pub seed: [u8; 32],
    pub creator: [u8; 32],
    pub event_seq: u32,
    pub gen_cursor: u16,
    pub land_tiles: u16,
    pub gen_capitals: [u16; MAX_SEATS],
    pub wonder_tiles: [u16; WONDER_COUNT as usize],
    pub ruin_tiles: [u16; MAX_RUINS],
    pub wonder_seen_by: [u8; WONDER_COUNT as usize],
    pub ruin_seen_by: [u8; MAX_RUINS],
    pub ruin_gone_by: [u8; MAX_RUINS],
    pub version: u8,
    pub phase: u8,
    pub mode: u8,
    pub team_size: u8,
    pub seats_total: u8,
    pub agents_required: u8,
    pub bots_fill: u8,
    pub map_size: u8,
    pub cols: u8,
    pub rows: u8,
    pub rounds_total: u8,
    pub round: u8,
    pub winner_seat: u8,
    pub winner_team: u8,
    pub victory_kind: u8,
    pub _pad: [u8; 2],
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
pub struct Seat {
    pub authority: [u8; 32],
    pub callsign: [u8; 24],
    pub realm: u8,
    pub team: u8,
    pub kind: u8,
    pub status: u8,
    pub temperament: u8,
    /// Rounds in a row this agent seat let the timer close without sending an accepted action.
    pub missed: u8,
    /// 1 once this seat has sent an accepted action in the current round.
    pub acted: u8,
    pub _pad: [u8; 1],
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
pub struct RealmState {
    pub stock: [u32; 5],
    pub move_counter: u32,
    pub capture_renown: u16,
    pub ruins_taken: u16,
    pub oath_penalty: u16,
    pub oaths_broken: u16,
    pub techs: [u8; 4],
    pub wronged_until: [u8; MAX_SEATS],
    pub age: u8,
    pub orders_left: u8,
    pub council_used: u8,
    pub diplomacy_left: u8,
    pub ended: u8,
    pub shaken_until: u8,
    pub traded_in: u8,
    pub node_mask: u8,
    pub wonder_mask: u8,
    /// 1 once this round's inbound tribute has carried Aurevane's bonus.
    pub tribute_bonus_used: u8,
    pub _pad: [u8; 2],
    pub battles_won: u16,
    pub _pad_end: [u8; 2],
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
pub struct Stance {
    pub kind: u8,
    pub since_round: u8,
    pub ends_round: u8,
    /// Offers are directional. This entry is an offer from the row seat to the column seat.
    pub offer_kind: u8,
    pub offer_rounds: u8,
    pub offer_expires_round: u8,
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
pub struct City {
    pub tile: u16,
    pub owner: u8,
    pub level: u8,
    pub capital: u8,
    pub walls: u8,
    pub last_seen: [u8; MAX_SEATS],
    pub _pad: [u8; 2],
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
pub struct Army {
    pub tile: u16,
    pub owner: u8,
    pub units: [u8; 3],
    pub water_since: u8,
    pub _pad: [u8; 1],
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
pub struct Tile {
    pub terrain: u8,
    pub owner: u8,
    /// City occupying the tile.
    pub city: u8,
    /// City owning the border claim, including on a different city's tile.
    pub claim: u8,
    pub improvement: u8,
    pub feature: u8,
    pub explored_by: u8,
    /// Three bits per seat for improvements 0–7; wonder visibility is in the header.
    pub last_improvement: [u8; 3],
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
pub struct MatchState {
    pub header: Header,
    pub seats: [Seat; MAX_SEATS],
    pub realms: [RealmState; MAX_SEATS],
    pub stances: [[Stance; MAX_SEATS]; MAX_SEATS],
    pub cities: [City; MAX_CITIES],
    pub armies: [Army; MAX_ARMIES],
    pub tiles: [Tile; MAX_TILES],
    pub _pad_before_chronicle: [u8; 2],
    pub chronicle: [Event; CHRONICLE_LEN],
    pub _pad_end: [u8; 4],
}

pub const MATCH_STATE_SIZE: usize = core::mem::size_of::<MatchState>();

const _: () = {
    use core::mem::{align_of, size_of};
    assert!(size_of::<Header>() == 200 && align_of::<Header>() <= 8);
    assert!(size_of::<Seat>() == 64 && align_of::<Seat>() <= 8);
    assert!(size_of::<RealmState>() == 60 && align_of::<RealmState>() <= 8);
    assert!(size_of::<Stance>() == 6 && align_of::<Stance>() <= 8);
    assert!(size_of::<City>() == 16 && align_of::<City>() <= 8);
    assert!(size_of::<Army>() == 8 && align_of::<Army>() <= 8);
    assert!(size_of::<Tile>() == 10 && align_of::<Tile>() <= 8);
    assert!(size_of::<MatchState>() == 7120 && align_of::<MatchState>() <= 8);
    assert!(size_of::<MatchState>() < 7200);
};

impl MatchState {
    pub fn tile_count(&self) -> usize {
        let cols = usize::from(self.header.cols);
        let rows = usize::from(self.header.rows);
        if cols > MAX_COLS || rows > MAX_ROWS {
            return 0;
        }
        cols * rows
    }

    pub fn seat_count(&self) -> usize {
        usize::from(self.header.seats_total).min(MAX_SEATS)
    }

    pub fn is_living(&self, seat: u8) -> bool {
        let i = usize::from(seat);
        i < self.seat_count() && self.seats[i].kind != EMPTY && self.seats[i].status != ELIMINATED
    }
}

pub fn bytes(state: &MatchState) -> &[u8] {
    bytemuck::bytes_of(state)
}

pub fn from_bytes_mut(bytes: &mut [u8]) -> Result<&mut MatchState, bytemuck::PodCastError> {
    bytemuck::try_from_bytes_mut(bytes)
}

#[cfg(feature = "alloc")]
pub fn boxed_zeroed() -> alloc::boxed::Box<MatchState> {
    bytemuck::allocation::zeroed_box()
}
