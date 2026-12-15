//! What the agent view says is possible and why not (fix round of Dec 15): first contacts that reach the chronicle,
//! upgrades and empty option lists with reasons, half-army previews, garrisons and supply.
mod common;

use common::*;
use engine::data::*;
use engine::map::hex;
use engine::*;
use serde_json::Value;

fn agent(state: &MatchState, seat: u8) -> Value {
    serde_json::from_str(&wasm::agent_view_json(engine::bytes(state), seat, now(state), "m1")).expect("agent view")
}

fn lines(v: &Value) -> Vec<String> {
    v["chronicle"].as_array().expect("chronicle").iter().map(|l| l.as_str().unwrap().to_string()).collect()
}

fn push(state: &mut MatchState, mut e: Event) {
    let seq = state.header.event_seq + 1;
    e.seq = seq;
    state.chronicle[(seq as usize - 1) % CHRONICLE_LEN] = e;
    state.header.event_seq = seq;
}

#[test]
fn a_first_contact_outlasts_a_busy_round_of_other_lines() {
    let mut state = mid_game(4, NONE, 21, 2);
    let (round, tile) = (state.header.round, state.cities[0].tile);
    push(&mut state, Event { seq: 0, round, seat: 1, kind: event::FIRST_CONTACT, other: 0, tile, a: 1 });
    for _ in 0..12 {
        push(&mut state, Event { seq: 0, round, seat: 0, kind: event::BUILT, other: NONE, tile, a: u16::from(FARM) });
    }
    let v = agent(&state, 0);
    let shown = lines(&v);
    assert_eq!(shown.len(), 8);
    let contact = shown.iter().position(|l| l.contains(" met you at ")).expect("first contact kept");
    assert!(shown[contact + 1..].iter().all(|l| l.contains("built a farm")), "oldest first: {shown:?}");
    state.header.round += 2;
    assert!(!lines(&agent(&state, 0)).iter().any(|l| l.contains(" met you at ")), "kept only while it is news");
}

/// Plays bot rounds and checks that every first contact a seat was part of is in its next chronicle.
#[test]
fn every_first_contact_reaches_the_next_chronicle() {
    let mut checked = 0;
    for seed in 0..6u32 {
        let seats = 4 + (seed % 5) as u8;
        let mut state = new_match(seats, NONE, seed * 13 + 1);
        for _ in 0..18 {
            let before = state.header.event_seq;
            play(&mut state, 1);
            for seat in 0..seats {
                let fresh: Vec<Event> = wasm::events::ring(&state)
                    .into_iter()
                    .filter(|e| e.seq > before && e.kind == event::FIRST_CONTACT && (e.seat == seat || e.other == seat))
                    .collect();
                if fresh.is_empty() {
                    continue;
                }
                let shown = lines(&agent(&state, seat));
                for e in fresh {
                    let text = wasm::events::sentence(&state, &e, seat);
                    assert!(shown.iter().any(|l| l.ends_with(&text)), "seed {seed} seat {seat}: {text:?} not in {shown:?}");
                    checked += 1;
                }
            }
        }
    }
    assert!(checked > 50, "only {checked} contacts seen");
}

fn capital(v: &Value) -> Value {
    v["cities"].as_array().expect("cities").iter().find(|c| c["capital"] == true).cloned().expect("capital")
}

#[test]
fn an_upgrade_is_always_shown_with_its_cost_and_why_it_waits() {
    let mut state = mid_game(4, NONE, 21, 3);
    let slot = state.cities.iter().position(|c| c.owner == 0 && c.capital != 0).unwrap();
    state.cities[slot].level = 1;
    state.realms[0].ended = 0;
    state.realms[0].orders_left = 3;
    state.realms[0].age = 2;
    state.realms[0].stock = [0; 5];
    let mut cost = CITY_COST[0];
    if state.seats[0].realm == REALM_6 {
        cost = cost.map(|v| v * REALM_6_UPGRADE_PERCENT / 100);
    }
    let up = capital(&agent(&state, 0))["canUpgrade"].clone();
    assert_eq!(up["ready"], false);
    assert_eq!(up["cannotAfford"], format!("need {} more grain and {} more timber", cost[0], cost[1]));
    assert!(up.get("blocked").is_none(), "{up}");
    state.realms[0].age = 1;
    let up = capital(&agent(&state, 0))["canUpgrade"].clone();
    assert_eq!(up["blocked"], "needs the Age of Banners");
    state.realms[0].age = 2;
    state.realms[0].stock = [99; 5];
    let up = capital(&agent(&state, 0))["canUpgrade"].clone();
    assert_eq!(up["ready"], true);
    assert!(up.get("cannotAfford").is_none() && up.get("blocked").is_none(), "{up}");
    state.cities[slot].level = 3;
    assert!(capital(&agent(&state, 0))["canUpgrade"].is_null(), "a Citadel has no next level");
}

#[test]
fn an_empty_option_list_says_why() {
    let mut state = mid_game(4, NONE, 21, 3);
    state.realms[0].ended = 0;
    state.realms[0].orders_left = 0;
    let city = capital(&agent(&state, 0));
    assert_eq!(city["canBuild"], Value::Array(vec![]));
    assert_eq!(city["cannotBuild"], "no Orders left this round");
    assert_eq!(city["cannotRecruit"], "no Orders left this round");
    state.realms[0].orders_left = 3;
    state.realms[0].stock = [0; 5];
    let city = capital(&agent(&state, 0));
    let recruit = city["cannotRecruit"].as_str().expect("a reason beside the empty list");
    assert!(recruit.starts_with("nothing affordable; closest: 1 "), "{recruit}");
    assert!(recruit.contains("need "), "{recruit}");
    if let Some(build) = city["cannotBuild"].as_str() {
        assert!(build.starts_with("nothing affordable") || build.starts_with("every tile"), "{build}");
    }
    state.realms[0].stock = [99; 5];
    let city = capital(&agent(&state, 0));
    assert!(city.get("cannotRecruit").is_none(), "{city}");
}

#[test]
fn the_next_age_names_the_stock_it_lacks() {
    let mut state = mid_game(4, NONE, 21, 3);
    state.realms[0].age = 1;
    state.realms[0].council_used = 0;
    state.realms[0].stock = [0; 5];
    let next = agent(&state, 0)["council"]["nextAge"].clone();
    let cost = engine::research::next_age(&state, 0).unwrap().1;
    assert_eq!(next["cannotAfford"], wasm::text::shortfall([0; 5], &cost).unwrap());
    assert_eq!(next["ready"], false);
}

/// Seat 0's army next to a seat 1 army of `enemy` spears, at war, with `ours` spears of its own.
fn duel(ours: u8, enemy: u8) -> Option<(Box<MatchState>, u8, u16)> {
    let mut state = mid_game(4, NONE, 21, 2);
    state.realms[0].ended = 0;
    state.realms[0].orders_left = 3;
    let id = state.armies.iter().position(|a| a.owner == 0 && a.units.iter().any(|&u| u > 0))? as u8;
    let from = state.armies[usize::from(id)].tile;
    let (cols, rows) = (state.header.cols, state.header.rows);
    let to = hex::neighbors(cols, rows, from).into_iter().find(|&t| {
        let tile = state.tiles.get(usize::from(t));
        tile.is_some_and(|x| x.terrain == PLAINS && x.city == NONE) && !state.armies.iter().any(|a| a.tile == t && a.owner != NONE)
    })?;
    let free = state.armies.iter().position(|a| a.owner == NONE)?;
    state.armies[free] = Army { tile: to, owner: 1, units: [enemy, 0, 0], water_since: 0, _pad: [0] };
    state.armies[usize::from(id)].units = [ours, 0, 0];
    for (a, b) in [(0, 1), (1, 0)] {
        state.stances[a][b].kind = AT_WAR;
    }
    Some((state, id, to))
}

fn preview(state: &MatchState, id: u8, to: u16) -> Value {
    let at = bots::names::tile_id(state.header.cols, to);
    let army = agent(state, 0)["armies"].as_array().unwrap().iter().find(|a| a["id"] == id).cloned().unwrap();
    army["moves"].as_array().unwrap().iter().find(|m| m["to"] == at.as_str()).map(|m| m["preview"].clone()).unwrap_or(Value::Null)
}

/// Plays the move on a copy and reads the battle it caused: "win", "lose", or `None` when the move is refused.
fn outcome(state: &MatchState, id: u8, to: u16, half: bool) -> Option<&'static str> {
    let mut played = copy(state);
    let before = played.header.event_seq;
    apply(&mut played, 0, Order::Move { army: id, to, half }, now(state)).ok()?;
    let battle = wasm::events::ring(&played).into_iter().find(|e| e.seq > before && matches!(e.kind, event::BATTLE_WON | event::BATTLE_LOST))?;
    Some(if battle.kind == event::BATTLE_WON { "win" } else { "lose" })
}

#[test]
fn an_attack_preview_says_it_is_for_the_whole_army_and_when_half_ends_otherwise() {
    let (mut split, mut whole) = (false, false);
    for enemy in 1..16u8 {
        let Some((state, id, to)) = duel(12, enemy) else { continue };
        let shown = preview(&state, id, to);
        if shown.is_null() {
            continue;
        }
        assert_eq!(shown["share"], "all", "{shown}");
        assert_eq!(outcome(&state, id, to, false), shown["result"].as_str(), "the whole army fights as shown");
        match outcome(&state, id, to, true) {
            Some(half) if Some(half) != shown["result"].as_str() => {
                assert_eq!(shown["halfResult"], half, "sending half ends otherwise and the preview says so: {shown}");
                split = true;
            }
            _ => {
                assert!(shown.get("halfResult").is_none(), "{shown}");
                whole = true;
            }
        }
    }
    assert!(split && whole, "both cases seen (split {split}, whole {whole})");
}

#[test]
fn an_army_in_its_city_is_marked_as_that_garrison() {
    let mut state = mid_game(4, NONE, 21, 4);
    let home = state.cities.iter().find(|c| c.owner == 0 && c.capital != 0).unwrap().tile;
    if !state.armies.iter().any(|a| a.owner == 0 && a.tile == home && a.units.iter().any(|&u| u > 0)) {
        let id = state.armies.iter().position(|a| a.owner == 0 && a.units.iter().any(|&u| u > 0)).unwrap();
        state.armies[id].tile = home;
    }
    let v = agent(&state, 0);
    assert!(v["armies"].as_array().unwrap().iter().any(|a| !a["inCity"].is_null()), "one army stands in the capital");
    for army in v["armies"].as_array().unwrap() {
        let city = v["cities"].as_array().unwrap().iter().find(|c| c["tile"] == army["tile"]);
        match city {
            Some(c) => {
                assert_eq!(army["inCity"], c["id"], "{army}");
                assert_eq!(army["units"], c["garrison"], "one group, not two");
            }
            None => assert!(army["inCity"].is_null(), "{army}"),
        }
    }
}

#[test]
fn an_unsupplied_army_is_told_when_attrition_strikes_and_the_rule_holds() {
    let mut state = mid_game(4, NONE, 21, 2);
    let id = state.armies.iter().position(|a| a.owner == 0 && a.units.iter().any(|&u| u > 0)).unwrap();
    let home = state.armies[id].tile;
    let (cols, count) = (state.header.cols, state.tile_count() as u16);
    let far = (0..count).find(|&t| {
        let near_land = (0..count).any(|o| hex::distance(cols, t, o) <= SUPPLY_RANGE && matches!(state.tiles[usize::from(o)].owner, 0));
        is_land_tile(&state, t) && !near_land && !state.armies.iter().any(|a| a.tile == t && a.owner != NONE)
    });
    let far = far.expect("a land tile out of supply");
    state.realms[0].techs[WAR] = 0;
    state.armies[id].tile = far;
    let army = agent(&state, 0)["armies"].as_array().unwrap().iter().find(|a| a["id"] == id).cloned().unwrap();
    assert_eq!(army["supplied"], false);
    assert!(army["attrition"].as_str().unwrap().contains("when the round turns"));
    let before: u8 = state.armies[id].units.iter().sum();
    let mut back = copy(&state);
    back.armies[id].tile = home;
    assert!(engine::round::supplied(&back, id as u8), "home is in supply");
    end_round(&mut state);
    end_round(&mut back);
    let left: u8 = state.armies[id].units.iter().sum();
    assert!(left < before, "out of supply at the turn: loses a unit");
    assert!(back.armies[id].units.iter().sum::<u8>() >= before, "back in supply by the turn: no loss");
}

fn is_land_tile(state: &MatchState, t: u16) -> bool {
    !matches!(state.tiles[usize::from(t)].terrain, WATER | MOUNTAIN)
}

fn copy(state: &MatchState) -> Box<MatchState> {
    let mut out = engine::boxed_zeroed();
    *out = *state;
    out
}

fn end_round(state: &mut MatchState) {
    let at = state.header.round_started_at + TIMEOUT;
    advance_round(state, at).expect("round turns at the timeout");
}
