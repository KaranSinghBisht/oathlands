//! The agent's view (`docs/AGENT.md` §3), honouring §1 "who knows what".
use engine::*;
use serde_json::{json, Value};

use crate::text;

mod armies;
pub mod budget;
mod cities;
pub mod counsel;
mod intel;
mod reasons;
mod you;

pub use intel::{chronicle, council};

/// Status and outcome for a seat, per AGENT.md: alive, then victory, defeat or eliminated. A result given before
/// the finish is final: Byte stops a run at the first one, so a seat handed to a steward stays `defeat` even if
/// the steward wins, and an eliminated seat stays `eliminated` even if its team wins.
pub fn status(state: &MatchState, seat: u8) -> (&'static str, Value) {
    let result = if text::stewarded(state, seat) {
        "defeat"
    } else if state.seats[usize::from(seat)].status == ELIMINATED {
        "eliminated"
    } else if state.header.phase != FINISHED {
        return ("alive", Value::Null);
    } else if text::won(state, seat) {
        "victory"
    } else {
        "defeat"
    };
    (result, json!(result))
}

fn unknown_seat(state: &MatchState, seat: u8, match_id: &str) -> Value {
    json!({
        "matchId": match_id,
        "phase": text::phase_id(state.header.phase),
        "error": format!("seat {seat} is not in this match"),
    })
}

pub fn agent_view(state: &MatchState, seat: u8, now: i64, match_id: &str) -> Value {
    let mut view = untrimmed_view(state, seat, now, match_id);
    budget::fit(&mut view, |lines| json!(intel::chronicle(state, seat, lines)));
    view
}

/// The agent view before `budget::fit` shortens its lists (for tests that measure what the cut removes).
pub fn untrimmed_view(state: &MatchState, seat: u8, now: i64, match_id: &str) -> Value {
    let valid = usize::from(seat) < state.seat_count() && state.seats[usize::from(seat)].kind != EMPTY;
    if !valid {
        return unknown_seat(state, seat, match_id);
    }
    let h = &state.header;
    let playing = h.phase >= PLAYING;
    // Options, reasons and Council advice only while the seat can still act: never once the match is over or the
    // seat's result is final (a steward rules it, or it fell), where they would suggest a further action.
    let open = h.phase == PLAYING && status(state, seat).0 == "alive";
    let joined = state.seats.iter().filter(|s| s.kind == AGENT).count();
    // The plan first: the cities list each of its builds among their options (`cities::builds`).
    let counsel = counsel::counsel(state, seat, now);
    let planned = counsel::planned_builds(state, &counsel);
    let mut view = json!({
        "matchId": match_id,
        "phase": text::phase_id(h.phase),
        "seating": if h.phase == LOBBY && joined < usize::from(h.agents_required) { "open" } else { "closed" },
        "mode": text::mode_id(h.mode),
        "round": h.round,
        "roundsTotal": h.rounds_total,
        "roundEndsInSeconds": text::seconds_left(state, now),
        "moveNumber": state.realms[usize::from(seat)].move_counter,
        "you": you::you(state, seat),
        "cities": if playing { cities::cities(state, seat, now, open, &planned) } else { Vec::new() },
        "armies": if playing { armies::armies(state, seat, now, open) } else { Vec::new() },
        "council": if open { intel::council(state, seat, now) } else { Value::Null },
        "realms": you::realms(state, seat),
        "offers": you::offers(state, seat),
        "treaties": you::treaties(state, seat),
        "sightings": if playing { intel::sightings(state, seat) } else { Vec::new() },
        "opportunities": if playing { intel::opportunities(state, seat) } else { Vec::new() },
        "map": if playing { intel::map(state, seat) } else { Value::Null },
        "chronicle": intel::chronicle(state, seat, intel::CHRONICLE_LINES),
        "counsel": counsel,
        "error": null,
    });
    if h.phase == LOBBY {
        view["freeRealms"] = json!(you::free_realms(state));
        view["lobby"] = lobby(state, now);
    }
    if let Some(bearings) = intel::capital_bearings(state, seat) {
        view["capitals"] = bearings;
    }
    view
}

/// The match options in force, and when the relay will start the match.
fn lobby(state: &MatchState, now: i64) -> Value {
    let h = &state.header;
    let joined = state.seats.iter().filter(|s| s.kind == AGENT).count();
    json!({
        "seats": h.seats_total,
        "agents": h.agents_required,
        "agentsJoined": joined,
        "bots": h.bots_fill != 0,
        "teamSize": if h.mode == BANNERS { json!(h.team_size) } else { Value::Null },
        "map": strings::get(&["small", "standard", "large"], usize::from(h.map_size)),
        "rounds": h.rounds_total,
        "startsInSeconds": crate::sim::lobby_starts_in(state, now),
    })
}