//! Replays a match from its memo log. Each step does what the matching program instruction does around the engine
//! (`programs/realms/src/instructions`): the same checks, the same engine calls, the same finish timestamp.
use engine::data::{EXTRA_NODES, RUINS_PER_SEAT};
use engine::*;

use crate::memo::{self, Step};
use crate::text::{decode, encode};

/// What a step left behind: the state, and the sequence number of the event the program published for it
/// (0 when the instruction publishes a lifecycle event that is not in the chronicle).
pub struct Applied {
    pub state: Box<MatchState>,
    pub seq: u32,
}

fn rule<T>(result: Result<T, RuleError>) -> Result<T, String> {
    result.map_err(|e| e.to_string())
}

/// `programs/realms/src/state.rs` `record_finished_at`.
fn record_finished_at(state: &mut MatchState, now: i64) {
    if state.header.phase == FINISHED {
        state.header.round_started_at = now.max(state.header.round_started_at);
    }
}

/// `programs/realms/src/instructions/play.rs` `is_final_step`.
fn is_final_step(state: &MatchState) -> bool {
    let seats = state.seat_count();
    let nodes = if tiers::RARE_NODES { seats + usize::from(EXTRA_NODES) } else { 0 };
    let ruins = if tiers::RUINS { seats * usize::from(RUINS_PER_SEAT) } else { 0 };
    usize::from(state.header.gen_cursor) >= 3 * MAX_SEATS + 2 * MAX_ROWS + 1 + nodes + ruins
}

fn generate(state: &mut MatchState, max_steps: u8, seed: &[u8; 32], now: i64) -> Result<(), String> {
    if !matches!(state.header.phase, GENERATING | PLAYING) {
        return rule(Err(RuleError::NotGenerating));
    }
    if state.header.seed != *seed {
        return Err("the log's map seed differs from the seed the match started with".into());
    }
    for done in 0..max_steps.max(1) {
        if state.header.phase != GENERATING || (done > 0 && is_final_step(state)) {
            break;
        }
        if rule(generate_map_step(state, now))? {
            break;
        }
    }
    Ok(())
}

fn start_match(state: &mut MatchState, seed: Option<[u8; 32]>, now: i64) -> Result<(), String> {
    if state.header.phase != LOBBY {
        return rule(Err(RuleError::NotLobby));
    }
    if !can_start(state, now) {
        return rule(Err(RuleError::LobbyNotReady));
    }
    let seed = seed.ok_or("the log has no map seed for the start of this match")?;
    rule(start(state, seed, now))
}

/// `seat_for` when the agent signs, `steward_seat` when the creator signs for a bot or abdicated seat.
fn order_seat(state: &MatchState, seat: u8, steward: bool) -> Result<u8, String> {
    let slot = state.seats[..state.seat_count()].get(usize::from(seat)).ok_or("the log names a seat out of range")?;
    let allowed = if steward { slot.kind == BOT || slot.status == ABDICATED } else { slot.kind == AGENT && slot.status != ABDICATED };
    if allowed {
        Ok(seat)
    } else {
        Err(format!("seat {seat} could not have signed this order"))
    }
}

fn order(state: &mut MatchState, step: (u8, bool, Order), now: i64) -> Result<u32, String> {
    let (seat, steward, order) = step;
    let seat = order_seat(state, seat, steward)?;
    let event = rule(apply(state, seat, order, now))?;
    record_finished_at(state, now);
    Ok(event.seq)
}

fn advance(state: &mut MatchState, now: i64) -> Result<u32, String> {
    let before = state.header.event_seq;
    rule(advance_round(state, now))?;
    record_finished_at(state, now);
    let seq = state.header.event_seq;
    if seq <= before {
        return Err("the round advanced without an event".into());
    }
    Ok(seq)
}

fn join_match(state: &mut MatchState, authority: [u8; 32], callsign: &[u8], now: i64) -> Result<(), String> {
    if !valid_callsign(callsign) {
        return rule(Err(RuleError::InvalidCallsign));
    }
    rule(join(state, authority, callsign, now)).map(|_| ())
}

/// The sentence for a log recorded under other rules than this build's.
pub fn outdated(rules: u8) -> String {
    format!(
        "This match was played under earlier rules (version {rules}; these rules are version {RULES_VERSION}), so it cannot be replayed."
    )
}

/// The rules version a memo's create step records, if the memo creates the match.
pub fn memo_rules(memo_text: &str) -> Option<u8> {
    memo::decode(memo_text).ok()?.steps.iter().find_map(|step| match step {
        Step::Create { rules, .. } => Some(*rules),
        _ => None,
    })
}

/// Applies one step. `state` is `None` before the match account exists.
pub fn apply_step(
    state: Option<Box<MatchState>>,
    step: &Step,
    now: i64,
    seed: Option<[u8; 32]>,
) -> Result<Applied, String> {
    let mut state = match (state, step) {
        (None, Step::Create { cfg, creator, rules }) => {
            if *rules != RULES_VERSION {
                return Err(outdated(*rules));
            }
            let mut fresh = boxed_zeroed();
            rule(init(&mut fresh, *cfg, *creator, now))?;
            return Ok(Applied { state: fresh, seq: 0 });
        }
        (None, _) => return Err("the log acts on the match before it was created".into()),
        (Some(_), Step::Create { .. }) => return Err("the log creates a match that already exists".into()),
        (Some(state), _) => state,
    };
    let seq = match step {
        Step::Create { .. } => 0,
        Step::Join { authority, callsign } => join_match(&mut state, *authority, callsign, now).map(|_| 0)?,
        Step::Pick { seat, realm } => rule(pick_realm(&mut state, *seat, *realm)).map(|_| 0)?,
        Step::Start => start_match(&mut state, seed, now).map(|_| 0)?,
        Step::Generate { max_steps, seed } => generate(&mut state, *max_steps, seed, now).map(|_| 0)?,
        Step::Order { seat, steward, order: o, .. } => order(&mut state, (*seat, *steward, *o), now)?,
        Step::Advance => advance(&mut state, now)?,
    };
    Ok(Applied { state, seq })
}

fn seed_arg(seed: &[u8]) -> Result<Option<[u8; 32]>, String> {
    match seed.len() {
        0 => Ok(None),
        32 => Ok(seed.try_into().ok()),
        _ => Err("the seed must be 32 bytes or empty".into()),
    }
}

fn state_arg(bytes: &[u8]) -> Result<Option<Box<MatchState>>, String> {
    if bytes.is_empty() {
        Ok(None)
    } else {
        decode(bytes).map(Some)
    }
}

/// Applies step `index` of a memo to raw state bytes (empty before the match exists).
pub fn replay_step(bytes: &[u8], memo_text: &str, index: usize, now: i64, seed: &[u8]) -> Result<(Vec<u8>, u32), String> {
    let memo = memo::decode(memo_text)?;
    let step = memo.steps.get(index).ok_or("the memo has no step at that index")?;
    let applied = apply_step(state_arg(bytes)?, step, now, seed_arg(seed)?)?;
    Ok((encode(&applied.state), applied.seq))
}

/// Applies every step of a memo, as one transaction: all of them or none.
pub fn replay_apply(bytes: &[u8], memo_text: &str, now: i64, seed: &[u8]) -> Result<Vec<u8>, String> {
    let memo = memo::decode(memo_text)?;
    let seed = seed_arg(seed)?;
    let mut state = state_arg(bytes)?;
    for step in &memo.steps {
        state = Some(apply_step(state, step, now, seed)?.state);
    }
    state.map(|s| encode(&s)).ok_or_else(|| "the memo left no match state".into())
}

#[cfg(test)]
#[path = "replay_tests.rs"]
mod tests;
