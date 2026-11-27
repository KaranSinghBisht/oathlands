//! Small shared renderers: state decoding, costs, units, stocks, names.
use engine::data::*;
use engine::*;
use serde_json::{json, Value};

/// Copies raw account bytes (without the discriminator) into an aligned state.
pub fn decode(bytes: &[u8]) -> Result<Box<MatchState>, String> {
    if bytes.len() < MATCH_STATE_SIZE {
        return Err(format!(
            "match state is {} bytes; expected at least {MATCH_STATE_SIZE}",
            bytes.len()
        ));
    }
    let mut state = engine::boxed_zeroed();
    bytemuck::bytes_of_mut(&mut *state).copy_from_slice(&bytes[..MATCH_STATE_SIZE]);
    Ok(state)
}

pub fn encode(state: &MatchState) -> Vec<u8> {
    engine::bytes(state).to_vec()
}

pub fn tile(state: &MatchState, tile: u16) -> String {
    bots::names::tile_id(state.header.cols, tile)
}

pub fn tile_or_null(state: &MatchState, t: u16) -> Value {
    if usize::from(t) < state.tile_count() {
        Value::String(tile(state, t))
    } else {
        Value::Null
    }
}

pub fn seat_or_null(seat: u8) -> Value {
    if usize::from(seat) < MAX_SEATS {
        json!(seat)
    } else {
        Value::Null
    }
}

pub fn realm_of(state: &MatchState, seat: u8) -> &'static str {
    match state.seats.get(usize::from(seat)) {
        Some(s) if usize::from(s.realm) < 8 => strings::realm_name(s.realm),
        _ => "the world",
    }
}

pub fn cost_text(cost: &[u16; 5]) -> String {
    let parts: Vec<String> = cost
        .iter()
        .enumerate()
        .filter(|(_, &n)| n > 0)
        .map(|(r, n)| format!("{n} {}", strings::RESOURCE_IDS[r]))
        .collect();
    if parts.is_empty() {
        "free".into()
    } else {
        parts.join(", ")
    }
}

pub fn gives_text(yields: [i32; 5]) -> String {
    let parts: Vec<String> = yields
        .iter()
        .enumerate()
        .filter(|(_, &n)| n != 0)
        .map(|(r, n)| format!("{n:+} {}", strings::RESOURCE_IDS[r]))
        .collect();
    parts.join(", ")
}

pub fn units(units: [u8; 3]) -> Value {
    json!({ "spears": units[FOOT], "archers": units[BOW], "riders": units[HORSE] })
}

pub fn units_text(units: [u8; 3]) -> String {
    let parts: Vec<String> = units
        .iter()
        .enumerate()
        .filter(|(_, &n)| n > 0)
        .map(|(u, n)| format!("{n} {}", strings::UNIT_IDS[u]))
        .collect();
    parts.join(", ")
}

pub fn stock(values: [u32; 5]) -> Value {
    json!({ "grain": values[0], "timber": values[1], "iron": values[2], "gold": values[3], "lore": values[4] })
}

pub fn signed(values: [i32; 5]) -> Value {
    json!({ "grain": values[0], "timber": values[1], "iron": values[2], "gold": values[3], "lore": values[4] })
}

pub fn techs(values: [u8; 4]) -> Value {
    json!({ "war": values[0], "crown": values[1], "coin": values[2], "lore": values[3] })
}

pub fn stance_id(kind: u8) -> &'static str {
    strings::get(&strings::STANCE_IDS, usize::from(kind))
}

pub fn phase_id(phase: u8) -> &'static str {
    strings::get(&strings::PHASE_IDS, usize::from(phase))
}

pub fn mode_id(mode: u8) -> &'static str {
    if mode == BANNERS {
        "banners"
    } else {
        "crown"
    }
}

pub fn seconds_left(state: &MatchState, now: i64) -> i64 {
    if state.header.phase != PLAYING {
        return 0;
    }
    (TIMEOUT - now.saturating_sub(state.header.round_started_at)).clamp(0, TIMEOUT)
}

/// The callsign shown for a seat; bots get a house name, made unique when two share a temperament.
pub fn callsign(state: &MatchState, seat: u8) -> String {
    let s = &state.seats[usize::from(seat)];
    let end = s.callsign.iter().position(|&b| b == 0).unwrap_or(s.callsign.len());
    if end > 0 {
        return String::from_utf8_lossy(&s.callsign[..end]).into_owned();
    }
    let temper = s.temperament.min(2);
    let base = strings::BOT_CALLSIGNS[usize::from(temper)];
    let shared = (0..state.seat_count())
        .filter(|&i| i != usize::from(seat) && state.seats[i].callsign[0] == 0)
        .any(|i| state.seats[i].kind != EMPTY && state.seats[i].temperament.min(2) == temper);
    if shared {
        format!("{base}-{seat}")
    } else {
        base.to_string()
    }
}

/// Whether the seat won the finished match (alone, or with its team in Banners).
pub fn won(state: &MatchState, seat: u8) -> bool {
    let h = &state.header;
    h.phase == FINISHED
        && if h.mode == BANNERS {
            h.winner_team != NONE && state.seats[usize::from(seat)].team == h.winner_team
        } else {
            h.winner_seat == seat
        }
}

/// Seats ranked by Renown (1 = leader), ties to more tiles then the lower seat. Once the match is over the winner
/// (or the winning team) ranks first, whatever its Renown.
pub fn ranks(state: &MatchState) -> [u8; MAX_SEATS] {
    let mut order: Vec<u8> = (0..state.seat_count() as u8)
        .filter(|&s| state.seats[usize::from(s)].kind != EMPTY)
        .collect();
    let tiles = |s: u8| state.tiles[..state.tile_count()].iter().filter(|t| t.owner == s).count();
    order.sort_by_key(|&s| (!won(state, s), std::cmp::Reverse(engine::renown(state, s)), std::cmp::Reverse(tiles(s)), s));
    let mut ranks = [0u8; MAX_SEATS];
    for (i, &s) in order.iter().enumerate() {
        ranks[usize::from(s)] = i as u8 + 1;
    }
    ranks
}

pub fn city_count(state: &MatchState, seat: u8) -> usize {
    state.cities.iter().filter(|c| c.owner == seat).count()
}

pub fn tile_count(state: &MatchState, seat: u8) -> usize {
    state.tiles[..state.tile_count()].iter().filter(|t| t.owner == seat).count()
}
