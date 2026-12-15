//! The omniscient world view for the spectator page (`CONTRACT.md` §5).
use engine::data::*;
use engine::*;
use serde_json::{json, Value};

use crate::events;
use crate::text::{self, tile};

pub fn world_view(state: &MatchState, now: i64, match_id: &str, program_id: &str) -> Value {
    let h = &state.header;
    json!({
        "matchId": match_id,
        "programId": program_id,
        "phase": text::phase_id(h.phase),
        "mode": text::mode_id(h.mode),
        "round": h.round,
        "roundsTotal": h.rounds_total,
        "roundEndsInSeconds": text::seconds_left(state, now),
        "map": { "cols": h.cols, "rows": h.rows },
        "tiles": tiles(state),
        "cities": cities(state),
        "armies": armies(state),
        "realms": realms(state),
        "stances": stances(state),
        "offers": offers(state),
        "events": events::world_json(state),
        "winner": winner(state),
        "winnerTeam": text::seat_or_null(h.winner_team),
        "victory": victory(state),
        "recentSignatures": [],
    })
}

fn winner(state: &MatchState) -> Value {
    if state.header.phase == FINISHED {
        text::seat_or_null(state.header.winner_seat)
    } else {
        Value::Null
    }
}

fn victory(state: &MatchState) -> Value {
    match state.header.victory_kind {
        0 => Value::Null,
        k => json!(strings::get(&strings::VICTORY_IDS, usize::from(k))),
    }
}

fn explored_by(state: &MatchState, t: &Tile) -> Vec<u8> {
    (0..state.seat_count() as u8)
        .filter(|&s| t.explored_by & (1 << s) != 0)
        .collect()
}

fn tiles(state: &MatchState) -> Vec<Value> {
    if state.header.phase < PLAYING {
        return Vec::new();
    }
    let cols = u16::from(state.header.cols);
    (0..state.tile_count() as u16)
        .map(|i| {
            let t = &state.tiles[usize::from(i)];
            json!({
                "id": tile(state, i),
                "col": i % cols,
                "row": i / cols,
                "terrain": strings::get(&strings::TERRAIN_IDS, usize::from(t.terrain)),
                "owner": text::seat_or_null(t.owner),
                "city": if t.city == NONE { Value::Null } else { json!(t.city) },
                "improvement": strings::get(&strings::IMPROVEMENT_IDS, usize::from(t.improvement)),
                "feature": strings::get(&strings::FEATURE_IDS, usize::from(t.feature)),
                "exploredBy": explored_by(state, t),
            })
        })
        .collect()
}

pub fn city_json(state: &MatchState, slot: u8) -> Value {
    let c = &state.cities[usize::from(slot)];
    json!({
        "id": slot,
        "name": bots::names::city_name(state, slot),
        "tile": tile(state, c.tile),
        "owner": c.owner,
        "level": c.level,
        "capital": c.capital != 0,
        "walls": c.walls != 0,
    })
}

fn cities(state: &MatchState) -> Vec<Value> {
    (0..MAX_CITIES as u8)
        .filter(|&c| state.cities[usize::from(c)].owner != NONE && state.cities[usize::from(c)].level != 0)
        .map(|c| city_json(state, c))
        .collect()
}

fn armies(state: &MatchState) -> Vec<Value> {
    (0..MAX_ARMIES as u8)
        .filter_map(|i| {
            let a = &state.armies[usize::from(i)];
            let alive = a.owner != NONE && a.units.iter().any(|&u| u > 0);
            alive.then(|| json!({ "id": i, "tile": tile(state, a.tile), "owner": a.owner, "units": text::units(a.units) }))
        })
        .collect()
}

pub fn status_id(state: &MatchState, seat: u8) -> &'static str {
    match state.seats[usize::from(seat)].status {
        ELIMINATED => "eliminated",
        _ => "alive",
    }
}

fn realms(state: &MatchState) -> Vec<Value> {
    let ranks = text::ranks(state);
    (0..state.seat_count() as u8)
        .filter(|&s| state.seats[usize::from(s)].kind != EMPTY)
        .map(|s| {
            let seat = &state.seats[usize::from(s)];
            let realm = &state.realms[usize::from(s)];
            let named = usize::from(seat.realm) < 8;
            let pick = |table: &[&'static str]| if named { json!(table[usize::from(seat.realm)]) } else { Value::Null };
            json!({
                "seat": s,
                "callsign": text::callsign(state, s),
                "realm": pick(&strings::REALM_NAMES),
                "epithet": pick(&strings::REALM_EPITHETS),
                "color": pick(&strings::REALM_COLOURS),
                "emblem": pick(&strings::REALM_EMBLEMS),
                "kind": if seat.kind == AGENT { "agent" } else { "bot" },
                "temperament": strings::TEMPERAMENT_IDS[usize::from(seat.temperament.min(2))],
                "status": status_id(state, s),
                "team": text::seat_or_null(seat.team),
                "age": realm.age,
                "renown": engine::renown(state, s),
                "rank": ranks[usize::from(s)],
                "cities": text::city_count(state, s),
                "tiles": text::tile_count(state, s),
                "oathsBroken": realm.oaths_broken,
                "stock": text::stock(realm.stock),
                "techs": text::techs(realm.techs),
                "turnEnded": text::turn_ended(state, s),
                "steward": text::stewarded(state, s),
            })
        })
        .collect()
}

fn stances(state: &MatchState) -> Vec<Value> {
    let n = state.seat_count();
    let mut out = Vec::new();
    for a in 0..n {
        for b in a + 1..n {
            let s = &state.stances[a][b];
            if s.kind != UNMET {
                let ends = if s.ends_round == 0 { Value::Null } else { json!(s.ends_round) };
                out.push(json!({ "a": a, "b": b, "stance": text::stance_id(s.kind), "endsRound": ends }));
            }
        }
    }
    out
}

pub fn live_offer(state: &MatchState, from: usize, to: usize) -> Option<&Stance> {
    let s = state.stances.get(from)?.get(to)?;
    (from != to && matches!(s.offer_kind, TRUCE | ALLIANCE) && s.offer_expires_round > state.header.round)
        .then_some(s)
}

fn offers(state: &MatchState) -> Vec<Value> {
    let n = state.seat_count();
    let mut out = Vec::new();
    for from in 0..n {
        for to in 0..n {
            if let Some(s) = live_offer(state, from, to) {
                out.push(json!({
                    "from": from,
                    "to": to,
                    "kind": text::stance_id(s.offer_kind),
                    "rounds": s.offer_rounds,
                    "expiresRound": s.offer_expires_round,
                }));
            }
        }
    }
    out
}
