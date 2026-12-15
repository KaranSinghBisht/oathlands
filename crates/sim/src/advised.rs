//! `--adviser`: seat 0 is led only by its advisers, the way the relay's `follow_counsel` leads an agent: read
//! `bots::advise`, carry out the first entry that is not grave (war is the agent's own call), read the plan again,
//! until the plan's next step is `end_turn`. House bots play the other seats. The same seeds are then played with a
//! house bot in seat 0, and with a house bot that has the advisers' temperament. Seat 0's realm is the match index
//! modulo 8, so every realm is tried equally. `--relay-order` plays the house bots as the relay cranks them.
use engine::*;
use rayon::prelude::*;

use crate::advised_log::{self, SeatLog, Watch};
use crate::cli::Options;
use crate::runner::seed_bytes;

/// Steps seat 0 may take in one turn before the run calls it a loop.
const STEP_LIMIT: usize = 40;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Lead {
    Advisers,
    /// A house bot with the temperament the match gave seat 0.
    HouseBot,
    /// A house bot with the advisers' temperament, on the full state: the adviser without fog, fairness, bans or
    /// step-at-a-time replanning.
    HouseAdviserTemper,
}

/// One match played three ways.
#[derive(serde::Serialize)]
pub struct Row {
    pub index: u32,
    pub advised: SeatLog,
    pub house: SeatLog,
    pub tempered: SeatLog,
}

pub fn setup(options: &Options, index: u32) -> Result<Box<MatchState>, RuleError> {
    let mut state = engine::boxed_zeroed();
    let cfg = Config {
        mode: CROWN,
        team_size: 0,
        seats_total: options.seats,
        agents_required: 1,
        bots_fill: true,
        map_size: options.map,
        rounds_total: options.length,
    };
    let now = 1_000;
    init(&mut state, cfg, [9; 32], now)?;
    join(&mut state, [7; 32], b"adviser-led", now)?;
    pick_realm(&mut state, 0, (index % 8) as u8)?;
    start(&mut state, seed_bytes(options.seed, index), now)?;
    for _ in 0..512 {
        if generate_map_step(&mut state, now)? {
            return Ok(state);
        }
    }
    Err(RuleError::BadMap)
}

fn open(state: &MatchState, seat: u8) -> bool {
    state.header.phase == PLAYING && state.is_living(seat) && state.realms[usize::from(seat)].ended == 0
}

/// One `follow_counsel` call: the first entry the relay would carry out, else the turn's end.
/// The diplomatic kind of an order, as `--skip-diplomacy` names it.
fn diplomatic_kind(order: &Order) -> Option<&'static str> {
    match order {
        Order::ProposeTreaty { .. } => Some("propose"),
        Order::AnswerTreaty { .. } => Some("answer"),
        Order::RenounceAlliance { .. } => Some("renounce"),
        Order::SendTribute { .. } => Some("tribute"),
        Order::DeclareWar { .. } => Some("war"),
        _ => None,
    }
}

fn counsel_step(state: &MatchState, seat: u8, now: i64, log: &mut SeatLog, trace: bool, skip: &[String], war: bool) -> Vec<(Order, String)> {
    let started = std::time::Instant::now();
    let plan = bots::advise(state, seat, now);
    let micros = started.elapsed().as_micros() as u64;
    log.advise_micros += micros;
    log.advise_micros_max = log.advise_micros_max.max(micros);
    log.advise_calls.push(micros as u32);
    log.grave_seen += u32::from(plan.iter().any(|a| a.grave));
    log.re_offers += crate::advised_checks::re_offers(state, seat, &plan);
    log.shut_in_war += u32::from(plan.iter().any(|a| a.grave && a.because.starts_with("your land is shut in")));
    log.ungrave_unfit += u32::from(!legal_in_order(state, seat, now, &plan));
    log.delegable_unfit += u32::from(!delegable_in_order(state, seat, now, &plan));
    log.routine_unfit += u32::from(!routine_in_order(state, seat, now, &plan));
    let skipped = |order: &Order| diplomatic_kind(order).is_some_and(|k| skip.iter().any(|s| s == k));
    let mut steps: Vec<(Order, String)> = plan
        .iter()
        .filter(|a| (war || !a.grave) && !skipped(&a.order) && a.order != Order::EndTurn)
        .filter(|a| war || !matches!(a.order, Order::DeclareWar { .. }))
        .map(|a| (a.order, a.because.clone()))
        .collect();
    if trace {
        crate::advised_trace::step(state, seat, now, &plan);
    }
    steps.push((Order::EndTurn, String::new()));
    steps
}

/// Whether the plan's entries apply in order on the real state.
fn legal_in_order(state: &MatchState, seat: u8, now: i64, plan: &[bots::Advice]) -> bool {
    let mut copy = engine::boxed_zeroed();
    *copy = *state;
    plan.iter().all(|a| apply(&mut copy, seat, a.order, now).is_ok())
}

/// Whether the plan's entries apply in order with the grave ones left out, as `follow_counsel` carries them out.
fn delegable_in_order(state: &MatchState, seat: u8, now: i64, plan: &[bots::Advice]) -> bool {
    let mut copy = engine::boxed_zeroed();
    *copy = *state;
    plan.iter().filter(|a| !a.grave).all(|a| apply(&mut copy, seat, a.order, now).is_ok())
}

/// Whether the plan's routine entries apply in order with every diplomatic entry left out.
fn routine_in_order(state: &MatchState, seat: u8, now: i64, plan: &[bots::Advice]) -> bool {
    let mut copy = engine::boxed_zeroed();
    *copy = *state;
    plan.iter().filter(|a| diplomatic_kind(&a.order).is_none()).all(|a| apply(&mut copy, seat, a.order, now).is_ok())
}

/// One `follow_counsel` call carried out; returns the order applied.
fn advised_step(state: &mut MatchState, now: i64, watch: &mut Watch, trace: bool) -> Option<Order> {
    let skip = watch.skip.clone();
    let steps = counsel_step(state, 0, now, &mut watch.log, trace, &skip, watch.take_war);
    watch.log.steps += 1;
    for (order, because) in steps {
        match check(state, 0, &order, now) {
            Ok(()) => {
                watch.because = because;
                watch.order(state, order);
                let _ = apply(state, 0, order, now);
                return Some(order);
            }
            Err(error) if trace => crate::advised_trace::refused(order, error),
            Err(_) => {}
        }
        watch.log.refused += 1;
    }
    None
}

/// Seat 0's turn, one `follow_counsel` call at a time, until its own `end_turn` (which may close the round).
fn advised_turn(state: &mut MatchState, now: i64, watch: &mut Watch, trace: bool) {
    let round = state.header.round;
    for _ in 0..STEP_LIMIT {
        if !open(state, 0) || state.header.round != round {
            return;
        }
        if advised_step(state, now, watch, trace) == Some(Order::EndTurn) {
            return;
        }
    }
    if open(state, 0) && state.header.round == round {
        watch.log.loops += 1;
        watch.order(state, Order::EndTurn);
        let _ = apply(state, 0, Order::EndTurn, now);
    }
}

fn bot_turn(state: &mut MatchState, seat: u8, now: i64, watch: Option<&mut Watch>) {
    let mut orders = [Order::EndTurn; bots::MAX_ORDERS];
    let n = bots::plan_turn(state, seat, now, &mut orders);
    let mut watch = watch;
    for order in &orders[..n] {
        let legal = check(state, seat, order, now).is_ok();
        if let Some(w) = watch.as_deref_mut() {
            if legal {
                w.order(state, *order);
            } else {
                w.log.refused += 1;
            }
        }
        let _ = apply(state, seat, *order, now);
    }
}

fn seat_zero(state: &mut MatchState, lead: Lead, now: i64, watch: &mut Watch, trace: bool) {
    watch.turn_start(state);
    match lead {
        Lead::Advisers => advised_turn(state, now, watch, trace),
        Lead::HouseBot | Lead::HouseAdviserTemper => bot_turn(state, 0, now, Some(watch)),
    }
}

/// The sim's order: seats in turn, starting with a different seat each round.
fn rotating_round(state: &mut MatchState, lead: Lead, watch: &mut Watch, trace: bool) {
    let n = state.seat_count() as u8;
    let first = state.header.round % n;
    let now = state.header.round_started_at;
    for k in 0..n {
        let seat = (first + k) % n;
        if !open(state, seat) {
            continue;
        }
        if seat == 0 {
            seat_zero(state, lead, now, watch, trace);
        } else {
            bot_turn(state, seat, now, None);
        }
    }
}

/// The relay's order (`app/api/_lib/crank.ts`): every house bot plans from the same snapshot as the round opens and
/// its orders land before the agent's first step; an order a rival's move made illegal is lost.
fn relay_round(state: &mut MatchState, lead: Lead, watch: &mut Watch, trace: bool) {
    let now = state.header.round_started_at;
    let mut snapshot = engine::boxed_zeroed();
    *snapshot = *state;
    for seat in 1..state.seat_count() as u8 {
        if !open(&snapshot, seat) {
            continue;
        }
        let mut orders = [Order::EndTurn; bots::MAX_ORDERS];
        let n = bots::plan_turn(&snapshot, seat, now, &mut orders);
        for order in &orders[..n] {
            watch.log.rivals_refused += u32::from(apply(state, seat, *order, now).is_err());
        }
        if open(state, seat) {
            let _ = apply(state, seat, Order::EndTurn, now);
        }
    }
    if open(state, 0) {
        seat_zero(state, lead, now, watch, trace);
    }
}

fn play_round(state: &mut MatchState, options: &Options, lead: Lead, watch: &mut Watch, trace: bool) {
    if options.relay_order {
        relay_round(state, lead, watch, trace);
    } else {
        rotating_round(state, lead, watch, trace);
    }
}

/// Plays one match with seat 0 led as given.
pub fn play(options: &Options, index: u32, lead: Lead, trace: bool) -> Option<SeatLog> {
    let state = setup(options, index).ok()?;
    Some(play_from(state, options, lead, trace))
}

/// Plays a match on from `state` (generated, before any order) with seat 0 led as given.
pub fn play_from(mut state: Box<MatchState>, options: &Options, lead: Lead, trace: bool) -> SeatLog {
    if lead == Lead::HouseAdviserTemper {
        state.seats[0].temperament = bots::profile::adviser_temper(state.seats[0].realm);
    }
    let mut watch = Watch::default();
    watch.skip = options.skip.clone();
    watch.take_war = options.take_war;
    for _ in 0..usize::from(state.header.rounds_total) + 2 {
        if state.header.phase != PLAYING {
            break;
        }
        let round = state.header.round;
        play_round(&mut state, options, lead, &mut watch, trace);
        watch.round_end(&state, round);
        if trace {
            crate::advised_trace::round_end(&state, round);
        }
        let now = state.header.round_started_at;
        if state.header.phase == PLAYING && round_ready(&state, now) {
            let _ = advance_round(&mut state, now);
        }
    }
    let mut log = watch.log;
    advised_log::finish(&state, &mut log);
    log
}

/// Every match, three ways, by index.
pub fn run_all(options: &Options) -> Vec<Row> {
    (0..options.matches)
        .into_par_iter()
        .filter_map(|index| {
            Some(Row {
                index,
                advised: play(options, index, Lead::Advisers, false)?,
                house: play(options, index, Lead::HouseBot, false)?,
                tempered: play(options, index, Lead::HouseAdviserTemper, false)?,
            })
        })
        .collect()
}
