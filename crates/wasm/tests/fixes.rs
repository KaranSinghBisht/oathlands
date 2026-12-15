//! Regression tests for the view and parser defects in progress/audit-rust.md and progress/audit-web.md.
mod common;

use common::*;
use engine::data::*;
use engine::map::hex;
use engine::*;
use serde_json::{json, Value};

fn agent(state: &MatchState, seat: u8) -> Value {
    let text = wasm::agent_view_json(engine::bytes(state), seat, now(state), "m1");
    serde_json::from_str(&text).expect("agent view is JSON")
}

fn set_callsign(state: &mut MatchState, seat: usize, name: &str) {
    state.seats[seat].callsign = [0; 24];
    state.seats[seat].callsign[..name.len()].copy_from_slice(name.as_bytes());
}

fn target(state: &MatchState, viewer: u8, realm: &str) -> Value {
    let text = wasm::actions::parse_action(state, viewer, "declare_war", &json!({ "realm": realm }).to_string());
    let v: Value = serde_json::from_str(&text.to_string()).expect("JSON");
    v.get("order").map_or_else(|| v["error"].clone(), |o| o["declareWar"]["realmSeat"].clone())
}

#[test]
fn realm_names_and_seat_numbers_win_over_lookalike_callsigns() {
    let mut state = mid_game(4, NONE, 21, 2);
    let third = wasm::text::realm_of(&state, 3).to_string();
    set_callsign(&mut state, 0, "1");
    set_callsign(&mut state, 1, &third);
    assert_eq!(target(&state, 2, "1"), json!(1), "seat number 1, not the seat whose callsign is \"1\"");
    assert_eq!(target(&state, 0, &third), json!(3), "the realm, not the seat that took its name as a callsign");
    assert_eq!(target(&state, 0, &third.to_uppercase()), json!(3));
    set_callsign(&mut state, 2, "twin");
    set_callsign(&mut state, 3, "Twin");
    let ambiguous = target(&state, 0, "twin");
    assert!(ambiguous.as_str().unwrap_or_default().contains("more than one realm"), "{ambiguous}");
    set_callsign(&mut state, 3, "solo");
    assert_eq!(target(&state, 0, "SOLO"), json!(3));
    let absent = strings::REALM_NAMES.iter().find(|r| !(0..4).any(|s| wasm::text::realm_of(&state, s) == **r)).unwrap();
    set_callsign(&mut state, 2, absent);
    let missing = target(&state, 0, absent);
    assert!(missing.as_str().unwrap_or_default().contains("no realm"), "a realm name never matches a callsign: {missing}");
}

/// A forest tile two tiles from the viewer's land (in its Cartography sight), with no viewer army near it.
fn hidden_forest(state: &MatchState, viewer: u8) -> u16 {
    let cols = state.header.cols;
    let gap = |t: u16| {
        (0..state.tile_count() as u16)
            .filter(|&o| state.tiles[usize::from(o)].owner == viewer)
            .map(|o| hex::distance(cols, t, o))
            .min()
            .unwrap_or(u8::MAX)
    };
    let sight = engine::sight(state, viewer);
    (0..state.tile_count() as u16)
        .find(|&t| {
            gap(t) == 2
                && sight.contains(t)
                && state.tiles[usize::from(t)].owner == NONE
                && !state.armies.iter().any(|a| a.owner != NONE && hex::distance(cols, a.tile, t) <= 1)
        })
        .expect("a tile two steps out")
}

#[test]
fn a_march_hidden_in_the_forest_leaves_no_line_in_the_chronicle() {
    let mut state = new_match(4, NONE, 3);
    let (mover, viewer) = (0u8, 1u8);
    state.seats[usize::from(mover)].realm = REALM_2;
    state.seats[usize::from(viewer)].realm = REALM_5;
    state.realms[usize::from(viewer)].techs[LORE_TRACK] = 2;
    state.stances[0][1].kind = PEACE;
    state.stances[1][0].kind = PEACE;
    let tile = hidden_forest(&state, viewer);
    state.tiles[usize::from(tile)].terrain = FOREST;
    let slot = state.armies.iter().position(|a| a.owner == mover).unwrap();
    state.armies[slot].tile = tile;
    assert!(engine::is_concealed(&state, slot as u8, viewer));
    let seq = state.header.event_seq + 1;
    state.chronicle[(seq as usize - 1) % CHRONICLE_LEN] =
        Event { seq, round: state.header.round, seat: mover, kind: event::MOVED, other: NONE, tile, a: 0 };
    state.header.event_seq = seq;
    let line = |state: &MatchState| {
        agent(state, viewer)["chronicle"].as_array().unwrap().iter().any(|l| l.as_str().unwrap_or("").contains(&bots::names::tile_id(state.header.cols, tile)))
    };
    assert!(!line(&state), "the concealed march is hidden");
    state.tiles[usize::from(tile)].terrain = PLAINS;
    assert!(line(&state), "the same march in the open is reported");
}

#[test]
fn the_winner_ranks_first_whatever_its_renown() {
    let mut state = new_match(3, NONE, 5);
    play(&mut state, 30);
    assert_eq!(state.header.phase, FINISHED);
    let lowest = (0..3u8).min_by_key(|&s| (engine::renown(&state, s), std::cmp::Reverse(s))).unwrap();
    state.header.winner_seat = lowest;
    let v = agent(&state, lowest);
    assert_eq!(v["you"]["outcome"], "victory");
    assert_eq!(v["you"]["rank"], 1);
    let row = v["realms"].as_array().unwrap().iter().find(|r| r["seat"] == lowest).unwrap().clone();
    assert_eq!(row["rank"], 1);
    let ranks: Vec<u64> = v["realms"].as_array().unwrap().iter().map(|r| r["rank"].as_u64().unwrap()).collect();
    assert_eq!(ranks.iter().filter(|&&r| r == 1).count(), 1);
    let world: Value = serde_json::from_str(&wasm::world_view_json(engine::bytes(&state), now(&state), "m1", "P1")).unwrap();
    let ranked = world["realms"].as_array().unwrap().iter().find(|r| r["seat"] == lowest).unwrap().clone();
    assert_eq!(ranked["rank"], 1);
}

#[test]
fn the_lobby_shows_its_options_and_waits_for_picks_or_ninety_seconds() {
    let mut state = engine::boxed_zeroed();
    let cfg = Config { mode: BANNERS, team_size: 2, seats_total: 4, agents_required: 1, bots_fill: true, map_size: NONE, rounds_total: 12 };
    init(&mut state, cfg, [1; 32], NOW).expect("init");
    let lobby = |state: &MatchState, at: i64| {
        let v: Value = serde_json::from_str(&wasm::agent_view_json(engine::bytes(state), 0, at, "m1")).unwrap();
        v["lobby"].clone()
    };
    join(&mut state, [2; 32], b"a", NOW).expect("join");
    let shown = lobby(&state, NOW + 30);
    assert_eq!(shown["seats"], 4);
    assert_eq!(shown["teamSize"], 2);
    assert_eq!(shown["bots"], true);
    assert_eq!(shown["map"], "standard");
    assert_eq!(shown["startsInSeconds"], 60);
    assert!(can_start(&state, NOW + LOBBY_TIMEOUT), "the engine would allow a start");
    assert!(!wasm::lobby_ready(engine::bytes(&state), NOW + 30), "the relay waits for the pick");
    assert!(wasm::lobby_ready(engine::bytes(&state), NOW + 90));
    pick_realm(&mut state, 0, 3).expect("pick");
    assert_eq!(lobby(&state, NOW + 1)["startsInSeconds"], 0);
    assert!(wasm::lobby_ready(engine::bytes(&state), NOW + 1));
}

#[test]
fn an_abdicated_key_signs_for_no_seat() {
    let mut state = mid_game(4, NONE, 21, 2);
    assert_eq!(wasm::signer_seat(engine::bytes(&state), &[7; 32]), 0);
    state.seats[0].status = ABDICATED;
    state.seats[0].kind = BOT;
    assert_eq!(wasm::signer_seat(engine::bytes(&state), &[7; 32]), -1);
    assert_eq!(wasm::seat_of(engine::bytes(&state), &[7; 32]), 0, "the agent can still read its final view");
}

#[test]
fn the_agent_view_reports_seating_open_only_in_the_lobby_with_a_free_seat() {
    let mut state = engine::boxed_zeroed();
    let cfg = Config { mode: CROWN, team_size: 0, seats_total: 4, agents_required: 2, bots_fill: true, map_size: NONE, rounds_total: 12 };
    init(&mut state, cfg, [1; 32], NOW).unwrap();
    join(&mut state, [2; 32], b"a", NOW).unwrap();
    assert_eq!(agent(&state, 0)["seating"], "open", "one of two seats free");
    join(&mut state, [3; 32], b"b", NOW).unwrap();
    assert_eq!(agent(&state, 0)["seating"], "closed", "the lobby is full");
    pick_realm(&mut state, 0, 3).unwrap();
    pick_realm(&mut state, 1, 4).unwrap();
    start(&mut state, [5; 32], NOW + 1).unwrap();
    assert_eq!(agent(&state, 0)["seating"], "closed", "generating is not joinable");
}

#[test]
fn a_lobby_that_is_not_full_counts_down_the_fill_wait() {
    let mut state = engine::boxed_zeroed();
    let cfg = Config { mode: CROWN, team_size: 0, seats_total: 4, agents_required: 2, bots_fill: true, map_size: NONE, rounds_total: 12 };
    init(&mut state, cfg, [1; 32], NOW).unwrap();
    join(&mut state, [2; 32], b"a", NOW).unwrap();
    let at = |state: &MatchState, t: i64| {
        let v: Value = serde_json::from_str(&wasm::agent_view_json(engine::bytes(state), 0, t, "m1")).unwrap();
        v["lobby"]["startsInSeconds"].as_i64()
    };
    assert_eq!(at(&state, NOW), Some(180), "one of two agents: the 180-second fill wait");
    assert_eq!(at(&state, NOW + 120), Some(60));
    assert_eq!(wasm::sim::lobby_starts_in(&state, NOW + 180), Some(0));
    assert!(!wasm::lobby_ready(engine::bytes(&state), NOW + 120));
    assert!(wasm::lobby_ready(engine::bytes(&state), NOW + 180));
}

#[test]
fn a_pick_of_a_taken_realm_names_the_realm() {
    let mut state = engine::boxed_zeroed();
    let cfg = Config { mode: CROWN, team_size: 0, seats_total: 4, agents_required: 2, bots_fill: true, map_size: NONE, rounds_total: 12 };
    init(&mut state, cfg, [1; 32], NOW).unwrap();
    join(&mut state, [2; 32], b"a", NOW).unwrap();
    join(&mut state, [3; 32], b"b", NOW).unwrap();
    pick_realm(&mut state, 0, 0).unwrap();
    assert_eq!(wasm::sim::pick_realm_error(&state, 1, 0), "Aurevane is already taken");
    assert_eq!(wasm::sim::pick_realm_error(&state, 1, 1), "", "Dunmarrow is still free");
}

#[test]
fn a_built_sentence_puts_an_before_a_vowel() {
    let state = new_match(2, NONE, 9);
    let seat = 0u8;
    let tile = state.cities[0].tile;
    let text = |what: u8| {
        let e = Event { seq: 1, round: state.header.round, seat, kind: event::BUILT, other: NONE, tile, a: u16::from(what) };
        wasm::events::sentence(&state, &e, NONE)
    };
    assert!(text(ACADEMY).contains("built an academy"), "{}", text(ACADEMY));
    assert!(text(FARM).contains("built a farm"), "{}", text(FARM));
    assert!(text(MARKET).contains("built a market"), "{}", text(MARKET));
}

#[test]
fn a_version_two_log_is_reported_as_earlier_rules() {
    assert_eq!(wasm::rules_version(), 3);
    let cfg = Config { mode: CROWN, team_size: 0, seats_total: 4, agents_required: 1, bots_fill: true, map_size: NONE, rounds_total: 12 };
    let create = wasm::memo::Step::Create { cfg, creator: [1; 32], rules: 2 };
    let memo = wasm::memo::encode(&wasm::memo::Memo { nonce: 0, steps: vec![create] }).unwrap();
    assert_eq!(wasm::replay::memo_rules(&memo), Some(2));
    let sentence = wasm::replay::outdated(2);
    assert!(sentence.contains("earlier rules") && sentence.contains("version 3"), "{sentence}");
}

#[test]
fn the_budget_left_this_round_is_spelled_out() {
    let mut state = mid_game(4, NONE, 21, 2);
    state.realms[0].council_used = 0;
    state.realms[0].ended = 0;
    let v = agent(&state, 0);
    assert_eq!(v["you"]["councilLeft"], 1);
    assert_eq!(v["you"]["turnEnded"], false);
    assert!(v["council"]["note"].is_null());
    state.realms[0].council_used = 1;
    state.realms[0].ended = 1;
    let v = agent(&state, 0);
    assert_eq!(v["you"]["councilLeft"], 0);
    assert_eq!(v["you"]["turnEnded"], true);
    assert_eq!(v["council"]["usedThisRound"], true);
    let research = v["council"]["research"].as_array().unwrap();
    assert!(!research.is_empty(), "the costs stay listed once the Council action is used");
    assert!(research.iter().all(|t| t["affordable"] == false));
    assert!(v["council"]["note"].as_str().unwrap().contains("used this round's Council action"));
}
