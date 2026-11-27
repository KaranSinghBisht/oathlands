use super::*;
use crate::memo::{encode, Memo};

const T0: i64 = 1_795_000_000;
const AGENT_KEY: [u8; 32] = [5; 32];
const CREATOR: [u8; 32] = [1; 32];
const SEED: [u8; 32] = [0x5A; 32];

/// Plays a match the way the program and relay do, calling the engine directly, and writes the memo log.
struct Chain {
    state: Box<MatchState>,
    now: i64,
    log: Vec<(String, i64)>,
}

impl Chain {
    fn record(&mut self, nonce: u32, steps: Vec<Step>) {
        self.log.push((encode(&Memo { nonce, steps }).unwrap(), self.now));
    }

    fn lobby(seats: u8) -> Self {
        let cfg = Config { mode: 0, team_size: 0, seats_total: seats, agents_required: 1, bots_fill: true, map_size: NONE, rounds_total: 12 };
        let mut state = boxed_zeroed();
        init(&mut state, cfg, CREATOR, T0).unwrap();
        join(&mut state, AGENT_KEY, b"Scout", T0).unwrap();
        let mut chain = Chain { state, now: T0, log: Vec::new() };
        let create = Step::Create { cfg, creator: CREATOR, rules: RULES_VERSION };
        chain.record(0, vec![create, Step::Join { authority: AGENT_KEY, callsign: b"Scout".to_vec() }]);
        chain.now += 2;
        pick_realm(&mut chain.state, 0, 2).unwrap();
        chain.record(1, vec![Step::Pick { seat: 0, realm: 2 }]);
        chain
    }

    fn start(&mut self) {
        self.now += 3;
        start(&mut self.state, SEED, self.now).unwrap();
        self.record(0, vec![Step::Start]);
        while self.state.header.phase == GENERATING {
            self.now += 1;
            let cursor = self.state.header.gen_cursor;
            generate(&mut self.state, 16, &SEED, self.now).unwrap();
            self.record(u32::from(cursor), vec![Step::Generate { max_steps: 16, seed: SEED }]);
        }
    }

    /// One seat's planned turn. The agent seat sends each order alone with a reason; a bot seat sends its plan in
    /// one stewarded transaction. With `hold`, the agent leaves its turn open so the round times out.
    fn turn(&mut self, seat: u8, hold: bool) {
        let mut plan = [Order::EndTurn; bots::MAX_ORDERS];
        let n = bots::plan_turn(&self.state, seat, self.now, &mut plan);
        let agent = self.state.seats[usize::from(seat)].kind == AGENT;
        let mut steps = Vec::new();
        for &order in plan[..n].iter().filter(|o| !(hold && **o == Order::EndTurn)) {
            let nonce = self.state.realms[usize::from(seat)].move_counter;
            if apply(&mut self.state, seat, order, self.now).is_err() {
                break;
            }
            record_finished_at(&mut self.state, self.now);
            let why = agent.then(|| format!("order {nonce} for the realm"));
            let step = Step::Order { seat, steward: !agent, order, why, why_dropped: false };
            if agent {
                self.record(nonce, vec![step]);
            } else {
                steps.push(step);
            }
            if self.state.header.phase != PLAYING {
                break;
            }
        }
        if !steps.is_empty() {
            self.record(0, steps);
        }
    }

    fn round(&mut self) {
        let round = self.state.header.round;
        for seat in 0..self.state.seat_count() as u8 {
            if self.state.header.round != round || self.state.header.phase != PLAYING {
                return;
            }
            if self.state.is_living(seat) && self.state.realms[usize::from(seat)].ended == 0 {
                self.now += 1;
                self.turn(seat, round == 3 && seat == 0);
            }
        }
        if self.state.header.round == round && self.state.header.phase == PLAYING {
            self.now += engine::data::TIMEOUT;
            let before = self.state.header.event_seq;
            advance_round(&mut self.state, self.now).unwrap();
            assert!(self.state.header.event_seq > before);
            record_finished_at(&mut self.state, self.now);
            self.record(u32::from(round), vec![Step::Advance]);
        }
    }
}

fn replay(log: &[(String, i64)], seed: &[u8]) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    for (memo, now) in log {
        bytes = replay_apply(&bytes, memo, *now, seed)?;
    }
    Ok(bytes)
}

#[test]
fn a_logged_match_replays_to_identical_bytes() {
    for seats in [4u8, 8] {
        let mut chain = Chain::lobby(seats);
        chain.start();
        for _ in 0..40 {
            if chain.state.header.phase != PLAYING {
                break;
            }
            chain.round();
        }
        assert_eq!(chain.state.header.phase, FINISHED, "{seats} seats");
        assert!(chain.log.len() > 20);
        let replayed = replay(&chain.log, &SEED).unwrap();
        assert_eq!(replayed, encode_state(&chain.state), "{seats} seats");
    }
}

fn encode_state(state: &MatchState) -> Vec<u8> {
    engine::bytes(state).to_vec()
}

#[test]
fn single_steps_match_whole_transactions() {
    let mut chain = Chain::lobby(4);
    chain.start();
    chain.round();
    let mut whole = Vec::new();
    let mut stepped = Vec::new();
    for (memo, now) in &chain.log {
        whole = replay_apply(&whole, memo, *now, &SEED).unwrap();
        let count = memo::decode(memo).unwrap().steps.len();
        for i in 0..count {
            stepped = replay_step(&stepped, memo, i, *now, &SEED).unwrap().0;
        }
        assert_eq!(whole, stepped);
    }
}

#[test]
fn an_inconsistent_log_is_refused() {
    let mut chain = Chain::lobby(4);
    chain.start();
    assert!(replay(&chain.log, &[]).unwrap_err().contains("seed"));
    assert!(replay(&chain.log, &[0x11; 32]).unwrap_err().contains("seed"));
    assert!(replay(&chain.log[1..], &SEED).unwrap_err().contains("before it was created"));
    let twice = [chain.log[0].clone(), chain.log[0].clone()];
    assert!(replay(&twice, &SEED).unwrap_err().contains("already exists"));
    let early = [chain.log[0].clone(), chain.log[2].clone()];
    assert!(replay(&early, &SEED).is_err(), "a start before the lobby is ready must be refused");
    let stranger = encode(&Memo { nonce: 0, steps: vec![Step::Order { seat: 0, steward: true, order: Order::EndTurn, why: None, why_dropped: false }] }).unwrap();
    let bytes = replay(&chain.log, &SEED).unwrap();
    assert!(replay_apply(&bytes, &stranger, chain.now, &SEED).unwrap_err().contains("could not have signed"));
}

#[test]
fn a_log_from_earlier_rules_is_refused_plainly() {
    let mut chain = Chain::lobby(4);
    chain.start();
    let mut memo = memo::decode(&chain.log[0].0).unwrap();
    assert_eq!(memo_rules(&chain.log[0].0), Some(RULES_VERSION));
    assert_eq!(memo_rules(&chain.log[1].0), None);
    if let Step::Create { rules, .. } = &mut memo.steps[0] {
        *rules = 1;
    }
    let old = encode(&memo).unwrap();
    assert_eq!(memo_rules(&old), Some(1));
    let mut log = chain.log.clone();
    log[0].0 = old;
    let error = replay(&log, &SEED).unwrap_err();
    assert!(error.contains("earlier rules") && error.contains("cannot be replayed"), "{error}");
}

#[test]
fn an_abdicated_seat_is_replayed_only_through_the_steward() {
    let mut chain = Chain::lobby(4);
    chain.start();
    let order = |steward: bool, order: Order| {
        encode(&Memo { nonce: 0, steps: vec![Step::Order { seat: 0, steward, order, why: None, why_dropped: false }] }).unwrap()
    };
    let bytes = replay(&chain.log, &SEED).unwrap();
    assert!(replay_apply(&bytes, &order(true, Order::EndTurn), chain.now, &SEED).unwrap_err().contains("could not have signed"));
    let abdicated = replay_apply(&bytes, &order(false, Order::Abdicate), chain.now, &SEED).unwrap();
    let direct = replay_apply(&abdicated, &order(false, Order::EndTurn), chain.now, &SEED);
    assert!(direct.unwrap_err().contains("could not have signed"), "the former agent's key no longer controls the seat");
    assert!(replay_apply(&abdicated, &order(true, Order::EndTurn), chain.now, &SEED).is_ok());
}

#[test]
fn orders_report_the_published_event() {
    let mut chain = Chain::lobby(4);
    chain.start();
    let bytes = replay(&chain.log, &SEED).unwrap();
    let memo = encode(&Memo { nonce: 0, steps: vec![Step::Order { seat: 0, steward: false, order: Order::EndTurn, why: None, why_dropped: false }] }).unwrap();
    let before = crate::text::decode(&bytes).unwrap().header.event_seq;
    let (after, seq) = replay_step(&bytes, &memo, 0, chain.now, &SEED).unwrap();
    assert_eq!(seq, before + 1);
    assert_eq!(crate::text::decode(&after).unwrap().header.event_seq, seq);
}
