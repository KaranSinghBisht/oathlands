#![allow(dead_code)]
//! Builds mid-game states by letting the house bots play.
use engine::*;

pub const NOW: i64 = 5_000;

pub fn new_match(seats: u8, map: u8, seed: u32) -> Box<MatchState> {
    let mut state = engine::boxed_zeroed();
    let cfg = Config {
        mode: CROWN,
        team_size: 0,
        seats_total: seats,
        agents_required: 1,
        bots_fill: true,
        map_size: map,
        rounds_total: 18,
    };
    init(&mut state, cfg, [9; 32], NOW).expect("init");
    join(&mut state, [7; 32], b"byte-kestrel", NOW).expect("join");
    pick_realm(&mut state, 0, (seed % 8) as u8).expect("pick");
    let mut hash = [0u8; 32];
    hash[..4].copy_from_slice(&seed.to_le_bytes());
    start(&mut state, hash, NOW).expect("start");
    while !generate_map_step(&mut state, NOW).expect("generate") {}
    state
}

/// Plays `rounds` full rounds with bots in every seat (the agent seat included).
pub fn play(state: &mut MatchState, rounds: u8) {
    for _ in 0..rounds {
        if state.header.phase != PLAYING {
            return;
        }
        let now = state.header.round_started_at;
        for seat in 0..state.seat_count() as u8 {
            if !state.is_living(seat) || state.realms[usize::from(seat)].ended != 0 {
                continue;
            }
            let mut out = [Order::EndTurn; bots::MAX_ORDERS];
            let n = bots::plan_turn(state, seat, now, &mut out);
            for order in &out[..n] {
                let _ = apply(state, seat, *order, now);
            }
        }
        if state.header.phase == PLAYING && round_ready(state, now) {
            let _ = advance_round(state, now);
        }
    }
}

pub fn mid_game(seats: u8, map: u8, seed: u32, rounds: u8) -> Box<MatchState> {
    let mut state = new_match(seats, map, seed);
    play(&mut state, rounds);
    state
}

pub fn now(state: &MatchState) -> i64 {
    state.header.round_started_at + 10
}
