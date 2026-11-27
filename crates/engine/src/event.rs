use bytemuck::{Pod, Zeroable};

use crate::{MatchState, CHRONICLE_LEN, NONE, NO_TILE};

#[repr(C)]
#[derive(Clone, Copy, Debug, Eq, PartialEq, Pod, Zeroable)]
pub struct Event {
    pub seq: u32,
    pub round: u8,
    pub seat: u8,
    pub kind: u8,
    pub other: u8,
    pub tile: u16,
    pub a: u16,
}

const _: () = {
    assert!(core::mem::size_of::<Event>() == 12);
    assert!(core::mem::align_of::<Event>() <= 8);
};

pub const MOVED: u8 = 0;
pub const EXPLORED: u8 = 1;
pub const BATTLE_WON: u8 = 2;
pub const BATTLE_LOST: u8 = 3;
pub const CITY_CAPTURED: u8 = 4;
pub const PILLAGED: u8 = 5;
pub const RECRUITED: u8 = 6;
pub const BUILT: u8 = 7;
pub const CITY_FOUNDED: u8 = 8;
pub const CITY_UPGRADED: u8 = 9;
pub const RESEARCHED: u8 = 10;
pub const AGE_ADVANCED: u8 = 11;
pub const TREATY_OFFERED: u8 = 12;
pub const TREATY_SIGNED: u8 = 13;
pub const TREATY_REFUSED: u8 = 14;
pub const WAR_DECLARED: u8 = 15;
pub const OATH_BROKEN: u8 = 16;
pub const ALLIANCE_RENOUNCED: u8 = 17;
pub const TRIBUTE_SENT: u8 = 18;
pub const TRADED: u8 = 19;
pub const RUIN_TAKEN: u8 = 20;
pub const FIRST_CONTACT: u8 = 21;
pub const REALM_ELIMINATED: u8 = 22;
pub const ROUND_ADVANCED: u8 = 23;
pub const MATCH_WON: u8 = 24;
pub const ABDICATED: u8 = 25;
pub const TURN_ENDED: u8 = 26;
pub const SILENCED: u8 = 27;

pub(crate) fn append(
    state: &mut MatchState,
    seat: u8,
    kind: u8,
    other: u8,
    tile: u16,
    a: u16,
) -> Event {
    let seq = state.header.event_seq.saturating_add(1);
    let event = Event {
        seq,
        round: state.header.round,
        seat,
        kind,
        other,
        tile,
        a,
    };
    let slot = seq.saturating_sub(1) as usize % CHRONICLE_LEN;
    state.chronicle[slot] = event;
    state.header.event_seq = seq;
    event
}

pub(crate) fn simple(state: &mut MatchState, seat: u8, kind: u8, value: u16) -> Event {
    append(state, seat, kind, NONE, NO_TILE, value)
}
