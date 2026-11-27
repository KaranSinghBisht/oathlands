use crate::data::{DOMINION_BANNERS, DOMINION_CROWN, DOMINION_CROWN_BY_SEATS};
use crate::event;
use crate::*;

pub const CONQUEST: u8 = 1;
pub const DOMINION: u8 = 2;
pub const RENOWN: u8 = 3;

#[derive(Clone, Copy)]
struct Contender {
    seen: bool,
    lead: u8,
    land: u32,
    score: i32,
    tiles: i32,
}

impl Contender {
    const EMPTY: Self = Self {
        seen: false,
        lead: NONE,
        land: 0,
        score: 0,
        tiles: 0,
    };
}

fn collect(state: &MatchState) -> [Contender; MAX_SEATS] {
    let mut standings = [Contender::EMPTY; MAX_SEATS];
    for seat in 0..state.seat_count() as u8 {
        if !state.is_living(seat) {
            continue;
        }
        let team = state.seats[usize::from(seat)].team;
        let side = if state.header.mode == BANNERS {
            team
        } else {
            seat
        };
        if let Some(entry) = standings.get_mut(usize::from(side)) {
            entry.seen = true;
            entry.lead = entry.lead.min(seat);
            entry.land += round::land_owned(state, seat);
            entry.score += renown(state, seat);
            entry.tiles += renown::tile_count(state, seat);
        }
    }
    standings
}

pub(crate) fn check_victory(state: &mut MatchState) -> bool {
    let entries = collect(state);
    let live = || entries.iter().enumerate().filter(|(_, entry)| entry.seen);
    if live().count() == 1 {
        if let Some((group, contender)) = live().next() {
            return finish(state, group as u8, contender.lead, CONQUEST);
        }
    }
    let threshold = if state.header.mode == BANNERS {
        DOMINION_BANNERS
    } else {
        DOMINION_CROWN_BY_SEATS
            .get(state.seat_count())
            .copied()
            .unwrap_or(DOMINION_CROWN)
    };
    let land = u32::from(state.header.land_tiles);
    let dominant = live()
        .filter(|(_, entry)| land != 0 && entry.land * 100 >= land * threshold)
        .max_by_key(|(_, entry)| (entry.land, NONE - entry.lead));
    if let Some((group, winner)) = dominant {
        return finish(state, group as u8, winner.lead, DOMINION);
    }
    if state.header.round >= state.header.rounds_total || live().next().is_none() {
        if let Some((group, winner)) =
            live().max_by_key(|(_, entry)| (entry.score, entry.tiles, NONE - entry.lead))
        {
            return finish(state, group as u8, winner.lead, RENOWN);
        }
        return finish(state, NONE, NONE, RENOWN);
    }
    false
}

fn finish(state: &mut MatchState, side: u8, seat: u8, kind: u8) -> bool {
    let team = if state.header.mode == BANNERS {
        side
    } else {
        NONE
    };
    state.header.phase = FINISHED;
    state.header.winner_seat = if team == NONE { seat } else { NONE };
    state.header.winner_team = team;
    state.header.victory_kind = kind;
    event::append(
        state,
        seat,
        event::MATCH_WON,
        team,
        NO_TILE,
        u16::from(kind),
    );
    true
}
