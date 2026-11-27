//! The agent's view (`docs/AGENT.md` §3), honouring §1 "who knows what".
use engine::*;
use serde_json::{json, Value};

use crate::text;

mod armies;
pub mod budget;
mod cities;
pub mod counsel;
mod intel;
mod you;

pub use intel::council;

/// Status and outcome for a seat, per AGENT.md: alive, then victory, defeat or eliminated.
pub fn status(state: &MatchState, seat: u8) -> (&'static str, Value) {
    let s = &state.seats[usize::from(seat)];
    if state.header.phase == FINISHED {
        let result = if text::won(state, seat) {
            "victory"
        } else if s.status == ELIMINATED {
            "eliminated"
        } else {
            "defeat"
        };
        return (result, json!(result));
    }
    match s.status {
        ELIMINATED => ("eliminated", json!("eliminated")),
        ABDICATED => ("defeat", json!("defeat")),
        _ => ("alive", Value::Null),
    }
}

fn unknown_seat(state: &MatchState, seat: u8, match_id: &str) -> Value {
    json!({
        "matchId": match_id,
        "phase": text::phase_id(state.header.phase),
        "error": format!("seat {seat} is not in this match"),
    })
}

pub fn agent_view(state: &MatchState, seat: u8, now: i64, match_id: &str) -> Value {
    let valid = usize::from(seat) < state.seat_count() && state.seats[usize::from(seat)].kind != EMPTY;
    if !valid {
        return unknown_seat(state, seat, match_id);
    }
    let h = &state.header;
    let playing = h.phase >= PLAYING;
    let joined = state.seats.iter().filter(|s| s.kind == AGENT).count();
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
        "cities": if playing { cities::cities(state, seat, now) } else { Vec::new() },
        "armies": if playing { armies::armies(state, seat, now) } else { Vec::new() },
        "council": if playing { intel::council(state, seat, now) } else { Value::Null },
        "realms": you::realms(state, seat),
        "offers": you::offers(state, seat),
        "treaties": you::treaties(state, seat),
        "sightings": if playing { intel::sightings(state, seat) } else { Vec::new() },
        "opportunities": if playing { intel::opportunities(state, seat) } else { Vec::new() },
        "map": if playing { intel::map(state, seat) } else { Value::Null },
        "chronicle": intel::chronicle(state, seat),
        "counsel": counsel::counsel(state, seat, now),
        "error": null,
    });
    if h.phase == LOBBY {
        view["freeRealms"] = json!(you::free_realms(state));
        view["lobby"] = lobby(state, now);
    }
    if let Some(bearings) = intel::capital_bearings(state, seat) {
        view["capitals"] = bearings;
    }
    budget::fit(&mut view);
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