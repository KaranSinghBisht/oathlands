//! House bots are pinned: three all-bot matches are played to the end and the final state is hashed. A change to what
//! a house bot chooses changes a hash. The advisers' habits must never reach house bots (`Ctx::adviser`); if a house
//! bot is changed on purpose, run the balance gates (`sim --balance`) and record the new values here.
use engine::data::*;
use engine::*;

const NOW: i64 = 1_000;

fn finished(seats: u8, mode: u8, team: u8, length: u8, seed: u32) -> Box<MatchState> {
    let mut state = engine::boxed_zeroed();
    let cfg = Config { mode, team_size: team, seats_total: seats, agents_required: 0, bots_fill: true, map_size: NONE, rounds_total: length };
    init(&mut state, cfg, [1; 32], NOW).expect("init");
    let mut hash = [0u8; 32];
    hash[..4].copy_from_slice(&seed.to_le_bytes());
    hash[4] = seats;
    start(&mut state, hash, NOW).expect("start");
    while !generate_map_step(&mut state, NOW).expect("generate") {}
    for _ in 0..usize::from(length) + 2 {
        if state.header.phase != PLAYING {
            break;
        }
        let now = state.header.round_started_at;
        let n = state.seat_count() as u8;
        for k in 0..n {
            let seat = (state.header.round % n + k) % n;
            if state.header.phase != PLAYING || !state.is_living(seat) || state.realms[usize::from(seat)].ended != 0 {
                continue;
            }
            let mut orders = [Order::EndTurn; bots::MAX_ORDERS];
            let count = bots::plan_turn(&state, seat, now, &mut orders);
            for order in &orders[..count] {
                let _ = apply(&mut state, seat, *order, now);
            }
        }
        if state.header.phase == PLAYING && round_ready(&state, now) {
            advance_round(&mut state, now).expect("advance");
        }
    }
    assert_eq!(state.header.phase, FINISHED);
    state
}

/// FNV-1a over the state's bytes.
fn hash(state: &MatchState) -> u64 {
    engine::bytes(state).iter().fold(0xcbf2_9ce4_8422_2325u64, |h, &b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3))
}

#[test]
fn house_bots_play_exactly_as_recorded() {
    let got = [
        hash(&finished(4, CROWN, 0, LENGTHS[0], 11)),
        hash(&finished(8, CROWN, 0, LENGTHS[1], 22)),
        hash(&finished(6, BANNERS, 2, LENGTHS[1], 33)),
    ];
    // Recorded Tue Dec 15 from this tree and, identically, from HEAD 86d3cbd (before the advisers' changes).
    let recorded: [u64; 3] = [0x6e4b_0198_ed30_2e8f, 0xc6dd_5e8b_7254_9118, 0x86b6_ab35_d2b2_7d16];
    assert_eq!(got, recorded, "house bot behaviour changed: {got:#018x?}");
}
