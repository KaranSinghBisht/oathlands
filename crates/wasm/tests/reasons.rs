//! Every "no" in the agent view carries its reason: founding a city, research and the next age, and a city left
//! without defenders.
mod common;

use common::*;
use engine::data::*;
use engine::map::hex;
use engine::*;
use serde_json::Value;

fn agent(state: &MatchState, seat: u8) -> Value {
    serde_json::from_str(&wasm::agent_view_json(engine::bytes(state), seat, now(state), "m1")).expect("agent view")
}

fn army_row(state: &MatchState, id: usize) -> Value {
    agent(state, 0)["armies"].as_array().unwrap().iter().find(|a| a["id"] == id).cloned().expect("army row")
}

fn own_army(state: &MatchState) -> usize {
    state.armies.iter().position(|a| a.owner == 0 && a.units.iter().any(|&u| u > 0)).expect("an army")
}

/// A land tile free of armies and cities, at least `CITY_DISTANCE` from every city, owned by nobody or seat 0.
fn open_site(state: &MatchState) -> u16 {
    let cols = state.header.cols;
    (0..state.tile_count() as u16)
        .find(|&t| {
            let tile = &state.tiles[usize::from(t)];
            tile.terrain <= WASTES
                && matches!(tile.owner, 0 | NONE)
                && !state.armies.iter().any(|a| a.owner != NONE && a.tile == t)
                && state.cities.iter().all(|c| c.owner == NONE || hex::distance(cols, c.tile, t) >= CITY_DISTANCE)
        })
        .expect("an open site")
}

/// An open turn, a full stock and Statecraft (a city cap of 5), so only the tile can stop a founding.
fn ready(state: &mut MatchState) {
    state.realms[0].ended = 0;
    state.realms[0].orders_left = 3;
    state.realms[0].stock = [99; 5];
    state.realms[0].techs[CROWN_TRACK] = 3;
}

#[test]
fn an_army_that_cannot_found_a_city_says_why() {
    let mut state = mid_game(4, NONE, 21, 3);
    ready(&mut state);
    let id = own_army(&state);
    let capital = *state.cities.iter().find(|c| c.owner == 0 && c.capital != 0).unwrap();
    let name = bots::names::city_name(&state, state.tiles[usize::from(capital.tile)].city);
    state.armies[id].tile = capital.tile;
    let row = army_row(&state, id);
    assert_eq!(row["canFoundCity"], false);
    let at = bots::names::tile_id(state.header.cols, capital.tile);
    assert_eq!(row["cannotFound"], format!("under {CITY_DISTANCE} tiles from {name} ({at})"));
    let site = open_site(&state);
    state.armies[id].tile = site;
    let row = army_row(&state, id);
    assert_eq!(row["canFoundCity"], true, "{row}");
    assert!(row.get("cannotFound").is_none());
    state.realms[0].stock = [0; 5];
    let cost = CHARTER_FOUND_COST;
    assert_eq!(army_row(&state, id)["cannotFound"], format!("need {} more grain and {} more timber", cost[0], cost[1]));
    state.realms[0].orders_left = 0;
    assert_eq!(army_row(&state, id)["cannotFound"], "no Orders left this round");
    ready(&mut state);
    state.tiles[usize::from(site)].terrain = WATER;
    assert_eq!(army_row(&state, id)["cannotFound"], "a city needs land; this tile is water");
}

#[test]
fn a_city_the_seat_has_never_seen_is_not_named_and_the_cap_names_the_tech_that_lifts_it() {
    let mut state = mid_game(4, NONE, 21, 3);
    ready(&mut state);
    let id = own_army(&state);
    let site = open_site(&state);
    state.armies[id].tile = site;
    let slot = state.cities.iter().position(|c| c.owner == NONE).unwrap();
    let near = hex::neighbors(state.header.cols, state.header.rows, site).into_iter().find(|&t| t != NO_TILE).unwrap();
    state.cities[slot] = City { tile: near, owner: 2, level: 1, ..state.cities[slot] };
    state.cities[slot].last_seen = [0; MAX_SEATS];
    assert_eq!(army_row(&state, id)["cannotFound"], format!("under {CITY_DISTANCE} tiles from another city"));
    state.realms[0].stock = [0; 5];
    let both = army_row(&state, id)["cannotFound"].as_str().unwrap().to_string();
    assert!(both.starts_with("under 3 tiles from another city; need "), "every blocker is named: {both}");
    state.realms[0].stock = [99; 5];
    state.cities[slot] = City { owner: NONE, level: 0, ..state.cities[slot] };
    let held = state.cities.iter().filter(|c| c.owner == 0).count() as u8;
    state.realms[0].techs[CROWN_TRACK] = held.saturating_sub(CITY_CAP_BASE + u8::from(state.seats[0].realm == REALM_6));
    let cap = engine::orders::city_cap(&state, 0);
    assert_eq!(cap, held, "the seat is at its cap");
    let next = strings::TECH_NAMES[CROWN_TRACK][usize::from(state.realms[0].techs[CROWN_TRACK])];
    assert_eq!(army_row(&state, id)["cannotFound"], format!("at the city cap of {cap}; {next} raises it"));
}

#[test]
fn every_council_option_that_cannot_be_taken_says_why() {
    let mut checked = 0;
    for seed in 0..6u32 {
        let state = mid_game(4, NONE, seed * 5 + 2, 2 + (seed % 6) as u8);
        for seat in (0..4u8).filter(|&s| state.is_living(s)) {
            let council = agent(&state, seat)["council"].clone();
            let mut rows: Vec<Value> = council["research"].as_array().unwrap().clone();
            rows.extend(council["nextAge"].as_object().map(|_| council["nextAge"].clone()));
            for row in rows {
                let open = row["affordable"] == true || row["ready"] == true;
                assert_eq!(open, row.get("cannotAfford").is_none() && row.get("blocked").is_none(), "{row}");
                checked += usize::from(!open);
            }
        }
    }
    assert!(checked > 10, "only {checked} closed options");
    let mut state = mid_game(4, NONE, 21, 3);
    state.realms[0].ended = 0;
    state.realms[0].council_used = 1;
    state.realms[0].stock[LORE] = 99;
    let research = agent(&state, 0)["council"]["research"].clone();
    for row in research.as_array().unwrap() {
        assert_eq!(row["blocked"], "this round's Council action is used", "enough lore, Council spent: {row}");
        assert!(row.get("cannotAfford").is_none());
    }
    state.realms[0].council_used = 0;
    state.realms[0].stock[LORE] = 0;
    for row in agent(&state, 0)["council"]["research"].as_array().unwrap() {
        assert_eq!(row["cannotAfford"], format!("need {} more lore", row["cost"]), "{row}");
        assert!(row.get("blocked").is_none());
    }
}

#[test]
fn a_city_without_defenders_is_marked_undefended() {
    let mut state = mid_game(4, NONE, 21, 3);
    let home = state.cities.iter().find(|c| c.owner == 0 && c.capital != 0).unwrap().tile;
    let capital = |state: &MatchState| {
        agent(state, 0)["cities"].as_array().unwrap().iter().find(|c| c["capital"] == true).cloned().unwrap()
    };
    let id = own_army(&state);
    state.armies[id].tile = home;
    let city = capital(&state);
    assert_eq!(city["undefended"], false, "{city}");
    for army in state.armies.iter_mut().filter(|a| a.owner == 0 && a.tile == home) {
        army.tile = NO_TILE;
        army.owner = NONE;
        army.units = [0; 3];
    }
    let city = capital(&state);
    assert_eq!(city["garrison"], serde_json::json!({ "spears": 0, "archers": 0, "riders": 0 }));
    assert_eq!(city["undefended"], true);
}
