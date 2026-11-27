//! Off-chain helpers: bot turns, pending bots, seat lookup, and a local simulation for tests and mocks.
use engine::data::{FILL_WAIT, LENGTHS};
use engine::*;
use serde_json::{json, Value};

use crate::orders;
use crate::text::{decode, encode};

pub fn bot_turn(state: &MatchState, seat: u8, now: i64) -> String {
    let mut out = [Order::EndTurn; bots::MAX_ORDERS];
    let n = bots::plan_turn(state, seat, now, &mut out);
    let list: Vec<Value> = out[..n].iter().map(orders::to_json).collect();
    Value::Array(list).to_string()
}

/// Bot or abdicated seats that are alive and have not ended this round.
pub fn pending_bots(state: &MatchState) -> Vec<u8> {
    if state.header.phase != PLAYING {
        return Vec::new();
    }
    (0..state.seat_count() as u8)
        .filter(|&s| {
            let seat = &state.seats[usize::from(s)];
            seat.kind == BOT && state.is_living(s) && state.realms[usize::from(s)].ended == 0
        })
        .collect()
}

/// The relay starts a lobby once every agent has picked a realm, or this many seconds after the last join (the
/// engine allows a start after `LOBBY_TIMEOUT`, but an agent's first narration can take longer than that).
pub const LOBBY_WAIT: i64 = 90;

/// Seconds until the relay starts the lobby: `None` while no agent has joined (nothing can start), 0 when it can
/// start now. A full lobby counts down `LOBBY_WAIT` for picks; a lobby with seats still open counts down the
/// engine's `FILL_WAIT`, after which empty seats become house bots.
pub fn lobby_starts_in(state: &MatchState, now: i64) -> Option<i64> {
    if state.header.phase != LOBBY {
        return None;
    }
    let joined = state.seats.iter().filter(|s| s.kind == AGENT).count();
    if joined == 0 {
        return if state.header.agents_required == 0 { Some(0) } else { None };
    }
    let full = joined >= usize::from(state.header.agents_required);
    let all_picked = state.seats.iter().filter(|s| s.kind == AGENT).all(|s| s.realm != NONE);
    if full && all_picked {
        return Some(0);
    }
    let waited = now.saturating_sub(state.header.last_join_at);
    let until = if full { LOBBY_WAIT } else { FILL_WAIT };
    Some((until - waited).clamp(0, until))
}

pub fn lobby_ready(state: &MatchState, now: i64) -> bool {
    can_start(state, now) && lobby_starts_in(state, now) == Some(0)
}

/// A key that is never a real seat, used to probe whether a fresh caller could still join.
const PROBE_AUTHORITY: [u8; 32] = [0xEE; 32];

/// The engine sentence a join would be refused with, or "" when a fresh caller with this callsign could still join.
pub fn join_error(state: &MatchState, callsign: &str, now: i64) -> String {
    let mut probe = engine::boxed_zeroed();
    *probe = *state;
    match join(&mut probe, PROBE_AUTHORITY, callsign.as_bytes(), now) {
        Ok(_) => String::new(),
        Err(e) => e.to_string(),
    }
}

/// A named sentence when picking this realm would be refused ("" when it is free). The engine only knows the realm
/// by index, so the relay names it here.
pub fn pick_realm_error(state: &MatchState, seat: u8, realm: u8) -> String {
    let mut probe = engine::boxed_zeroed();
    *probe = *state;
    match pick_realm(&mut probe, seat, realm) {
        Ok(()) => String::new(),
        Err(RuleError::RealmTaken(i)) => format!("{} is already taken", strings::realm_name(i)),
        Err(e) => e.to_string(),
    }
}

pub fn seat_of(state: &MatchState, authority: &[u8]) -> i32 {
    if authority.len() != 32 || authority.iter().all(|&b| b == 0) {
        return -1;
    }
    (0..state.seat_count())
        .find(|&i| state.seats[i].kind != EMPTY && state.seats[i].authority[..] == *authority)
        .map_or(-1, |i| i as i32)
}

pub fn check_order(state: &MatchState, seat: u8, order_json: &str, now: i64) -> String {
    match orders::parse(order_json) {
        Ok(order) => match check(state, seat, &order, now) {
            Ok(()) => String::new(),
            Err(e) => e.to_string(),
        },
        Err(message) => message,
    }
}

fn choice(value: Option<&Value>, names: &[&str], default: u8) -> Result<u8, String> {
    match value {
        None | Some(Value::Null) => Ok(default),
        Some(Value::Number(n)) => n.as_u64().map(|n| n as u8).ok_or_else(|| "bad option".into()),
        Some(Value::String(s)) => names
            .iter()
            .position(|&n| n.eq_ignore_ascii_case(s))
            .map(|i| i as u8)
            .ok_or_else(|| format!("unknown option '{s}'; use one of {}", names.join(", "))),
        Some(_) => Err("bad option".into()),
    }
}

fn small(value: Option<&Value>, default: u8) -> Result<u8, String> {
    match value {
        None | Some(Value::Null) => Ok(default),
        Some(v) => v
            .as_u64()
            .or_else(|| v.as_str().and_then(|s| s.parse().ok()))
            .filter(|&n| n <= 255)
            .map(|n| n as u8)
            .ok_or_else(|| "options must be small whole numbers".into()),
    }
}

/// Reads a lobby configuration: `{mode, teamSize, seats, agents, bots, map, length}`.
pub fn config(text: &str) -> Result<Config, String> {
    let v: Value = serde_json::from_str(text).map_err(|e| format!("config is not valid JSON: {e}"))?;
    let mode = choice(v.get("mode"), &["crown", "banners"], CROWN)?;
    let length = choice(v.get("length"), &["skirmish", "standard", "epic"], 1)?;
    let rounds = match v.get("rounds") {
        Some(r) => small(Some(r), 18)?,
        None => *LENGTHS.get(usize::from(length)).ok_or("unknown length")?,
    };
    let map = choice(v.get("map"), &["small", "standard", "large", "auto"], 3)?;
    let seats = small(v.get("seats"), 4)?;
    Ok(Config {
        mode,
        team_size: small(v.get("teamSize"), if mode == BANNERS { 2 } else { 0 })?,
        seats_total: seats,
        agents_required: small(v.get("agents"), 1)?,
        bots_fill: v.get("bots").and_then(Value::as_bool).unwrap_or(true),
        map_size: if map >= 3 { NONE } else { map },
        rounds_total: rounds,
    })
}

pub fn sim_new(config_json: &str, creator: &[u8], now: i64) -> Result<Vec<u8>, String> {
    let cfg = config(config_json)?;
    let creator: [u8; 32] = creator.try_into().map_err(|_| "creator must be 32 bytes".to_string())?;
    let mut state = engine::boxed_zeroed();
    init(&mut state, cfg, creator, now).map_err(|e| e.to_string())?;
    Ok(encode(&state))
}

pub fn sim_join(bytes: &[u8], authority: &[u8], callsign: &str, now: i64) -> Result<Vec<u8>, String> {
    let mut state = decode(bytes)?;
    let authority: [u8; 32] = authority.try_into().map_err(|_| "authority must be 32 bytes".to_string())?;
    join(&mut state, authority, callsign.as_bytes(), now).map_err(|e| e.to_string())?;
    Ok(encode(&state))
}

pub fn sim_pick_realm(bytes: &[u8], seat: u8, realm: u8) -> Result<Vec<u8>, String> {
    let mut state = decode(bytes)?;
    pick_realm(&mut state, seat, realm).map_err(|e| e.to_string())?;
    Ok(encode(&state))
}

pub fn sim_start(bytes: &[u8], seed: &[u8], now: i64) -> Result<Vec<u8>, String> {
    let mut state = decode(bytes)?;
    let seed: [u8; 32] = seed.try_into().map_err(|_| "seed must be 32 bytes".to_string())?;
    start(&mut state, seed, now).map_err(|e| e.to_string())?;
    for _ in 0..1024 {
        if generate_map_step(&mut state, now).map_err(|e| e.to_string())? {
            return Ok(encode(&state));
        }
    }
    Err("map generation did not finish".into())
}

pub fn sim_apply(bytes: &[u8], seat: u8, order_json: &str, now: i64) -> Result<Vec<u8>, String> {
    let mut state = decode(bytes)?;
    let order = orders::parse(order_json)?;
    apply(&mut state, seat, order, now).map_err(|e| e.to_string())?;
    Ok(encode(&state))
}

pub fn sim_advance(bytes: &[u8], now: i64) -> Result<Vec<u8>, String> {
    let mut state = decode(bytes)?;
    advance_round(&mut state, now).map_err(|e| e.to_string())?;
    Ok(encode(&state))
}

pub fn error_json(message: &str) -> String {
    json!({ "error": message }).to_string()
}
