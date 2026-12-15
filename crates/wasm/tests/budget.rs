//! `budget::fit` against the view it cuts: the chronicle keeps its newest and addressed lines, and nothing is cut
//! from a view that already fits.
mod common;

use common::*;
use engine::data::*;
use engine::*;
use serde_json::Value;
use wasm::agent::budget::VIEW_BUDGET;

fn lines(v: &Value) -> Vec<String> {
    v["chronicle"].as_array().expect("chronicle").iter().map(|l| l.as_str().unwrap().to_string()).collect()
}

fn push(state: &mut MatchState, mut e: Event) {
    let seq = state.header.event_seq + 1;
    e.seq = seq;
    state.chronicle[(seq as usize - 1) % CHRONICLE_LEN] = e;
    state.header.event_seq = seq;
}

/// Fills every free army slot with a one-spear army of seat 0 on an empty land tile, so its view lists far more
/// moves than the budget allows.
fn flood_with_armies(state: &mut MatchState) {
    let count = state.tile_count() as u16;
    let mut tiles = (0..count).filter(|&t| {
        let tile = &state.tiles[usize::from(t)];
        !matches!(tile.terrain, WATER | MOUNTAIN) && tile.city == NONE
    });
    for slot in 0..MAX_ARMIES {
        if state.armies[slot].owner != NONE {
            continue;
        }
        let Some(t) = tiles.by_ref().find(|&t| !state.armies.iter().any(|a| a.owner != NONE && a.tile == t)) else { break };
        state.armies[slot] = Army { tile: t, owner: 0, units: [1, 0, 0], water_since: 0, _pad: [0] };
    }
}

#[test]
fn a_view_over_budget_keeps_the_newest_and_the_addressed_chronicle_lines() {
    let mut state = mid_game(4, NONE, 21, 3);
    state.realms[0].ended = 0;
    state.realms[0].orders_left = 3;
    let (round, tile) = (state.header.round, state.cities[0].tile);
    push(&mut state, Event { seq: 0, round, seat: 1, kind: event::FIRST_CONTACT, other: 0, tile, a: 1 });
    for what in [FARM, LUMBER, MINE, FARM, LUMBER, MINE, FARM, LUMBER, MINE, FARM, LUMBER, MARKET] {
        push(&mut state, Event { seq: 0, round, seat: 0, kind: event::BUILT, other: NONE, tile, a: u16::from(what) });
    }
    flood_with_armies(&mut state);
    let at = now(&state);
    let full = wasm::agent::untrimmed_view(&state, 0, at, "m1");
    assert!(full.to_string().len() > VIEW_BUDGET + 4_000, "the test needs a view well over budget");
    let cut: Value = serde_json::from_str(&wasm::agent_view_json(engine::bytes(&state), 0, at, "m1")).unwrap();
    let shown = lines(&cut);
    assert_eq!(shown.len(), 5, "the chronicle step ran: {shown:?}");
    assert!(shown.iter().any(|l| l.contains(" met you at ")), "the addressed line survives the cut: {shown:?}");
    assert!(shown.last().unwrap().contains("built a market"), "the newest line survives the cut: {shown:?}");
    assert!(shown[0].contains(" met you at "), "still oldest first: {shown:?}");
}

/// Checks one seat's fitted view against its untrimmed view; true when the view had to be cut.
fn fitted_against_full(state: &MatchState, seat: u8) -> bool {
    let at = now(state);
    let full = wasm::agent::untrimmed_view(state, seat, at, "m1");
    let fitted: Value = serde_json::from_str(&wasm::agent_view_json(engine::bytes(state), seat, at, "m1")).unwrap();
    if fitted.to_string().len() > VIEW_BUDGET {
        let len = |list: &Value| list.as_array().map_or(0, Vec::len);
        let most = |list: &str, field: &str| fitted[list].as_array().unwrap().iter().map(|i| len(&i[field])).max().unwrap_or(0);
        let all_cut = most("armies", "moves") <= 5 && most("cities", "canBuild") <= 2;
        assert!(all_cut && len(&fitted["chronicle"]) <= 5 && len(&fitted["opportunities"]) <= 6, "seat {seat}: over budget only after every cut");
    }
    if full.to_string().len() <= VIEW_BUDGET {
        assert_eq!(fitted, full, "seat {seat}: a view under budget is left whole");
        return false;
    }
    for key in ["you", "realms", "offers", "treaties", "sightings", "map", "counsel", "council"] {
        assert_eq!(fitted[key], full[key], "seat {seat}: {key} is never cut");
    }
    for (army, whole) in fitted["armies"].as_array().unwrap().iter().zip(full["armies"].as_array().unwrap()) {
        let (kept, all) = (army["moves"].as_array().unwrap(), whole["moves"].as_array().unwrap());
        assert!(kept.len() >= all.len().min(5) && all.starts_with(kept), "seat {seat}: moves cut from the end, to 5 at most");
    }
    let (kept, all) = (lines(&fitted), lines(&full));
    if kept.len() < all.len() {
        assert_eq!(kept, wasm::agent::chronicle(state, seat, kept.len()), "seat {seat}: chosen again, not cut at the tail");
        let mut rest = all.iter();
        assert!(kept.iter().all(|line| rest.any(|l| l == line)), "seat {seat}: same lines, same order");
    }
    true
}

#[test]
fn a_view_that_fits_is_not_cut_and_a_cut_touches_only_its_lists() {
    let (mut cut, mut whole) = (0, 0);
    for seed in 0..3u32 {
        let mut state = mid_game(8, 2, seed + 90, 14);
        for seat in 0..8u8 {
            if fitted_against_full(&state, seat) { cut += 1 } else { whole += 1 }
        }
        state.realms[0].ended = 0;
        state.realms[0].orders_left = 3;
        flood_with_armies(&mut state);
        assert!(fitted_against_full(&state, 0), "the flooded seat is over budget");
        cut += 1;
    }
    eprintln!("views left whole: {whole}, views cut: {cut}");
    assert!(whole > 0 && cut > 0);
}
