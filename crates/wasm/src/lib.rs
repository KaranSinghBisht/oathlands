//! Oathlands WebAssembly API (`CONTRACT.md` §7). The bindings are thin: every function delegates to plain
//! Rust in the modules below, which are unit-tested natively.
#![forbid(unsafe_code)]

use wasm_bindgen::prelude::*;

pub mod actions;
pub mod agent;
pub mod events;
pub mod orders;
pub mod sim;
pub mod text;
pub mod world;

use text::decode;

fn view_or_error(bytes: &[u8], render: impl FnOnce(&engine::MatchState) -> String) -> String {
    match decode(bytes) {
        Ok(state) => render(&state),
        Err(message) => sim::error_json(&message),
    }
}

/// Native entry point for the agent view JSON.
pub fn agent_view_json(bytes: &[u8], seat: u8, now: i64, match_id: &str) -> String {
    view_or_error(bytes, |s| agent::agent_view(s, seat, now, match_id).to_string())
}

/// Native entry point for the world view JSON.
pub fn world_view_json(bytes: &[u8], now: i64, match_id: &str, program_id: &str) -> String {
    view_or_error(bytes, |s| world::world_view(s, now, match_id, program_id).to_string())
}

#[wasm_bindgen(js_name = agentView)]
pub fn agent_view(state: &[u8], seat: u8, now: i64, match_id: &str) -> String {
    agent_view_json(state, seat, now, match_id)
}

#[wasm_bindgen(js_name = worldView)]
pub fn world_view(state: &[u8], now: i64, match_id: &str, program_id: &str) -> String {
    world_view_json(state, now, match_id, program_id)
}

#[wasm_bindgen(js_name = parseAction)]
pub fn parse_action(state: &[u8], seat: u8, action: &str, params_json: &str) -> String {
    view_or_error(state, |s| actions::parse_action(s, seat, action, params_json).to_string())
}

#[wasm_bindgen(js_name = checkOrder)]
pub fn check_order(state: &[u8], seat: u8, order_json: &str, now: i64) -> String {
    match decode(state) {
        Ok(s) => sim::check_order(&s, seat, order_json, now),
        Err(message) => message,
    }
}

#[wasm_bindgen(js_name = botTurn)]
pub fn bot_turn(state: &[u8], seat: u8, now: i64) -> String {
    match decode(state) {
        Ok(s) => sim::bot_turn(&s, seat, now),
        Err(_) => "[{\"endTurn\":{}}]".into(),
    }
}

#[wasm_bindgen(js_name = pendingBots)]
pub fn pending_bots(state: &[u8]) -> Vec<u8> {
    decode(state).map(|s| sim::pending_bots(&s)).unwrap_or_default()
}

#[wasm_bindgen(js_name = seatOf)]
pub fn seat_of(state: &[u8], authority: &[u8]) -> i32 {
    decode(state).map_or(-1, |s| sim::seat_of(&s, authority))
}

#[wasm_bindgen]
pub fn phase(state: &[u8]) -> u8 {
    decode(state).map_or(u8::MAX, |s| s.header.phase)
}

#[wasm_bindgen(js_name = canStart)]
pub fn can_start(state: &[u8], now: i64) -> bool {
    decode(state).is_ok_and(|s| engine::can_start(&s, now))
}

#[wasm_bindgen(js_name = roundReady)]
pub fn round_ready(state: &[u8], now: i64) -> bool {
    decode(state).is_ok_and(|s| engine::round_ready(&s, now))
}

#[wasm_bindgen(js_name = moveCounter)]
pub fn move_counter(state: &[u8], seat: u8) -> u32 {
    decode(state).map_or(0, |s| s.realms.get(usize::from(seat)).map_or(0, |r| r.move_counter))
}

fn throw(result: Result<Vec<u8>, String>) -> Result<Vec<u8>, JsError> {
    result.map_err(|message| JsError::new(&message))
}

#[wasm_bindgen(js_name = simNew)]
pub fn sim_new(config_json: &str, creator: &[u8], now: i64) -> Result<Vec<u8>, JsError> {
    throw(sim::sim_new(config_json, creator, now))
}

#[wasm_bindgen(js_name = simJoin)]
pub fn sim_join(state: &[u8], authority: &[u8], callsign: &str, now: i64) -> Result<Vec<u8>, JsError> {
    throw(sim::sim_join(state, authority, callsign, now))
}

#[wasm_bindgen(js_name = simPickRealm)]
pub fn sim_pick_realm(state: &[u8], seat: u8, realm: u8) -> Result<Vec<u8>, JsError> {
    throw(sim::sim_pick_realm(state, seat, realm))
}

#[wasm_bindgen(js_name = simStart)]
pub fn sim_start(state: &[u8], seed: &[u8], now: i64) -> Result<Vec<u8>, JsError> {
    throw(sim::sim_start(state, seed, now))
}

#[wasm_bindgen(js_name = simApply)]
pub fn sim_apply(state: &[u8], seat: u8, order_json: &str, now: i64) -> Result<Vec<u8>, JsError> {
    throw(sim::sim_apply(state, seat, order_json, now))
}

#[wasm_bindgen(js_name = simAdvance)]
pub fn sim_advance(state: &[u8], now: i64) -> Result<Vec<u8>, JsError> {
    throw(sim::sim_advance(state, now))
}
