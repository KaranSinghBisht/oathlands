//! Oathlands WebAssembly API (`CONTRACT.md` §7). The bindings are thin: every function delegates to plain
//! Rust in the modules below, which are unit-tested natively.
#![forbid(unsafe_code)]

use wasm_bindgen::prelude::*;

pub mod actions;
pub mod agent;
pub mod events;
pub mod memo;
pub mod orders;
pub mod replay;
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

/// The engine sentence a join would be refused with, or "" when a fresh caller with this callsign could still join.
#[wasm_bindgen(js_name = joinError)]
pub fn join_error(state: &[u8], callsign: &str, now: i64) -> String {
    decode(state).map_or_else(|message| message, |s| sim::join_error(&s, callsign, now))
}

/// A named sentence when picking this realm would be refused ("" when it is free).
#[wasm_bindgen(js_name = pickRealmError)]
pub fn pick_realm_error(state: &[u8], seat: u8, realm: u8) -> String {
    decode(state).map_or(String::new(), |s| sim::pick_realm_error(&s, seat, realm))
}

/// The seat this key may sign orders for directly, or -1 (an abdicated seat answers only to the steward).
#[wasm_bindgen(js_name = signerSeat)]
pub fn signer_seat(state: &[u8], authority: &[u8]) -> i32 {
    let Ok(key) = <[u8; 32]>::try_from(authority) else { return -1 };
    decode(state).ok().and_then(|s| engine::signer_seat(&s, &key)).map_or(-1, i32::from)
}

/// Whether the relay should start this lobby now (`sim::LOBBY_WAIT`).
#[wasm_bindgen(js_name = lobbyReady)]
pub fn lobby_ready(state: &[u8], now: i64) -> bool {
    decode(state).is_ok_and(|s| sim::lobby_ready(&s, now))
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

#[wasm_bindgen(js_name = eventSeq)]
pub fn event_seq(state: &[u8]) -> u32 {
    decode(state).map_or(0, |s| s.header.event_seq)
}

/// `{"nonce": n, "steps": [...]}` to an `oath1:` memo; throws on a step the log cannot describe.
#[wasm_bindgen(js_name = memoEncode)]
pub fn memo_encode(steps_json: &str) -> Result<String, JsError> {
    memo::encode_json(steps_json).map_err(|message| JsError::new(&message))
}

/// An `oath1:` memo to `{"nonce": n, "steps": [...]}`, or `{"error": "…"}`.
#[wasm_bindgen(js_name = memoDecode)]
pub fn memo_decode(memo: &str) -> String {
    memo::decode_json(memo)
}

/// The rules version of this build (`engine::RULES_VERSION`). A replay log recorded under another version is refused.
#[wasm_bindgen(js_name = rulesVersion)]
pub fn rules_version() -> u8 {
    engine::RULES_VERSION
}

/// The rules version a memo's create step records (1 for logs from before versions were recorded), or 0 when the
/// memo does not create a match.
#[wasm_bindgen(js_name = memoRulesVersion)]
pub fn memo_rules_version(memo: &str) -> u8 {
    replay::memo_rules(memo).unwrap_or(0)
}

/// The sentence a replay shows for a log recorded under rules version `rules`.
#[wasm_bindgen(js_name = outdatedRules)]
pub fn outdated_rules(rules: u8) -> String {
    replay::outdated(rules)
}

/// The state after one replayed step, and the sequence number of the event the program published for it.
#[wasm_bindgen]
pub struct ReplayStep {
    state: Vec<u8>,
    seq: u32,
}

#[wasm_bindgen]
impl ReplayStep {
    #[wasm_bindgen(getter)]
    pub fn state(&self) -> Vec<u8> {
        self.state.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn seq(&self) -> u32 {
        self.seq
    }
}

/// Applies step `index` of a memo. `state` is empty before the match exists; `seed` is empty or 32 bytes.
#[wasm_bindgen(js_name = replayStep)]
pub fn replay_step(state: &[u8], memo: &str, index: u32, now: i64, seed: &[u8]) -> Result<ReplayStep, JsError> {
    replay::replay_step(state, memo, index as usize, now, seed)
        .map(|(state, seq)| ReplayStep { state, seq })
        .map_err(|message| JsError::new(&message))
}

/// Applies every step of a memo, all or none, as the transaction did.
#[wasm_bindgen(js_name = replayApply)]
pub fn replay_apply(state: &[u8], memo: &str, now: i64, seed: &[u8]) -> Result<Vec<u8>, JsError> {
    throw(replay::replay_apply(state, memo, now, seed))
}
