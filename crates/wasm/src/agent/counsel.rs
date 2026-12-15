//! `counsel`: the advisers' advice for the rest of the turn as manifest actions with exact string parameters, and up
//! to three notes. It comes in two lists. `plan` holds only the routine steps `follow_counsel` carries out (Orders,
//! Council, trade, the closing `end_turn`, or the lobby's pick and wait). `decisions` holds what is the agent's own
//! call (war, treaty offers and answers, tribute, renouncing an alliance), in the advisers' order of preference.
//! Every plan entry goes through `parse_action` on the state as it will be once the plan entries before it are
//! applied with none of the decisions taken, so copying the plan in order is always a legal call. Each decision is
//! legal on the state as read, taken in the listed order.
use engine::*;
use serde_json::{json, Map, Value};

use crate::actions::parse_action;
use crate::{orders, text};

pub fn counsel(state: &MatchState, seat: u8, now: i64) -> Value {
    let mut notes = Vec::new();
    // A seat whose result is final (steward, fallen, match over) gets no advice: it can no longer act.
    if super::status(state, seat).0 == "alive" {
        bots::counsel(state, seat, &mut notes);
    }
    if let Some(note) = lobby_note(state, seat) {
        notes.insert(0, note);
    }
    let (plan, decisions) = advice(state, seat, now);
    json!({ "plan": plan, "decisions": decisions, "notes": notes })
}


/// In the lobby: how many agents are still awaited and what happens to their seats when the wait ends, and, for a
/// seat without a realm, that one is chosen for it at the start. The engine gives every seat still empty to a house
/// bot when the match starts, even with bots switched off, so the note says so in those words.
fn lobby_note(state: &MatchState, seat: u8) -> Option<String> {
    if state.header.phase != LOBBY {
        return None;
    }
    let joined = state.seats.iter().filter(|s| s.kind == AGENT).count();
    let left = usize::from(state.header.agents_required).saturating_sub(joined);
    let unpicked = state.seats.get(usize::from(seat)).is_some_and(|s| s.realm == NONE);
    let assign = if unpicked { " Pick a realm before the start, or one is chosen for you." } else { "" };
    if left == 0 {
        return unpicked.then(|| assign.trim_start().to_string());
    }
    let plural = if left == 1 { "" } else { "s" };
    let fill = if state.header.bots_fill != 0 {
        "house bots take any seat still empty when the wait ends."
    } else {
        "bots are off, but a seat still empty when the wait ends goes to a house bot."
    };
    Some(format!("Waiting for {left} more agent{plural} to join; {fill}{assign}"))
}

/// The plan and the decisions for the seat right now: lobby pick, a wait, the rest of the turn, or nothing once it
/// is over. Only an open turn has decisions.
pub fn advice(state: &MatchState, seat: u8, now: i64) -> (Vec<Value>, Vec<Value>) {
    let i = usize::from(seat);
    let Some(s) = state.seats.get(i).filter(|_| i < state.seat_count()) else {
        return (Vec::new(), Vec::new());
    };
    let plan = match state.header.phase {
        LOBBY if usize::from(s.realm) >= strings::REALM_NAMES.len() => {
            let mut out: Vec<Value> = pick(state, seat).into_iter().collect();
            out.push(wait(&lobby_wait_reason(state)));
            out
        }
        LOBBY | GENERATING => vec![wait("the match is about to start")],
        PLAYING if s.status != ALIVE => Vec::new(),
        PLAYING if state.realms[i].ended != 0 => vec![wait("your turn is ended; the next round brings fresh orders")],
        PLAYING => return turn(state, seat, now),
        _ => Vec::new(),
    };
    (plan, Vec::new())
}

fn entry(action: &str, params: Map<String, Value>, because: &str, grave: bool) -> Value {
    let mut value = json!({ "action": action, "params": params, "because": because });
    if grave {
        value["grave"] = Value::Bool(true);
    }
    value
}

fn wait(because: &str) -> Value {
    entry("wait", Map::new(), because, false)
}

/// The lobby wait step's `because`: honest about what is still being awaited. While agent seats are open the 90
/// seconds has not started, so the plan must not claim it has.
fn lobby_wait_reason(state: &MatchState) -> String {
    let joined = state.seats.iter().filter(|s| s.kind == AGENT).count();
    let required = usize::from(state.header.agents_required);
    let left = required.saturating_sub(joined);
    if left > 0 {
        format!("waiting for {left} more agent{} to join; the match starts when they have", if left == 1 { "" } else { "s" })
    } else {
        "the match starts once every ruler has picked, or after 90 seconds".into()
    }
}

/// A forgiving realm still free. Agents that have not picked are each offered a different one (the first unpicked
/// agent the most forgiving, the next the one after), so two agents that follow the plan at the same moment do not
/// both send the same realm, which refuses the slower one.
fn pick(state: &MatchState, seat: u8) -> Option<Value> {
    let seats = &state.seats[..state.seat_count()];
    let taken = |realm: u8| seats.iter().any(|s| s.realm == realm);
    let free: Vec<(u8, &str)> = strings::NEWCOMER_REALMS.iter().copied().filter(|&(r, _)| !taken(r)).collect();
    let ahead = seats[..usize::from(seat).min(seats.len())].iter().filter(|s| s.kind == AGENT && s.realm == NONE).count();
    let &(realm, because) = free.get(ahead).or(free.first())?;
    let mut params = Map::new();
    params.insert("realm".into(), json!(strings::realm_name(realm)));
    Some(entry("pick_realm", params, because, false))
}

/// The advisers' orders sorted into the plan and the decisions. Each list is replayed on its own copy of the state
/// (the plan never sees a decision applied), and an entry that does not read back or apply there is left out.
fn turn(state: &MatchState, seat: u8, now: i64) -> (Vec<Value>, Vec<Value>) {
    let (mut routine, mut chosen) = (engine::boxed_zeroed(), engine::boxed_zeroed());
    *routine = *state;
    *chosen = *state;
    let (mut plan, mut decisions) = (Vec::new(), Vec::new());
    for advice in bots::advise(state, seat, now) {
        // The planner's own test, so the split here and the order it plans in cannot drift apart.
        let decision = bots::is_decision(&advice.order);
        let (sim, list) = if decision { (&mut chosen, &mut decisions) } else { (&mut routine, &mut plan) };
        let Some((action, params)) = action_of(sim, advice.order) else {
            continue;
        };
        if !parses_to(sim, seat, action, &params, &advice.order) || apply(sim, seat, advice.order, now).is_err() {
            continue;
        }
        list.push(entry(action, params, &advice.because, advice.grave));
    }
    if plan.is_empty() {
        plan.push(wait("nothing can be done until the round turns"));
    }
    (plan, decisions)
}

/// The (tile, improvement) of every `build` step in a counsel's plan, for the cities' `canBuild`.
pub fn planned_builds(state: &MatchState, counsel: &Value) -> Vec<(u16, u8)> {
    counsel["plan"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|e| e["action"] == "build")
        .filter_map(|e| {
            let t = bots::names::parse_tile(state, e["params"]["tile"].as_str()?)?;
            let what = strings::IMPROVEMENT_IDS.iter().position(|&id| e["params"]["what"] == id)?;
            Some((t, what as u8))
        })
        .collect()
}

/// Whether the agent-facing call reads back as exactly this order.
fn parses_to(state: &MatchState, seat: u8, action: &str, params: &Map<String, Value>, order: &Order) -> bool {
    let text = Value::Object(params.clone()).to_string();
    parse_action(state, seat, action, &text) == json!({ "order": orders::to_json(order) })
}

fn params(pairs: &[(&str, String)]) -> Map<String, Value> {
    pairs.iter().map(|(k, v)| (k.to_string(), Value::String(v.clone()))).collect()
}

fn id(table: &[&str], index: u8) -> String {
    strings::get(table, usize::from(index)).to_string()
}

/// The manifest action and string parameters for an order (`byte/game.md`, `actions::parse_action`).
pub fn action_of(state: &MatchState, order: Order) -> Option<(&'static str, Map<String, Value>)> {
    let realm = |s: u8| text::realm_of(state, s).to_string();
    Some(match order {
        Order::Move { army, to, half } => (
            "move",
            params(&[("army", army.to_string()), ("to", text::tile(state, to)), ("share", (if half { "half" } else { "all" }).into())]),
        ),
        Order::Recruit { city, unit, count } => (
            "recruit",
            params(&[("city", city.to_string()), ("unit", id(&strings::UNIT_IDS, unit)), ("count", count.to_string())]),
        ),
        Order::Build { tile, what } => ("build", params(&[("tile", text::tile(state, tile)), ("what", id(&strings::IMPROVEMENT_IDS, what))])),
        Order::FoundCity { army } => ("found_city", params(&[("army", army.to_string())])),
        Order::UpgradeCity { city } => ("upgrade_city", params(&[("city", city.to_string())])),
        Order::Research { track } => ("research", params(&[("track", id(&strings::TRACK_IDS, track))])),
        Order::AdvanceAge => ("advance_age", Map::new()),
        Order::ProposeTreaty { realm_seat, kind: engine::data::ALLIANCE, .. } => {
            ("propose_treaty", params(&[("realm", realm(realm_seat)), ("kind", "alliance".into())]))
        }
        Order::ProposeTreaty { realm_seat, rounds, .. } => (
            "propose_treaty",
            params(&[("realm", realm(realm_seat)), ("kind", "truce".into()), ("rounds", rounds.to_string())]),
        ),
        Order::AnswerTreaty { realm_seat, accept } => (
            "answer_treaty",
            params(&[("realm", realm(realm_seat)), ("answer", (if accept { "accept" } else { "refuse" }).into())]),
        ),
        Order::DeclareWar { realm_seat } => ("declare_war", params(&[("realm", realm(realm_seat))])),
        Order::RenounceAlliance { realm_seat } => ("renounce_alliance", params(&[("realm", realm(realm_seat))])),
        Order::SendTribute { realm_seat, resource, amount } => (
            "send_tribute",
            params(&[("realm", realm(realm_seat)), ("resource", id(&strings::RESOURCE_IDS, resource)), ("amount", amount.to_string())]),
        ),
        Order::Trade { give, get, amount } => (
            "trade",
            params(&[("give", id(&strings::RESOURCE_IDS, give)), ("get", id(&strings::RESOURCE_IDS, get)), ("amount", amount.to_string())]),
        ),
        Order::EndTurn => ("end_turn", params(&[("round", state.header.round.to_string())])),
        Order::Abdicate => return None,
    })
}
