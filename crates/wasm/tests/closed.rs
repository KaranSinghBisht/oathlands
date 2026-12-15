//! What the agent view hides: treaties between realms the seat has not both met (spectators still see them all), and,
//! once the seat can no longer act, every option and note that would suggest a further action.
mod common;

use common::*;
use engine::data::*;
use engine::*;
use serde_json::Value;

fn agent(state: &MatchState, seat: u8) -> Value {
    serde_json::from_str(&wasm::agent_view_json(engine::bytes(state), seat, now(state), "m1")).expect("agent view")
}

fn set(state: &mut MatchState, a: usize, b: usize, kind: u8) {
    for (x, y) in [(a, b), (b, a)] {
        state.stances[x][y].kind = kind;
        state.stances[x][y].ends_round = 0;
    }
}

/// The pairs `treaties` lists for a seat, as realm names in seat order.
fn pairs(state: &MatchState, seat: u8) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = agent(state, seat)["treaties"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| (t["a"].as_str().unwrap().to_string(), t["b"].as_str().unwrap().to_string()))
        .collect();
    out.sort();
    out
}

fn pair(state: &MatchState, a: u8, b: u8) -> (String, String) {
    let (x, y) = (wasm::text::realm_of(state, a).to_string(), wasm::text::realm_of(state, b).to_string());
    if a < b { (x, y) } else { (y, x) }
}

#[test]
fn treaties_show_only_the_seats_own_and_those_between_realms_it_has_met() {
    let mut state = mid_game(4, NONE, 21, 2);
    state.seats[0].realm = REALM_3;
    state.realms[0].wonder_mask = 0;
    for a in 0..4 {
        for b in 0..4 {
            state.stances[a][b].kind = UNMET;
        }
    }
    set(&mut state, 2, 3, ALLIANCE);
    assert!(pairs(&state, 0).is_empty(), "an alliance between two realms the seat has not met");
    set(&mut state, 0, 2, PEACE);
    assert!(pairs(&state, 0).is_empty(), "the seat has met only one of the two");
    set(&mut state, 0, 3, PEACE);
    assert_eq!(pairs(&state, 0), [pair(&state, 2, 3)], "both met: the alliance is known");
    set(&mut state, 0, 1, TRUCE);
    assert_eq!(pairs(&state, 0), [pair(&state, 0, 1), pair(&state, 2, 3)], "its own truce");
    assert_eq!(pairs(&state, 1), [pair(&state, 0, 1)], "seat 1 has met only seat 0");
    let world: Value = serde_json::from_str(&wasm::world_view_json(engine::bytes(&state), now(&state), "m1", "P1")).unwrap();
    let listed: Vec<(u64, u64)> = world["stances"].as_array().unwrap().iter().map(|s| (s["a"].as_u64().unwrap(), s["b"].as_u64().unwrap())).collect();
    assert!(listed.contains(&(2, 3)) && listed.contains(&(0, 1)), "spectators see every treaty: {listed:?}");
    state.realms[1].wonder_mask = 1 << LIBRARY;
    assert_eq!(pairs(&state, 1), [pair(&state, 0, 1), pair(&state, 2, 3)], "the Lantern Library sees every treaty");
}

/// Every string in the view outside the chronicle (which is history).
fn texts(v: &Value, key: &str, out: &mut Vec<(String, String)>) {
    match v {
        Value::String(s) if key != "chronicle" => out.push((key.to_string(), s.clone())),
        Value::Array(items) => items.iter().for_each(|i| texts(i, key, out)),
        Value::Object(map) if key != "chronicle" => map.iter().for_each(|(k, x)| texts(x, k, out)),
        _ => {}
    }
}

fn nothing_to_do(v: &Value, label: &str) {
    assert!(v["council"].is_null(), "{label}: {}", v["council"]);
    assert_eq!(v["counsel"]["plan"], Value::Array(vec![]), "{label}");
    assert_eq!(v["counsel"]["decisions"], Value::Array(vec![]), "{label}");
    assert_eq!(v["counsel"]["notes"], Value::Array(vec![]), "{label}");
    for city in v["cities"].as_array().unwrap() {
        assert!(city["canRecruit"] == Value::Array(vec![]) && city["canBuild"] == Value::Array(vec![]), "{label}: {city}");
        assert!(city["canUpgrade"].is_null() && city.get("cannotRecruit").is_none() && city.get("cannotBuild").is_none(), "{label}");
    }
    for army in v["armies"].as_array().unwrap() {
        assert_eq!(army["moves"], Value::Array(vec![]), "{label}");
        assert!(army["canFoundCity"] == false && army.get("cannotFound").is_none() && army.get("attrition").is_none(), "{label}: {army}");
    }
    let mut all = Vec::new();
    texts(v, "", &mut all);
    for (key, text) in all {
        let lower = text.to_lowercase();
        for hint in ["next round", "next turn", "round turns", "orders left", "council action"] {
            assert!(!lower.contains(hint), "{label}: {key} = {text:?} suggests a further action");
        }
    }
}

#[test]
fn a_finished_view_suggests_no_further_action() {
    let mut state = new_match(3, NONE, 5);
    play(&mut state, 30);
    assert_eq!(state.header.phase, FINISHED);
    state.realms[0].council_used = 1;
    let army = state.armies.iter().position(|a| a.owner == 0 && a.units.iter().any(|&u| u > 0));
    if let Some(id) = army {
        state.armies[id].tile = state.tiles[..state.tile_count()].iter().position(|t| t.terrain == WASTES && t.owner == NONE).unwrap_or(0) as u16;
    }
    for seat in 0..3u8 {
        nothing_to_do(&agent(&state, seat), &format!("finished, seat {seat}"));
    }
}

#[test]
fn a_seat_handed_to_a_steward_gets_no_options_while_the_match_runs_on() {
    let mut state = mid_game(4, NONE, 21, 3);
    let at = now(&state);
    apply(&mut state, 0, Order::Abdicate, at).expect("abdicate");
    state.realms[0].council_used = 1;
    assert_eq!(state.header.phase, PLAYING);
    nothing_to_do(&agent(&state, 0), "stewarded");
    let live = agent(&state, 1);
    assert!(!live["council"].is_null() && !live["counsel"]["plan"].as_array().unwrap().is_empty(), "a seat still playing keeps its options");
}
