//! The `realms[]` rows of both views and the lobby advice (fix round of Dec 15: turnEnded, finished, stewards,
//! teams, lobby picks).
mod common;

use common::*;
use engine::*;
use serde_json::Value;

fn agent(state: &MatchState, seat: u8) -> Value {
    serde_json::from_str(&wasm::agent_view_json(engine::bytes(state), seat, now(state), "m1")).expect("agent view")
}

fn world(state: &MatchState) -> Value {
    serde_json::from_str(&wasm::world_view_json(engine::bytes(state), now(state), "m1", "P1")).expect("world view")
}

fn row(view: &Value, seat: u8) -> Value {
    view["realms"].as_array().expect("realms").iter().find(|r| r["seat"] == seat).cloned().expect("row")
}

#[test]
fn every_row_says_whether_the_round_still_waits_on_that_realm() {
    let mut state = mid_game(4, NONE, 21, 3);
    for realm in &mut state.realms[..4] {
        realm.ended = 0;
    }
    state.realms[1].ended = 1;
    let (a, w) = (agent(&state, 0), world(&state));
    for (seat, ended) in [(0, false), (1, true), (2, false), (3, false)] {
        assert_eq!(row(&a, seat)["turnEnded"], ended, "agent row {seat}");
        assert_eq!(row(&w, seat)["turnEnded"], ended, "world row {seat}");
    }
    state.seats[2].status = ELIMINATED;
    assert_eq!(row(&world(&state), 2)["turnEnded"], true, "a fallen realm is not waited on");
    state.realms[0].ended = 1;
    state.realms[3].ended = 1;
    let rows = world(&state)["realms"].as_array().unwrap().clone();
    assert!(rows.iter().all(|r| r["turnEnded"] == true));
    assert!(round_ready(&state, state.header.round_started_at + 1), "the engine agrees nobody is awaited");
    state.realms[3].ended = 0;
    assert!(!round_ready(&state, state.header.round_started_at + 1));
    assert_eq!(row(&agent(&state, 0), 3)["turnEnded"], false, "the one the round waits on");
}

#[test]
fn your_turn_ended_reads_the_same_as_your_row_in_every_phase() {
    let agree = |state: &MatchState, label: &str| {
        let v = agent(state, 0);
        assert_eq!(v["you"]["turnEnded"], row(&v, 0)["turnEnded"], "{label}");
        v["you"]["turnEnded"].as_bool().unwrap()
    };
    let lobby = lobby(1, true);
    assert!(!agree(&lobby, "lobby"));
    let mut state = new_match(4, NONE, 21);
    assert_eq!(state.header.phase, PLAYING);
    assert!(!agree(&state, "open turn"));
    state.realms[0].ended = 1;
    assert!(agree(&state, "ended turn"));
    state.realms[0].ended = 0;
    state.seats[0].status = ELIMINATED;
    assert!(agree(&state, "fallen"));
    state.seats[0].status = ALIVE;
    state.header.phase = FINISHED;
    assert!(agree(&state, "finished by the clock with the turn still open"));
    let mut generating = engine::boxed_zeroed();
    *generating = *lobby;
    pick_realm(&mut generating, 0, 3).expect("pick");
    start(&mut generating, [5; 32], NOW).expect("start");
    assert_eq!(generating.header.phase, GENERATING);
    assert!(!agree(&generating, "generating"));
}

#[test]
fn finished_means_the_match_is_over_not_that_the_seat_left() {
    let mut state = mid_game(4, NONE, 21, 2);
    let at = now(&state);
    apply(&mut state, 0, Order::Abdicate, at).expect("abdicate");
    state.seats[3].status = ELIMINATED;
    for viewer in [0u8, 1] {
        let rows = agent(&state, viewer)["realms"].as_array().unwrap().clone();
        assert!(rows.iter().all(|r| r["finished"] == false), "mid-match, seen by {viewer}: {rows:?}");
    }
    state.header.phase = FINISHED;
    let rows = agent(&state, 1)["realms"].as_array().unwrap().clone();
    assert!(rows.iter().all(|r| r["finished"] == true));
}

#[test]
fn a_seat_handed_to_a_steward_reads_defeat_for_good() {
    let mut state = mid_game(4, NONE, 21, 2);
    let at = now(&state);
    apply(&mut state, 0, Order::Abdicate, at).expect("abdicate");
    let you = |state: &MatchState| agent(state, 0)["you"].clone();
    assert_eq!(you(&state)["status"], "defeat");
    assert_eq!(row(&world(&state), 0)["steward"], true);
    assert_eq!(row(&agent(&state, 1), 0)["steward"], true, "other agents can see the hand-over");
    assert_eq!(row(&world(&state), 1)["steward"], false, "a house bot is not a steward");
    state.header.phase = FINISHED;
    state.header.winner_seat = 0;
    state.header.victory_kind = 3;
    let after = you(&state);
    assert_eq!((after["status"].as_str(), after["outcome"].as_str()), (Some("defeat"), Some("defeat")), "the steward won, not the agent");
    let w = world(&state);
    assert_eq!(w["winner"], 0);
    assert_eq!(row(&w, 0)["steward"], true, "the page can credit the steward");
    assert_eq!(after["rank"], 4, "the seat that left ranks behind every seat that played to the end");
    assert_eq!(row(&w, 0)["rank"], 4);
    let first: Vec<u64> = w["realms"].as_array().unwrap().iter().filter(|r| r["rank"] == 1).map(|r| r["seat"].as_u64().unwrap()).collect();
    assert_eq!(first.len(), 1, "one seat still leads by Renown: {first:?}");
    state.seats[0].status = ELIMINATED;
    assert_eq!(you(&state)["status"], "defeat", "a later fall does not change the result either");
}

#[test]
fn a_silenced_seat_is_a_steward_too_and_an_elimination_stays_final() {
    let mut state = mid_game(4, NONE, 21, 2);
    state.seats[0].status = ABDICATED;
    state.seats[0].kind = BOT;
    assert_eq!(agent(&state, 0)["you"]["outcome"], "defeat");
    let mut fallen = mid_game(4, NONE, 21, 2);
    fallen.seats[0].status = ELIMINATED;
    assert_eq!(agent(&fallen, 0)["you"]["status"], "eliminated");
    fallen.header.phase = FINISHED;
    fallen.header.winner_seat = 0;
    assert_eq!(agent(&fallen, 0)["you"]["status"], "eliminated", "a result given mid-match is never reversed");
}

fn banners_match() -> Box<MatchState> {
    let mut state = engine::boxed_zeroed();
    let cfg = Config { mode: BANNERS, team_size: 2, seats_total: 4, agents_required: 1, bots_fill: true, map_size: NONE, rounds_total: 12 };
    init(&mut state, cfg, [9; 32], NOW).expect("init");
    join(&mut state, [7; 32], b"byte-kestrel", NOW).expect("join");
    pick_realm(&mut state, 0, 3).expect("pick");
    start(&mut state, [4; 32], NOW).expect("start");
    while !generate_map_step(&mut state, NOW).expect("generate") {}
    play(&mut state, 2);
    state
}

#[test]
fn team_matches_show_teams_and_rank_co_winners_first_together() {
    let mut state = banners_match();
    let a = agent(&state, 0);
    assert_eq!(a["mode"], "banners");
    for seat in 0..4u8 {
        assert_eq!(row(&a, seat)["team"], state.seats[usize::from(seat)].team, "seat {seat}");
    }
    let team = state.seats[0].team;
    state.header.phase = FINISHED;
    state.header.winner_team = team;
    state.header.winner_seat = NONE;
    let (a, w) = (agent(&state, 0), world(&state));
    let mut losers = Vec::new();
    for seat in 0..4u8 {
        let mate = state.seats[usize::from(seat)].team == team;
        assert_eq!(row(&a, seat)["rank"] == 1, mate, "agent rank of seat {seat}");
        assert_eq!(row(&w, seat)["rank"] == 1, mate, "world rank of seat {seat}");
        if !mate {
            losers.push(row(&w, seat)["rank"].as_u64().unwrap());
        }
    }
    losers.sort_unstable();
    assert_eq!(losers, [3, 4], "competition ranking after two co-winners");
    let mate = (1..4u8).find(|&s| state.seats[usize::from(s)].team == team).unwrap();
    state.seats[usize::from(mate)].status = ELIMINATED;
    let (a, w) = (agent(&state, 0), world(&state));
    assert_eq!(row(&a, 0)["rank"], 1, "the member that played to the end keeps the win");
    assert_eq!(row(&w, mate)["rank"], 4, "a fallen member of the winning team does not claim first place");
    assert_eq!(agent(&state, mate)["you"]["status"], "eliminated");
    let crown = mid_game(4, NONE, 21, 2);
    assert!(agent(&crown, 0)["realms"].as_array().unwrap().iter().all(|r| r["team"].is_null()));
}

fn lobby(agents: u8, bots: bool) -> Box<MatchState> {
    let mut state = engine::boxed_zeroed();
    let seats = if bots { 4 } else { agents };
    let cfg = Config { mode: CROWN, team_size: 0, seats_total: seats, agents_required: agents, bots_fill: bots, map_size: NONE, rounds_total: 12 };
    init(&mut state, cfg, [1; 32], NOW).expect("init");
    join(&mut state, [2; 32], b"a", NOW).expect("join");
    state
}

fn plan_pick(state: &MatchState, seat: u8) -> Option<String> {
    let v: Value = serde_json::from_str(&wasm::agent_view_json(engine::bytes(state), seat, NOW + 5, "m1")).unwrap();
    let plan = v["counsel"]["plan"].as_array().unwrap().clone();
    plan.iter().find(|e| e["action"] == "pick_realm").map(|e| e["params"]["realm"].as_str().unwrap().to_string())
}

fn notes(state: &MatchState, seat: u8) -> String {
    let v: Value = serde_json::from_str(&wasm::agent_view_json(engine::bytes(state), seat, NOW + 5, "m1")).unwrap();
    v["counsel"]["notes"].as_array().unwrap().iter().map(|n| n.as_str().unwrap().to_string()).collect::<Vec<_>>().join(" ")
}

#[test]
fn two_unpicked_agents_are_advised_different_realms_and_never_a_taken_one() {
    let mut state = lobby(2, true);
    join(&mut state, [3; 32], b"b", NOW).expect("join");
    let (first, second) = (plan_pick(&state, 0).unwrap(), plan_pick(&state, 1).unwrap());
    assert_ne!(first, second, "simultaneous followers would race for {first}");
    let realm = strings::REALM_NAMES.iter().position(|r| *r == first).unwrap() as u8;
    pick_realm(&mut state, 0, realm).expect("pick");
    let after = plan_pick(&state, 1).unwrap();
    assert_ne!(after, first, "the plan never names a taken realm");
    assert_eq!(wasm::sim::pick_realm_error(&state, 1, strings::REALM_NAMES.iter().position(|r| *r == after).unwrap() as u8), "");
}

#[test]
fn the_lobby_note_tells_the_truth_about_bots_and_unpicked_realms() {
    let on = lobby(2, true);
    assert!(notes(&on, 0).contains("house bots take any seat still empty"), "{}", notes(&on, 0));
    let off = lobby(2, false);
    let text = notes(&off, 0);
    assert!(text.contains("bots are off") && text.contains("goes to a house bot"), "{text}");
    assert!(text.contains("one is chosen for you"), "{text}");
    let mut picked = lobby(1, true);
    pick_realm(&mut picked, 0, 3).expect("pick");
    assert!(!notes(&picked, 0).contains("chosen for you"));
    let mut filled = lobby(2, false);
    filled.header.last_join_at = NOW - 200;
    start(&mut filled, [5; 32], NOW).expect("the engine starts a bots-off lobby after the fill wait");
    assert_eq!(filled.seats[1].kind, BOT, "so the note's warning is what happens");
}
