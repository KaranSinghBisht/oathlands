//! `counsel`: the advisers' plan for the rest of the turn as manifest actions with exact string
//! parameters, and up to three notes. Every plan entry goes through `parse_action` on the state as it will be
//! once the entries before it are applied, so copying the entries in order is always a legal call.
use engine::*;
use serde_json::{json, Map, Value};

use crate::actions::parse_action;
use crate::{orders, text};

pub fn counsel(state: &MatchState, seat: u8, now: i64) -> Value {
    let mut notes = Vec::new();
    bots::counsel(state, seat, &mut notes);
    if let Some(note) = lobby_note(state) {
        notes.insert(0, note);
    }
    json!({ "plan": plan(state, seat, now), "notes": notes })
}

/// In the lobby, how many agents are still awaited and that house bots take any seat still empty when the wait ends.
fn lobby_note(state: &MatchState) -> Option<String> {
    if state.header.phase != LOBBY {
        return None;
    }
    let joined = state.seats.iter().filter(|s| s.kind == AGENT).count();
    let required = usize::from(state.header.agents_required);
    let left = required.saturating_sub(joined);
    if left == 0 {
        return None;
    }
    Some(format!(
        "Waiting for {left} more agent{} to join; house bots take any seat still empty when the wait ends.",
        if left == 1 { "" } else { "s" }
    ))
}

/// The plan for the seat right now: lobby pick, a wait, the rest of the turn, or nothing once it is over.
pub fn plan(state: &MatchState, seat: u8, now: i64) -> Vec<Value> {
    let i = usize::from(seat);
    let Some(s) = state.seats.get(i).filter(|_| i < state.seat_count()) else {
        return Vec::new();
    };
    match state.header.phase {
        LOBBY if usize::from(s.realm) >= strings::REALM_NAMES.len() => {
            let mut out: Vec<Value> = pick(state).into_iter().collect();
            out.push(wait(&lobby_wait_reason(state)));
            out
        }
        LOBBY | GENERATING => vec![wait("the match is about to start")],
        PLAYING if s.status != ALIVE => Vec::new(),
        PLAYING if state.realms[i].ended != 0 => vec![wait("your turn is ended; the next round brings fresh orders")],
        PLAYING => turn(state, seat, now),
        _ => Vec::new(),
    }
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

/// The most forgiving realm still free.
fn pick(state: &MatchState) -> Option<Value> {
    let taken = |realm: u8| state.seats[..state.seat_count()].iter().any(|s| s.realm == realm);
    let (realm, because) = strings::NEWCOMER_REALMS.iter().copied().find(|&(r, _)| !taken(r))?;
    let mut params = Map::new();
    params.insert("realm".into(), json!(strings::realm_name(realm)));
    Some(entry("pick_realm", params, because, false))
}

fn turn(state: &MatchState, seat: u8, now: i64) -> Vec<Value> {
    let mut sim = engine::boxed_zeroed();
    *sim = *state;
    let mut out = Vec::new();
    for advice in bots::advise(state, seat, now) {
        let Some((action, params)) = action_of(&sim, advice.order) else {
            continue;
        };
        if !parses_to(&sim, seat, action, &params, &advice.order) || apply(&mut sim, seat, advice.order, now).is_err() {
            continue;
        }
        out.push(entry(action, params, &advice.because, advice.grave));
    }
    if out.is_empty() {
        out.push(wait("nothing can be done until the round turns"));
    }
    out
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
