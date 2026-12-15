//! `--replay FILE`: rebuilds a recorded match (the `/api/replay` JSON: `seed` hex and `entries[]` with `memo` and
//! `time`) the way the relay does (`wasm::replay::replay_apply`), and at the start of every round prints what seat 0's
//! advisers see and plan, with the planner's goals and why its best candidates are refused.
use engine::*;
use serde_json::Value;

fn hex(text: &str) -> Vec<u8> {
    (0..text.len() / 2).filter_map(|i| u8::from_str_radix(&text[2 * i..2 * i + 2], 16).ok()).collect()
}

/// The recorded match's state once it is generated, before any order: a start to play on natively.
pub fn opening(path: &str) -> Result<Box<MatchState>, String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("{path}: {e}"))?;
    let log: Value = serde_json::from_str(&text).map_err(|e| format!("{path}: {e}"))?;
    let seed = hex(log["seed"].as_str().unwrap_or(""));
    let mut bytes: Vec<u8> = Vec::new();
    for entry in log["entries"].as_array().ok_or("no entries")? {
        if let Ok(state) = wasm::text::decode(&bytes) {
            if state.header.phase == PLAYING {
                return Ok(state);
            }
        }
        let time = entry["time"].as_i64().ok_or("an entry has no time")?;
        bytes = wasm::replay::replay_apply(&bytes, entry["memo"].as_str().unwrap_or(""), time, &seed)?;
    }
    Err("the match never started".into())
}

pub fn run(path: &str, seat: u8) -> Result<(), String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("{path}: {e}"))?;
    let log: Value = serde_json::from_str(&text).map_err(|e| format!("{path}: {e}"))?;
    let seed = hex(log["seed"].as_str().unwrap_or(""));
    let entries = log["entries"].as_array().ok_or("no entries")?;
    let mut bytes: Vec<u8> = Vec::new();
    let mut shown = 0u8;
    for entry in entries {
        let time = entry["time"].as_i64().ok_or("an entry has no time")?;
        if let Ok(state) = wasm::text::decode(&bytes) {
            if state.header.phase == PLAYING && state.header.round != shown {
                shown = state.header.round;
                report(&state, seat, time);
            }
        }
        bytes = wasm::replay::replay_apply(&bytes, entry["memo"].as_str().unwrap_or(""), time, &seed)?;
    }
    let state = wasm::text::decode(&bytes)?;
    println!("final: round {} phase {} renown {:?}", state.header.round, state.header.phase,
        (0..state.seat_count() as u8).map(|s| renown(&state, s)).collect::<Vec<_>>());
    Ok(())
}

fn report(state: &MatchState, seat: u8, now: i64) {
    let i = usize::from(seat);
    let realm = &state.realms[i];
    let tiles = state.tiles[..state.tile_count()].iter().filter(|t| t.owner == seat).count();
    let cities: Vec<String> = state.cities.iter().filter(|c| c.owner == seat).map(|c| format!("{}@{} L{}", c.tile, bots::names::tile_id(state.header.cols, c.tile), c.level)).collect();
    let armies: Vec<String> = state.armies.iter().enumerate().filter(|(_, a)| a.owner == seat && a.units.iter().any(|&u| u > 0))
        .map(|(n, a)| format!("a{n}@{} {:?}", bots::names::tile_id(state.header.cols, a.tile), a.units)).collect();
    println!("\n== round {} (cols {} rows {}) stock {:?} orders {} techs {:?} age {} cap {} tiles {tiles} cities {cities:?} armies {armies:?}",
        state.header.round, state.header.cols, state.header.rows, realm.stock, realm.orders_left, realm.techs, realm.age,
        engine::orders::city_cap(state, seat));
    let mut notes = Vec::new();
    bots::counsel(state, seat, &mut notes);
    println!("   notes {notes:?}");
    for a in bots::advise(state, seat, now) {
        println!("   plan {:?}{} | {}", a.order, if a.grave { " (grave)" } else { "" }, a.because);
    }
    let mut fog = bots::knowledge::fogged(state, seat);
    fog.seats[i].temperament = bots::profile::ADVISER;
    println!("   explain {}", bots::explain(&fog, seat, now));
    for c in bots::ranked_candidates(&fog, seat, now).iter().take(8) {
        println!("     {:?}={} real {:?}", c.order, c.score / 8, check(state, seat, &c.order, now).err());
    }
}
