//! Plays one bot-only match and records what the balance report needs.
use engine::victory::RENOWN;
use engine::*;
use serde::Serialize;

use crate::cli::Options;
use crate::tracker::Tracker;

const NOW: i64 = 1_000_000;

#[derive(Clone, Debug, Default, Serialize)]
pub struct SeatResult {
    pub seat: u8,
    pub realm: u8,
    pub temper: u8,
    pub won: bool,
    pub renown: i32,
    pub techs: u8,
    pub age: u8,
    pub tiles: u16,
    pub cities: u8,
    pub second_city: Option<u8>,
    pub age2: Option<u8>,
    pub age3: Option<u8>,
    pub eliminated: Option<u8>,
    /// Rounds of the mid-game (`tracker::MID_GAME`) this realm ended alive and at war with someone.
    pub war_rounds: u8,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct MatchResult {
    pub seeds: u64,
    pub seats: Vec<SeatResult>,
    pub victory_kind: u8,
    pub final_round: u8,
    pub rounds_total: u8,
    pub first_battle: Option<u8>,
    pub first_contact: Option<u8>,
    pub first_war: Option<u8>,
    pub first_capture: Option<u8>,
    pub lead_changes: u32,
    pub battles: u32,
    pub captures: u32,
    pub wars: u32,
    pub pillages: u32,
    pub eliminations: u32,
    pub capital_falls: u32,
    pub oaths_broken: u32,
    pub treaties: u32,
    /// Chancellor oath breaks in the last three rounds, and who broke one.
    pub betrayals: u32,
    pub betrayer: Option<u8>,
    /// A Chancellor entered the last three rounds within a capital's Renown of the lead with a sworn partner.
    pub betrayal_chance: bool,
    /// Alliances, truces and warring pairs alive at the end of each round.
    pub alliances: Vec<u8>,
    pub truces: Vec<u8>,
    pub war_pairs: Vec<u8>,
    /// The most alliances one realm held at once.
    pub most_alliances: u8,
    /// The largest share of land any realm held at the end of each round, in percent.
    pub land_peaks: Vec<u8>,
    pub rejected: u32,
    pub panicked: bool,
    pub unfinished: bool,
}

impl MatchResult {
    pub fn decided_early(&self) -> bool {
        self.victory_kind != RENOWN && self.victory_kind != 0 && self.final_round < self.rounds_total
    }

    pub fn early_elimination(&self) -> bool {
        self.seats.iter().any(|s| s.eliminated.is_some_and(|r| r < 6))
    }
}

pub fn seed_bytes(base: u64, index: u32) -> [u8; 32] {
    let mut x = base ^ (u64::from(index) << 32) ^ 0x9E37_79B9_7F4A_7C15;
    let mut out = [0u8; 32];
    for chunk in out.chunks_mut(8) {
        x = x.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = x;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        chunk.copy_from_slice(&(z ^ (z >> 31)).to_le_bytes());
    }
    out
}

pub fn setup(options: &Options, seed: [u8; 32]) -> Result<Box<MatchState>, RuleError> {
    let mut state = engine::boxed_zeroed();
    let cfg = Config {
        mode: options.mode,
        team_size: options.team_size,
        seats_total: options.seats,
        agents_required: 0,
        bots_fill: true,
        map_size: options.map,
        rounds_total: options.length,
    };
    init(&mut state, cfg, [1; 32], NOW)?;
    start(&mut state, seed, NOW)?;
    for _ in 0..512 {
        if generate_map_step(&mut state, NOW)? {
            return Ok(state);
        }
    }
    Err(RuleError::BadMap)
}

pub fn run(options: &Options, index: u32) -> MatchResult {
    let seed = seed_bytes(options.seed, index);
    let mut result = MatchResult { seeds: options.seed + u64::from(index), ..Default::default() };
    let Ok(mut state) = setup(options, seed) else {
        result.unfinished = true;
        return result;
    };
    result.rounds_total = state.header.rounds_total;
    result.seats = (0..state.seat_count() as u8)
        .map(|s| SeatResult {
            seat: s,
            realm: state.seats[usize::from(s)].realm,
            temper: state.seats[usize::from(s)].temperament,
            ..Default::default()
        })
        .collect();
    let telling = options.story == Some(index);
    let mut tracker = Tracker::telling(telling);
    if telling {
        println!("{}", crate::story::opening(&state));
    }
    for _ in 0..usize::from(state.header.rounds_total) + 2 {
        if state.header.phase != PLAYING {
            break;
        }
        result.rejected += play_round(&mut state, &mut tracker, &mut result, options.trace == Some(index));
        tracker.round_end(&state, &mut result);
        for line in tracker.story.iter_mut().flat_map(std::mem::take) {
            println!("{line}");
        }
        if options.trace == Some(index) {
            crate::trace::round(&state);
            crate::trace::attacks(&state);
        }
    }
    finish(&state, &mut result, tracker.lead_changes);
    result
}

fn play_round(state: &mut MatchState, tracker: &mut Tracker, result: &mut MatchResult, trace: bool) -> u32 {
    let n = state.seat_count() as u8;
    let first = state.header.round % n;
    let mut rejected = 0;
    for k in 0..n {
        let seat = (first + k) % n;
        if state.header.phase != PLAYING || !state.is_living(seat) || state.realms[usize::from(seat)].ended != 0 {
            continue;
        }
        let now = state.header.round_started_at;
        let mut orders = [Order::EndTurn; bots::MAX_ORDERS];
        let count = bots::plan_turn(state, seat, now, &mut orders);
        if trace {
            crate::trace::orders(state, seat, &orders[..count]);
        }
        for order in &orders[..count] {
            if trace && matches!(order, Order::Move { .. }) {
                println!("    before {order:?}: {}", bots::explain(state, seat, now));
            }
            if apply(state, seat, *order, now).is_err() {
                rejected += 1;
            }
            tracker.scan(state, result);
        }
    }
    let now = state.header.round_started_at;
    if state.header.phase == PLAYING && round_ready(state, now) {
        if advance_round(state, now).is_err() {
            rejected += 1;
        }
        tracker.scan(state, result);
    }
    rejected
}

fn finish(state: &MatchState, result: &mut MatchResult, lead_changes: u32) {
    result.lead_changes = lead_changes;
    result.final_round = state.header.round;
    result.victory_kind = state.header.victory_kind;
    result.unfinished = state.header.phase != FINISHED;
    for s in &mut result.seats {
        s.renown = renown(state, s.seat);
        let i = usize::from(s.seat);
        s.techs = state.realms[i].techs.iter().sum();
        s.age = state.realms[i].age;
        s.tiles = state.tiles[..state.tile_count()].iter().filter(|t| t.owner == s.seat).count() as u16;
        s.cities = state.cities.iter().filter(|c| c.owner == s.seat).count() as u8;
        let team = state.seats[usize::from(s.seat)].team;
        s.won = if state.header.mode == BANNERS {
            state.header.winner_team != NONE && team == state.header.winner_team
        } else {
            state.header.winner_seat == s.seat
        };
    }
}
