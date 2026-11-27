//! Bot-only matches: every planned order is legal in sequence, early Orders are not wasted, matches finish.
use engine::data::*;
use engine::*;

const NOW: i64 = 1_000;

fn new_match(seats: u8, mode: u8, team: u8, length: u8, seed: u32) -> Box<MatchState> {
    let mut state = engine::boxed_zeroed();
    let cfg = Config {
        mode,
        team_size: team,
        seats_total: seats,
        agents_required: 0,
        bots_fill: true,
        map_size: NONE,
        rounds_total: length,
    };
    init(&mut state, cfg, [1; 32], NOW).expect("init");
    let mut hash = [0u8; 32];
    hash[..4].copy_from_slice(&seed.to_le_bytes());
    hash[4] = seats;
    start(&mut state, hash, NOW).expect("start");
    let mut steps = 0;
    while !generate_map_step(&mut state, NOW).expect("generate") {
        steps += 1;
        assert!(steps < 200);
    }
    state
}

/// Plays one round; returns the number of orders rejected at the moment they were applied.
fn play_round(state: &mut MatchState, wasted: &mut u32) -> u32 {
    let mut rejected = 0;
    let n = state.seat_count() as u8;
    let first = state.header.round % n;
    for k in 0..n {
        let seat = (first + k) % n;
        if !state.is_living(seat) || state.realms[usize::from(seat)].ended != 0 || state.header.phase != PLAYING {
            continue;
        }
        let now = state.header.round_started_at;
        let mut out = [Order::EndTurn; bots::MAX_ORDERS];
        let count = bots::plan_turn(state, seat, now, &mut out);
        assert_eq!(out[count - 1], Order::EndTurn);
        for order in &out[..count] {
            if *order == Order::EndTurn && state.header.round <= 6 {
                *wasted += useful_left(state, seat, now);
            }
            if let Err(e) = check(state, seat, order, now) {
                eprintln!("round {} seat {seat}: {order:?} rejected: {e}", state.header.round);
                rejected += 1;
                continue;
            }
            apply(state, seat, *order, now).expect("apply after check");
        }
    }
    if state.header.phase == PLAYING && round_ready(state, state.header.round_started_at) {
        let now = state.header.round_started_at;
        advance_round(state, now).expect("advance");
    }
    rejected
}

/// A clearly useful order left on the table: a resource improvement or a city founding.
fn useful_left(state: &MatchState, seat: u8, now: i64) -> u32 {
    if state.realms[usize::from(seat)].orders_left == 0 {
        return 0;
    }
    for tile in 0..state.tile_count() as u16 {
        for what in [FARM, LUMBER, MINE] {
            if check(state, seat, &Order::Build { tile, what }, now).is_ok() {
                eprintln!("round {} seat {seat}: left build {what} at {tile} orders {}", state.header.round, state.realms[usize::from(seat)].orders_left);
                for c in bots::ranked_candidates(state, seat, now).iter().filter(|c| matches!(c.order, Order::Build { what: 1, .. })).take(6) {
                    eprintln!("   {:?} {} {:?}", c.order, c.score, check(state, seat, &c.order, now));
                }
                return 1;
            }
        }
    }
    0
}

fn play(seats: u8, mode: u8, team: u8, length: u8, seed: u32) -> (u32, u32) {
    let mut state = new_match(seats, mode, team, length, seed);
    let (mut rejected, mut wasted) = (0, 0);
    for _ in 0..u32::from(length) + 2 {
        if state.header.phase != PLAYING {
            break;
        }
        rejected += play_round(&mut state, &mut wasted);
    }
    assert_eq!(state.header.phase, FINISHED, "seed {seed} seats {seats} did not finish");
    (rejected, wasted)
}

#[test]
fn bot_orders_are_legal_in_sequence() {
    let mut rejected = 0;
    let mut wasted = 0;
    for seed in 0..12u32 {
        for seats in 2..=8u8 {
            let (r, w) = play(seats, CROWN, 0, LENGTHS[(seed % 3) as usize], seed * 31 + 7);
            rejected += r;
            wasted += w;
        }
    }
    assert_eq!(rejected, 0);
    assert_eq!(wasted, 0);
}

#[test]
fn banners_matches_finish() {
    for seed in 0..6u32 {
        for (seats, team) in [(4u8, 2u8), (6, 3), (8, 4), (6, 2), (8, 2)] {
            let (r, _) = play(seats, BANNERS, team, LENGTHS[1], seed + 100);
            assert_eq!(r, 0);
        }
    }
}

#[test]
fn plan_turn_is_deterministic() {
    let state = new_match(6, CROWN, 0, 18, 42);
    let now = state.header.round_started_at;
    let mut a = [Order::EndTurn; bots::MAX_ORDERS];
    let mut b = [Order::EndTurn; bots::MAX_ORDERS];
    for seat in 0..6 {
        let n = bots::plan_turn(&state, seat, now, &mut a);
        let m = bots::plan_turn(&state, seat, now, &mut b);
        assert_eq!(a[..n], b[..m]);
    }
}

#[test]
fn counsel_gives_up_to_three_sentences() {
    let mut state = new_match(6, CROWN, 0, 18, 77);
    let mut wasted = 0;
    for _ in 0..7 {
        play_round(&mut state, &mut wasted);
    }
    for seat in 0..6u8 {
        let mut lines = Vec::new();
        bots::counsel(&state, seat, &mut lines);
        assert_eq!(state.is_living(seat), !lines.is_empty());
        assert!(lines.len() <= 3);
        for line in &lines {
            assert!(line.ends_with('.') && line.len() > 10, "{line}");
        }
    }
}
