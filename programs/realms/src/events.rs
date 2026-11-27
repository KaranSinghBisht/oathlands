use anchor_lang::prelude::*;
use engine::{Event, MatchState, CHRONICLE_LEN, NONE, NO_TILE};

pub const CREATED: u8 = 27;
pub const JOINED: u8 = 28;
pub const REALM_PICKED: u8 = 29;
pub const STARTED: u8 = 30;
pub const MAP_GENERATED: u8 = 31;
pub const CLOSED: u8 = 32;

#[event]
pub struct MatchEvent {
    pub match_id: [u8; 16],
    pub seq: u32,
    pub round: u8,
    pub seat: u8,
    pub kind: u8,
    pub other: u8,
    pub tile: u16,
    pub a: u16,
    pub why: Option<String>,
}

pub fn publish(match_id: [u8; 16], event: Event, why: Option<String>) {
    emit!(MatchEvent {
        match_id,
        seq: event.seq,
        round: event.round,
        seat: event.seat,
        kind: event.kind,
        other: event.other,
        tile: event.tile,
        a: event.a,
        why,
    });
}

pub fn lifecycle(state: &MatchState, kind: u8, seat: u8, a: u16) -> Event {
    Event {
        seq: 0,
        round: state.header.round,
        seat,
        kind,
        other: NONE,
        tile: NO_TILE,
        a,
    }
}

pub fn latest_after(state: &MatchState, previous_seq: u32) -> Option<Event> {
    let seq = state.header.event_seq;
    if seq <= previous_seq {
        return None;
    }
    state
        .chronicle
        .get((seq - 1) as usize % CHRONICLE_LEN)
        .copied()
}
