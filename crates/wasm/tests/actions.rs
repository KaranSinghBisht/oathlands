//! parseAction round trips, fuzzing, bot turns and the local simulation helpers.
mod common;

use common::*;
use engine::data::*;
use engine::*;
use serde_json::{json, Value};

fn parse(state: &MatchState, seat: u8, action: &str, params: Value) -> Value {
    let text = wasm::actions::parse_action(state, seat, action, &params.to_string()).to_string();
    serde_json::from_str(&text).expect("JSON")
}

fn order_of(v: &Value) -> Order {
    assert!(v.get("error").is_none(), "{v}");
    wasm::orders::from_json(&v["order"]).expect("order")
}

#[test]
fn every_action_round_trips() {
    let state = mid_game(4, NONE, 21, 5);
    let seat = 0u8;
    let army = (0..MAX_ARMIES).find(|&a| state.armies[a].owner == seat).expect("army") as u8;
    let city = (0..MAX_CITIES).find(|&c| state.cities[c].owner == seat).expect("city") as u8;
    let tile = state.armies[usize::from(army)].tile;
    let id = bots::names::tile_id(state.header.cols, tile);
    let other = 1u8;
    let other_name = wasm::text::realm_of(&state, other);
    let city_name = bots::names::city_name(&state, city);
    let cases: Vec<(&str, Value, Order)> = vec![
        ("move", json!({"army": army.to_string(), "to": id, "share": "half"}), Order::Move { army, to: tile, half: true }),
        ("move", json!({"army": army.to_string(), "to": id.to_lowercase(), "share": "all"}), Order::Move { army, to: tile, half: false }),
        ("recruit", json!({"city": city.to_string(), "unit": "riders", "count": "3"}), Order::Recruit { city, unit: 2, count: 3 }),
        ("recruit", json!({"city": city_name, "unit": "spears", "count": "1"}), Order::Recruit { city, unit: 0, count: 1 }),
        ("build", json!({"tile": id, "what": "lumber_camp"}), Order::Build { tile, what: LUMBER }),
        ("build", json!({"tile": id, "what": "walls"}), Order::Build { tile, what: WALLS }),
        ("found_city", json!({"army": army.to_string()}), Order::FoundCity { army }),
        ("upgrade_city", json!({"city": city.to_string()}), Order::UpgradeCity { city }),
        ("research", json!({"track": "lore"}), Order::Research { track: 3 }),
        ("research", json!({"tech": "logistics"}), Order::Research { track: 0 }),
        ("advance_age", json!({}), Order::AdvanceAge),
        ("propose_treaty", json!({"realm": other_name, "kind": "truce", "rounds": "8"}), Order::ProposeTreaty { realm_seat: other, kind: TRUCE, rounds: 8 }),
        ("propose_treaty", json!({"realm": "1", "kind": "alliance"}), Order::ProposeTreaty { realm_seat: other, kind: ALLIANCE, rounds: 0 }),
        ("answer_treaty", json!({"realm": other_name, "answer": "accept"}), Order::AnswerTreaty { realm_seat: other, accept: true }),
        ("answer_treaty", json!({"realm": other_name, "answer": "refuse"}), Order::AnswerTreaty { realm_seat: other, accept: false }),
        ("declare_war", json!({"realm": other_name.to_uppercase()}), Order::DeclareWar { realm_seat: other }),
        ("renounce_alliance", json!({"realm": other_name}), Order::RenounceAlliance { realm_seat: other }),
        ("send_tribute", json!({"realm": other_name, "resource": "gold", "amount": "5"}), Order::SendTribute { realm_seat: other, resource: 3, amount: 5 }),
        ("trade", json!({"give": "timber", "get": "grain", "amount": "4"}), Order::Trade { give: 1, get: 0, amount: 4 }),
        ("end_turn", json!({}), Order::EndTurn),
        ("abdicate", json!({}), Order::Abdicate),
    ];
    for (action, params, expected) in cases {
        let v = parse(&state, seat, action, params.clone());
        assert_eq!(order_of(&v), expected, "{action} {params}");
    }
    assert_eq!(parse(&state, seat, "pick_realm", json!({"realm": "Halloway"})), json!({"pickRealm": 6}));
    assert_eq!(parse(&state, seat, "wait", json!({})), json!({"wait": true}));
}

#[test]
fn malformed_actions_get_friendly_errors() {
    let state = mid_game(4, NONE, 22, 3);
    let army = (0..MAX_ARMIES).find(|&a| state.armies[a].owner == 0).expect("army").to_string();
    let cases = [
        ("move", json!({"army": army, "to": "Z99"}), "unknown tile 'Z99'"),
        ("move", json!({"army": "47", "to": "A1"}), "you have no army 47"),
        ("recruit", json!({"city": "0", "unit": "dragons", "count": "2"}), "unknown unit"),
        ("research", json!({"track": "magic"}), "unknown track"),
        ("propose_treaty", json!({"realm": "Nowhere", "kind": "truce"}), "no realm 'Nowhere'"),
        ("fly", json!({}), "unknown action 'fly'"),
    ];
    for (action, params, needle) in cases {
        let v = parse(&state, 0, action, params);
        let message = v["error"].as_str().unwrap_or_default();
        assert!(message.contains(needle), "{action}: {message}");
    }
}

/// A small deterministic generator for fuzz inputs.
struct Lcg(u64);

impl Lcg {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
        self.0 >> 33
    }

    fn text(&mut self, alphabet: &[&str]) -> String {
        (0..self.next() % 5).map(|_| alphabet[self.next() as usize % alphabet.len()]).collect()
    }
}

#[test]
fn parse_action_never_panics() {
    let state = mid_game(4, NONE, 23, 4);
    let pieces = ["move", "army", "to", "\"", "{", "}", ":", ",", "1", "H7", "é", "-", "999999", "null", "[", "]", "half", " ", "realm", "\\u0000", "9e99"];
    let mut rng = Lcg(42);
    for i in 0..20_000 {
        let action = if i % 3 == 0 { wasm::actions::ACTIONS[i % wasm::actions::ACTIONS.len()].to_string() } else { rng.text(&pieces) };
        let params = rng.text(&pieces);
        let seat = (rng.next() % 10) as u8;
        let out = wasm::parse_action(engine::bytes(&state), seat, &action, &params);
        assert!(serde_json::from_str::<Value>(&out).is_ok());
    }
    assert!(wasm::parse_action(&[1, 2, 3], 0, "move", "{}").contains("error"));
}

#[test]
fn bot_turns_parse_back_to_legal_orders() {
    for seed in 0..4u32 {
        let mut state = mid_game(5, NONE, seed + 60, 6);
        let now = state.header.round_started_at;
        for seat in 0..5u8 {
            if !state.is_living(seat) || state.realms[usize::from(seat)].ended != 0 {
                continue;
            }
            let text = wasm::bot_turn(engine::bytes(&state), seat, now);
            let list: Vec<Value> = serde_json::from_str(&text).expect("array");
            assert_eq!(list.last(), Some(&json!({"endTurn": {}})));
            for item in list {
                let order = wasm::orders::from_json(&item).expect("order");
                assert_eq!(check(&state, seat, &order, now), Ok(()), "{item}");
                apply(&mut state, seat, order, now).expect("apply");
            }
        }
    }
}

#[test]
fn local_simulation_plays_a_match() {
    let now = 100i64;
    let mut bytes = wasm::sim::sim_new(r#"{"mode":"crown","seats":3,"agents":2,"length":"skirmish"}"#, &[1; 32], now).expect("new");
    bytes = wasm::sim::sim_join(&bytes, &[2; 32], "alpha", now).expect("join");
    bytes = wasm::sim::sim_join(&bytes, &[3; 32], "beta", now).expect("join");
    assert_eq!(wasm::seat_of(&bytes, &[3; 32]), 1);
    assert_eq!(wasm::seat_of(&bytes, &[4; 32]), -1);
    bytes = wasm::sim::sim_pick_realm(&bytes, 0, 4).expect("pick");
    assert!(wasm::can_start(&bytes, now + 30));
    bytes = wasm::sim::sim_start(&bytes, &[5; 32], now + 30).expect("start");
    assert_eq!(wasm::phase(&bytes), PLAYING);
    for _ in 0..40 {
        if wasm::phase(&bytes) != PLAYING {
            break;
        }
        let state = wasm::text::decode(&bytes).expect("decode");
        let t = state.header.round_started_at;
        for seat in 0..3u8 {
            let list: Vec<Value> = serde_json::from_str(&wasm::bot_turn(&bytes, seat, t)).expect("list");
            for item in list {
                if let Ok(next) = wasm::sim::sim_apply(&bytes, seat, &item.to_string(), t) {
                    bytes = next;
                }
            }
        }
        if wasm::round_ready(&bytes, t) {
            bytes = wasm::sim::sim_advance(&bytes, t).expect("advance");
        }
    }
    assert_eq!(wasm::phase(&bytes), FINISHED);
    assert!(wasm::sim::sim_apply(&bytes, 0, r#"{"endTurn":{}}"#, now).is_err());
}
