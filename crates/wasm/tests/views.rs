//! Agent and world views: frozen field names, fog, legal moves, size budget.
mod common;

use common::*;
use engine::sight::terrain_known;
use engine::*;
use serde_json::Value;

fn agent(state: &MatchState, seat: u8) -> Value {
    let text = wasm::agent_view_json(engine::bytes(state), seat, now(state), "m1");
    serde_json::from_str(&text).expect("agent view is JSON")
}

fn keys(v: &Value) -> Vec<String> {
    v.as_object().expect("object").keys().cloned().collect()
}

fn first<'a>(v: &'a Value, list: &str) -> Option<&'a Value> {
    v[list].as_array().and_then(|a| a.first())
}

#[test]
fn agent_view_field_names_are_frozen() {
    let state = mid_game(6, NONE, 11, 8);
    let v = agent(&state, 0);
    let top = [
        "matchId", "phase", "seating", "mode", "round", "roundsTotal", "roundEndsInSeconds", "moveNumber", "you", "cities",
        "armies", "council", "realms", "offers", "treaties", "sightings", "opportunities", "map", "chronicle",
        "counsel", "error",
    ];
    let mut expected: Vec<String> = top.iter().map(|s| s.to_string()).collect();
    if state.seats[0].realm == engine::data::REALM_7 {
        expected.push("capitals".into());
    }
    assert_eq!(keys(&v), expected);
    let you = [
        "seat", "callsign", "realm", "status", "outcome", "age", "ordersLeft", "councilLeft", "councilUsed",
        "diplomacyLeft", "turnEnded", "stock", "income", "renown", "rank", "oathsBroken", "shakenRounds", "caps",
        "powers",
    ];
    assert_eq!(keys(&v["you"]), you);
    assert_eq!(keys(&v["you"]["caps"]), ["cities", "armies", "armySize"]);
    let city = first(&v, "cities").expect("a city");
    let city_keys = ["id", "name", "tile", "level", "capital", "walls", "garrison", "undefended", "canRecruit", "canBuild", "canUpgrade"];
    assert!(keys(city).starts_with(&city_keys.map(String::from)), "{:?}", keys(city));
    let extra: Vec<String> = keys(city).split_off(city_keys.len());
    assert!(extra.iter().all(|k| k == "cannotRecruit" || k == "cannotBuild"), "{extra:?}");
    let army = first(&v, "armies").expect("an army");
    let army_keys = ["id", "tile", "inCity", "units", "supplied", "canFoundCity", "moves"];
    assert!(keys(army).starts_with(&army_keys.map(String::from)), "{:?}", keys(army));
    let extra: Vec<String> = keys(army).split_off(army_keys.len());
    assert!(extra.iter().all(|k| k == "cannotFound" || k == "attrition"), "{extra:?}");
    assert_eq!(army["canFoundCity"] == false, army.get("cannotFound").is_some(), "{army}");
    assert_eq!(keys(&army["units"]), ["spears", "archers", "riders"]);
    let realm = first(&v, "realms").expect("a realm");
    let row = [
        "seat", "callsign", "realm", "isYou", "met", "stance", "treatyEndsRound", "renown", "rank", "age", "cities",
        "oathsBroken", "finished", "turnEnded", "team", "steward",
    ];
    assert!(keys(realm).starts_with(&row.map(String::from)));
    assert_eq!(keys(&v["council"]), ["research", "nextAge", "note", "usedThisRound"]);
    assert_eq!(keys(&v["counsel"]), ["plan", "decisions", "notes"]);
    let step = first(&v["counsel"], "plan").expect("a plan entry");
    assert!(keys(step).starts_with(&["action".to_string(), "params".to_string(), "because".to_string()]));
    assert_eq!(v["phase"], "playing");
    assert_eq!(v["you"]["status"], "alive");
    assert!(v["error"].is_null());
}

#[test]
fn world_view_field_names_are_frozen() {
    let state = mid_game(4, NONE, 3, 6);
    let text = wasm::world_view_json(engine::bytes(&state), now(&state), "m1", "P1");
    let v: Value = serde_json::from_str(&text).expect("JSON");
    let top = [
        "matchId", "programId", "phase", "mode", "round", "roundsTotal", "roundEndsInSeconds", "map", "tiles", "cities", "armies",
        "realms", "stances", "offers", "events", "winner", "winnerTeam", "victory", "recentSignatures",
    ];
    assert_eq!(keys(&v), top);
    let tile = first(&v, "tiles").expect("tile");
    assert_eq!(keys(tile), ["id", "col", "row", "terrain", "owner", "city", "improvement", "feature", "exploredBy"]);
    assert_eq!(tile["id"], "A1");
    let event = first(&v, "events").expect("event");
    assert_eq!(keys(event), ["seq", "round", "seat", "kind", "tile", "other", "text", "why", "signature"]);
    let realm = first(&v, "realms").expect("realm");
    for key in ["seat", "callsign", "realm", "epithet", "color", "kind", "status", "team", "age", "renown", "rank", "turnEnded", "steward"] {
        assert!(realm.get(key).is_some(), "{key}");
    }
}

/// Every tile ID that appears in the view, with the key it sits under and the move kind if any.
fn tile_refs(v: &Value, kind: Option<&str>, out: &mut Vec<(String, String, Option<String>)>) {
    match v {
        Value::Object(map) => {
            let here = map.get("kind").and_then(Value::as_str).map(String::from);
            for (k, child) in map {
                if let (Value::String(s), "tile" | "to") = (child, k.as_str()) {
                    out.push((s.clone(), k.clone(), here.clone().or(kind.map(String::from))));
                } else {
                    tile_refs(child, here.as_deref().or(kind), out);
                }
            }
        }
        Value::Array(items) => items.iter().for_each(|i| tile_refs(i, kind, out)),
        _ => {}
    }
}

#[test]
fn agent_view_respects_fog() {
    for seed in 0..6u32 {
        let state = mid_game(8, NONE, seed * 7 + 1, 4 + (seed % 5) as u8);
        for seat in 0..8u8 {
            if !state.is_living(seat) {
                continue;
            }
            let v = agent(&state, seat);
            let sight = engine::sight(&state, seat);
            let mut refs = Vec::new();
            let mut rest = v.clone();
            let opportunities = rest["opportunities"].take();
            // The plan may explore; tests/counsel.rs holds it to the fog.
            rest["counsel"].take();
            tile_refs(&rest, None, &mut refs);
            for o in opportunities.as_array().expect("opportunities") {
                let t = bots::names::parse_tile(&state, o["tile"].as_str().expect("tile")).expect("tile");
                assert!(engine::sight::feature_known(&state, seat, t), "seat {seat} told of unknown {o}");
            }
            for (id, key, kind) in refs {
                if strings::REALM_NAMES.contains(&id.as_str()) {
                    continue;
                }
                let t = bots::names::parse_tile(&state, &id).unwrap_or_else(|| panic!("tile id {id} under {key}"));
                let explore = key == "to" && matches!(kind.as_deref(), Some("explore"));
                assert!(explore || terrain_known(&state, seat, t), "seat {seat} sees unexplored {id} under {key}");
            }
            for s in v["sightings"].as_array().expect("sightings") {
                let t = bots::names::parse_tile(&state, s["tile"].as_str().expect("tile")).expect("tile");
                assert!(sight.contains(t), "army outside sight at {}", s["tile"]);
            }
            let rows = v["map"]["terrain"].as_array().expect("rows");
            for (r, row) in rows.iter().enumerate() {
                for (c, ch) in row.as_str().expect("row").chars().enumerate() {
                    let t = (r * usize::from(state.header.cols) + c) as u16;
                    assert_eq!(ch == '.', !terrain_known(&state, seat, t));
                }
            }
            hidden_armies_absent(&state, seat, &v);
        }
    }
}

fn hidden_armies_absent(state: &MatchState, seat: u8, v: &Value) {
    let sight = engine::sight(state, seat);
    let listed: Vec<&str> = v["sightings"].as_array().expect("list").iter().filter_map(|s| s["tile"].as_str()).collect();
    for (i, a) in state.armies.iter().enumerate() {
        if a.owner == seat || a.owner == NONE || a.units.iter().all(|&u| u == 0) {
            continue;
        }
        let id = bots::names::tile_id(state.header.cols, a.tile);
        let hidden = !sight.contains(a.tile) || engine::is_concealed(state, i as u8, seat);
        assert_eq!(listed.contains(&id.as_str()), !hidden, "army {i} at {id}");
    }
}

#[test]
fn listed_moves_are_legal() {
    for seed in 0..4u32 {
        let state = mid_game(6, NONE, seed + 40, 7);
        let now = now(&state);
        for seat in 0..6u8 {
            if !state.is_living(seat) {
                continue;
            }
            let v = agent(&state, seat);
            for army in v["armies"].as_array().expect("armies") {
                let id = army["id"].as_u64().expect("id") as u8;
                for m in army["moves"].as_array().expect("moves") {
                    let to = bots::names::parse_tile(&state, m["to"].as_str().expect("to")).expect("tile");
                    let order = Order::Move { army: id, to, half: false };
                    assert_eq!(check(&state, seat, &order, now), Ok(()), "{m}");
                    if m["kind"] == "attack" {
                        let p = engine::battle_preview(&state, id, to).expect("preview");
                        assert_eq!(m["preview"]["result"], if p.attacker_wins { "win" } else { "lose" });
                    }
                }
            }
        }
    }
}

#[test]
fn agent_view_fits_the_budget() {
    let mut largest = 0;
    for seed in 0..4u32 {
        let state = mid_game(8, 2, seed + 90, 10);
        for seat in 0..8u8 {
            let text = wasm::agent_view_json(engine::bytes(&state), seat, now(&state), "8Hq1");
            largest = largest.max(text.len());
        }
    }
    eprintln!("largest agent view on a Large 8-seat mid-game: {largest} bytes");
    assert!(largest < 20_000, "{largest} bytes");
}

#[test]
fn lobby_view_lists_free_realms() {
    let mut state = engine::boxed_zeroed();
    let cfg = Config { mode: CROWN, team_size: 0, seats_total: 4, agents_required: 2, bots_fill: true, map_size: NONE, rounds_total: 18 };
    init(&mut state, cfg, [1; 32], NOW).expect("init");
    join(&mut state, [2; 32], b"a", NOW).expect("join");
    pick_realm(&mut state, 0, 3).expect("pick");
    let v = agent(&state, 0);
    assert_eq!(v["phase"], "lobby");
    assert_eq!(v["you"]["realm"], "Ashkar");
    let free = v["freeRealms"].as_array().expect("free");
    assert_eq!(free.len(), 7);
    assert!(!free.contains(&Value::from("Ashkar")));
}

#[test]
fn finished_views_report_outcomes() {
    let mut state = new_match(3, NONE, 5);
    play(&mut state, 30);
    assert_eq!(state.header.phase, FINISHED);
    let winner = state.header.winner_seat;
    for seat in 0..3u8 {
        let v = agent(&state, seat);
        let expected = if seat == winner { "victory" } else if state.seats[usize::from(seat)].status == ELIMINATED { "eliminated" } else { "defeat" };
        assert_eq!(v["you"]["status"], expected);
        assert_eq!(v["you"]["outcome"], expected);
    }
}
