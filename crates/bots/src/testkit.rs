//! Generated matches for the crate's unit tests.
use alloc::boxed::Box;

use engine::*;

/// A 4-seat Crown Skirmish of house bots, generated and at round 1.
pub fn generated(seed: u32) -> Box<MatchState> {
    let mut state = engine::boxed_zeroed();
    let cfg = Config { mode: CROWN, team_size: 0, seats_total: 4, agents_required: 0, bots_fill: true, map_size: NONE, rounds_total: 12 };
    init(&mut state, cfg, [1; 32], 1_000).expect("init");
    let mut hash = [0u8; 32];
    hash[..4].copy_from_slice(&seed.to_le_bytes());
    start(&mut state, hash, 1_000).expect("start");
    while !generate_map_step(&mut state, 1_000).expect("generate") {}
    state
}
