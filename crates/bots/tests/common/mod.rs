//! Match set-up shared by the bots' integration tests.
#![allow(dead_code)]

use engine::data::*;
use engine::*;

pub const NOW: i64 = 1_000;

/// A 4-realm Skirmish with one agent seat (seat 0, realm `index % 8`) and house bots in the rest.
pub fn new_match(index: u32) -> Box<MatchState> {
    let mut state = engine::boxed_zeroed();
    let cfg = Config {
        mode: CROWN,
        team_size: 0,
        seats_total: 4,
        agents_required: 1,
        bots_fill: true,
        map_size: NONE,
        rounds_total: LENGTHS[0],
    };
    init(&mut state, cfg, [9; 32], NOW).expect("init");
    join(&mut state, [7; 32], b"adviser-led", NOW).expect("join");
    pick_realm(&mut state, 0, (index % 8) as u8).expect("pick");
    let mut hash = [0u8; 32];
    hash[..4].copy_from_slice(&(index * 7_919 + 13).to_le_bytes());
    start(&mut state, hash, NOW).expect("start");
    while !generate_map_step(&mut state, NOW).expect("generate") {}
    state
}

/// A house bot's whole turn.
pub fn house_turn(state: &mut MatchState, seat: u8, now: i64) {
    let mut orders = [Order::EndTurn; bots::MAX_ORDERS];
    let n = bots::plan_turn(state, seat, now, &mut orders);
    for order in &orders[..n] {
        let _ = apply(state, seat, *order, now);
    }
}
