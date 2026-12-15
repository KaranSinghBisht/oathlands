//! `counsel.plan`: legal in order, within the budget left, and blind to what the seat cannot see or has not met.
mod common;

use common::*;
use engine::data::*;
use engine::map::hex;
use engine::orders::MoveKind;
use engine::sight::terrain_known;
use engine::*;
use serde_json::Value;

const MATCH_ID: &str = "EnSDfD3Q1WdReX6btwDzEL";

fn agent(state: &MatchState, seat: u8) -> Value {
    let text = wasm::agent_view_json(engine::bytes(state), seat, now(state), MATCH_ID);
    serde_json::from_str(&text).expect("agent view is JSON")
}

fn plan(view: &Value) -> Vec<Value> {
    view["counsel"]["plan"].as_array().cloned().expect("counsel.plan is a list")
}

fn copy(state: &MatchState) -> Box<MatchState> {
    let mut out = engine::boxed_zeroed();
    *out = *state;
    out
}

/// Parses an entry exactly as the relay does; the order it names.
fn order_of(state: &MatchState, seat: u8, entry: &Value) -> Order {
    let action = entry["action"].as_str().expect("action");
    let params = entry["params"].to_string();
    assert!(entry["params"].as_object().expect("params").values().all(Value::is_string), "{entry}");
    let parsed = wasm::actions::parse_action(state, seat, action, &params);
    wasm::orders::from_json(&parsed["order"]).unwrap_or_else(|e| panic!("{entry} does not parse: {parsed} ({e})"))
}

/// Tile IDs written in a sentence, such as "C3" in "march toward the city site at C3".
fn tiles_in(state: &MatchState, text: &str) -> Vec<u16> {
    text.split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| w.len() >= 2 && w.as_bytes()[0].is_ascii_uppercase() && w[1..].bytes().all(|b| b.is_ascii_digit()))
        .filter_map(|w| bots::names::parse_tile(state, w))
        .collect()
}

fn seen(state: &MatchState, seat: u8, sight: &TileSet, tile: u16) -> bool {
    sight.contains(tile) && !(0..MAX_ARMIES as u8).any(|a| state.armies[usize::from(a)].tile == tile && is_concealed(state, a, seat))
}

fn met(state: &MatchState, seat: u8, name: &str) -> bool {
    (0..state.seat_count() as u8).any(|s| {
        wasm::text::realm_of(state, s) == name && (s == seat || state.stances[usize::from(seat)][usize::from(s)].kind != UNMET)
    })
}

/// Checks every entry against what the seat knew when the view was read (`known`), and applies it in order.
fn check_plan(known: &MatchState, seat: u8, entries: &[Value]) {
    let sight = engine::sight(known, seat);
    let mut real = copy(known);
    for entry in entries {
        let order = order_of(&real, seat, entry);
        let params = &entry["params"];
        if let Order::Move { army, to, .. } = order {
            let attack = matches!(engine::move_kind(&real, army, to), Ok(MoveKind::Attack | MoveKind::Pillage));
            assert!(!attack || seen(known, seat, &sight, to), "seat {seat} told to strike unseen {entry}");
        }
        if let Some(tile) = params["tile"].as_str() {
            let t = bots::names::parse_tile(known, tile).expect("tile");
            assert!(terrain_known(known, seat, t), "seat {seat} told of unexplored {tile} in {entry}");
        }
        let because = entry["because"].as_str().expect("because");
        assert!(because.len() < 90 && !because.is_empty(), "{because}");
        for t in tiles_in(known, because) {
            let known_tile = terrain_known(known, seat, t) || engine::sight::feature_known(known, seat, t);
            assert!(known_tile, "seat {seat} told of unexplored tile in {because:?}");
        }
        for name in strings::REALM_NAMES {
            let named = because.contains(name) || params["realm"] == name;
            assert!(!named || met(known, seat, name), "seat {seat} told of unmet {name}: {entry}");
        }
        assert_eq!(entry.get("grave").is_some(), matches!(order, Order::DeclareWar { .. }), "{entry}");
        apply(&mut real, seat, order, now(known)).unwrap_or_else(|e| panic!("{entry} refused: {e}"));
    }
}

const DECISIONS: [&str; 5] = ["declare_war", "propose_treaty", "answer_treaty", "send_tribute", "renounce_alliance"];

fn decisions(view: &Value) -> Vec<Value> {
    view["counsel"]["decisions"].as_array().cloned().expect("counsel.decisions is a list")
}

/// The plan holds only routine steps and is legal in order with no decision taken; the decisions hold only the
/// agent's own calls, each legal in the listed order on the state as read.
fn check_split(state: &MatchState, seat: u8, view: &Value) {
    let (p, d) = (plan(view), decisions(view));
    assert!(p.iter().all(|e| !DECISIONS.contains(&e["action"].as_str().unwrap_or(""))), "seat {seat}: a decision in the plan: {p:?}");
    assert!(d.iter().all(|e| DECISIONS.contains(&e["action"].as_str().unwrap_or(""))), "seat {seat}: a routine step in decisions: {d:?}");
    check_plan(state, seat, &p);
    check_plan(state, seat, &d);
}

/// Over many bot-played matches: wars, treaty answers and offers the advisers want appear only in `decisions`, and
/// `follow_counsel`'s `plan[0]` is always a routine step.
#[test]
fn wars_and_oaths_are_decisions_never_plan_steps() {
    let mut seen: std::collections::BTreeMap<String, usize> = Default::default();
    for seed in 0..6u32 {
        for (seats, map) in [(4u8, NONE), (8, 2)] {
            let mut state = new_match(seats, map, seed * 7 + 1);
            for _ in 0..12 {
                play(&mut state, 1);
                if state.header.phase != PLAYING {
                    break;
                }
                for seat in (0..seats).filter(|&s| state.is_living(s) && state.realms[usize::from(s)].ended == 0) {
                    let v = agent(&state, seat);
                    check_split(&state, seat, &v);
                    for e in decisions(&v) {
                        *seen.entry(e["action"].as_str().unwrap_or("").to_string()).or_default() += 1;
                        assert_eq!(e.get("grave").is_some(), e["action"] == "declare_war", "{e}");
                    }
                }
            }
        }
    }
    for kind in ["declare_war", "propose_treaty", "answer_treaty"] {
        assert!(seen.get(kind).is_some_and(|&n| n > 0), "no {kind} decision seen: {seen:?}");
    }
}

fn spend(entries: &[Value]) -> [u64; 3] {
    let mut used = [0; 3];
    for e in entries {
        match e["action"].as_str().unwrap_or("") {
            "move" | "recruit" | "build" | "found_city" | "upgrade_city" => used[0] += 1,
            "research" | "advance_age" => used[1] += 1,
            "propose_treaty" | "answer_treaty" | "renounce_alliance" | "send_tribute" => used[2] += 1,
            _ => {}
        }
    }
    used
}

#[test]
fn every_plan_is_legal_in_order_within_budget_and_blind_to_the_fog() {
    let mut entries = 0;
    for seed in 0..8u32 {
        for (seats, map, rounds) in [(4, NONE, 3 + (seed % 6) as u8), (8, 2, 5 + (seed % 9) as u8)] {
            let state = mid_game(seats, map, seed * 13 + 3, rounds);
            for seat in 0..seats {
                let v = agent(&state, seat);
                let p = plan(&v);
                if !state.is_living(seat) || state.header.phase != PLAYING {
                    continue;
                }
                check_split(&state, seat, &v);
                let used = spend(&p);
                let you = &v["you"];
                let left = [&you["ordersLeft"], &you["councilLeft"], &you["diplomacyLeft"]].map(|x| x.as_u64().expect("budget"));
                assert!(used.iter().zip(left).all(|(u, l)| *u <= l), "seat {seat}: {used:?} of {left:?}");
                let last = p.last().expect("a plan");
                assert_eq!(last["action"], "end_turn");
                assert_eq!(last["params"]["round"], state.header.round.to_string());
                entries += p.len();
            }
        }
    }
    assert!(entries > 200, "only {entries} entries checked");
}

/// A Thistlemere army hidden in forest two tiles from one of the seat's armies (made rider-only, so it can
/// reach), at war with the seat. Returns the hidden army's slot if the seat's army would beat it.
fn hide_prey(state: &mut MatchState, army: u8, tile: u16) -> Option<u8> {
    let slot = (0..MAX_ARMIES as u8).find(|&a| state.armies[usize::from(a)].owner == NONE)?;
    if let Some(holder) = (0..state.seat_count()).find(|&s| state.seats[s].realm == REALM_2) {
        state.seats[holder].realm = state.seats[1].realm;
    }
    state.seats[1].realm = REALM_2;
    state.armies[usize::from(slot)] = Army { tile, owner: 1, units: [1, 0, 0], water_since: 0, _pad: [0] };
    state.stances[0][1].kind = AT_WAR;
    state.stances[1][0].kind = AT_WAR;
    state.armies[usize::from(army)].units = [0, 0, 5];
    let wins = engine::battle_preview(state, army, tile).is_some_and(|p| p.attacker_wins);
    (is_concealed(state, slot, 0) && wins).then_some(slot)
}

fn forest_two_away(state: &MatchState, from: u16) -> Vec<u16> {
    let (cols, rows) = (state.header.cols, state.header.rows);
    (0..state.tile_count() as u16)
        .filter(|&t| hex::distance(cols, from, t) == 2)
        .filter(|&t| {
            let tile = &state.tiles[usize::from(t)];
            tile.terrain == FOREST && tile.owner == NONE && tile.city == NONE
                && !state.armies.iter().any(|a| a.tile == t && a.owner != NONE)
                && !hex::neighbors(cols, rows, t).into_iter().any(|n| state.tiles.get(usize::from(n)).is_some_and(|x| x.owner == 0))
        })
        .collect()
}

#[test]
fn a_hidden_army_the_house_bot_would_strike_never_appears_in_the_plan() {
    let mut found = 0;
    for seed in 0..60u32 {
        let base = mid_game(4, NONE, seed, 3 + (seed % 4) as u8);
        if !base.is_living(0) {
            continue;
        }
        let armies: Vec<u8> = (0..MAX_ARMIES as u8).filter(|&a| base.armies[usize::from(a)].owner == 0).collect();
        for army in armies {
            for tile in forest_two_away(&base, base.armies[usize::from(army)].tile) {
                let mut state = copy(&base);
                if hide_prey(&mut state, army, tile).is_none() {
                    continue;
                }
                let mut orders = [Order::EndTurn; bots::MAX_ORDERS];
                let n = bots::plan_turn(&state, 0, now(&state), &mut orders);
                if !orders[..n].iter().any(|o| matches!(*o, Order::Move { to, .. } if to == tile)) {
                    continue;
                }
                found += 1;
                let v = agent(&state, 0);
                let id = bots::names::tile_id(state.header.cols, tile);
                assert!(!v["counsel"].to_string().contains(&format!("\"{id}\"")), "plan aims at the hidden army at {id}");
                assert!(!v["counsel"].to_string().contains(&format!(" {id}")), "counsel names the hidden army's tile {id}");
                check_plan(&state, 0, &plan(&v));
            }
        }
    }
    assert!(found >= 3, "only {found} hidden-army cases where the house bot strikes");
}

#[test]
fn the_lobby_plan_picks_a_forgiving_realm_then_waits() {
    let mut state = engine::boxed_zeroed();
    let cfg = Config { mode: CROWN, team_size: 0, seats_total: 4, agents_required: 2, bots_fill: true, map_size: NONE, rounds_total: 12 };
    init(&mut state, cfg, [1; 32], NOW).expect("init");
    join(&mut state, [2; 32], b"a", NOW).expect("join");
    join(&mut state, [3; 32], b"b", NOW).expect("join");
    let p = plan(&agent(&state, 0));
    assert_eq!(p.iter().map(|e| e["action"].as_str().unwrap_or("")).collect::<Vec<_>>(), ["pick_realm", "wait"]);
    assert_eq!(p[0]["params"]["realm"], "Halloway");
    assert!(p[0]["because"].as_str().unwrap_or("").len() < 90);
    let realm = wasm::actions::parse_action(&state, 0, "pick_realm", &p[0]["params"].to_string())["pickRealm"].as_u64();
    pick_realm(&mut state, 0, realm.expect("parses") as u8).expect("pick");
    assert_eq!(plan(&agent(&state, 0))[0]["action"], "wait");
    assert_eq!(plan(&agent(&state, 1))[0]["params"]["realm"], "Vesperine", "the next recommended realm still free");
}

#[test]
fn an_ended_turn_waits_and_a_finished_match_plans_nothing() {
    let mut state = mid_game(4, NONE, 7, 2);
    let at = now(&state);
    apply(&mut state, 0, Order::EndTurn, at).expect("end turn");
    let p = plan(&agent(&state, 0));
    assert_eq!(p.len(), 1);
    assert_eq!(p[0]["action"], "wait");
    let mut done = new_match(3, NONE, 5);
    play(&mut done, 30);
    assert_eq!(done.header.phase, FINISHED);
    assert!(plan(&agent(&done, 0)).is_empty());
    assert!(agent(&done, 0)["counsel"]["notes"].as_array().is_some_and(Vec::is_empty));
}

#[test]
fn nobody_is_told_it_leads_while_renown_is_level() {
    let state = new_match(4, NONE, 11);
    for seat in 0..4u8 {
        let notes = agent(&state, seat)["counsel"]["notes"].to_string();
        assert!(!notes.contains("You lead"), "seat {seat}: {notes}");
    }
}

/// Late 8-seat Large views, measured before `budget::fit` (which hides growth by cutting): they stay near the
/// budget, the cut is needed for few of them, and it never touches the plan.
#[test]
fn late_eight_seat_large_views_stay_near_the_budget_before_any_cut() {
    let budget = wasm::agent::budget::VIEW_BUDGET;
    let (mut largest, mut over, mut views) = (0, 0, 0);
    for seed in 0..6u32 {
        let state = mid_game(8, 2, seed + 90, 16);
        for seat in 0..8u8 {
            let full = wasm::agent::untrimmed_view(&state, seat, now(&state), MATCH_ID);
            let size = full.to_string().len();
            let fitted = agent(&state, seat);
            assert_eq!(fitted["counsel"], full["counsel"], "seat {seat}: the plan is never cut");
            assert!(fitted.to_string().len() <= budget, "seat {seat}: {size} bytes did not fit");
            largest = largest.max(size);
            over += usize::from(size > budget);
            views += 1;
        }
    }
    eprintln!("late Large 8-seat views before any cut: largest {largest} bytes, {over} of {views} over {budget}");
    assert!(largest < budget + budget / 4, "views have grown: {largest} bytes before the cut");
    assert!(over * 4 <= views, "{over} of {views} views needed a cut");
}

/// Every `build` step of the plan that is legal now is listed in its city's `canBuild`, so an agent can check the
/// advisers' pick against the list; a city still lists at most 8 options.
#[test]
fn every_build_the_plan_holds_is_listed_in_can_build() {
    let (mut listed, mut later) = (0, 0);
    for seed in 0..8u32 {
        for (seats, map, rounds) in [(4u8, NONE, 4 + (seed % 8) as u8), (8, 2, 6 + (seed % 8) as u8)] {
            let state = mid_game(seats, map, seed * 11 + 5, rounds);
            for seat in (0..seats).filter(|&s| state.is_living(s) && state.realms[usize::from(s)].ended == 0) {
                let v = agent(&state, seat);
                let options: Vec<(String, String)> = v["cities"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .flat_map(|c| {
                        assert!(c["canBuild"].as_array().unwrap().len() <= 8, "{c}");
                        c["canBuild"].as_array().unwrap().clone()
                    })
                    .map(|b| (b["tile"].as_str().unwrap().to_string(), b["what"].as_str().unwrap().to_string()))
                    .collect();
                for step in plan(&v).iter().filter(|e| e["action"] == "build") {
                    let order = order_of(&state, seat, step);
                    if check(&state, seat, &order, now(&state)).is_err() {
                        later += 1;
                        continue;
                    }
                    let pick = (step["params"]["tile"].as_str().unwrap().to_string(), step["params"]["what"].as_str().unwrap().to_string());
                    assert!(options.contains(&pick), "seat {seat}: plan builds {pick:?}, not in canBuild {options:?}");
                    listed += 1;
                }
            }
        }
    }
    eprintln!("plan builds legal now and listed: {listed}; legal only after an earlier plan step: {later}");
    assert!(listed > 20, "only {listed} plan builds checked");
}
