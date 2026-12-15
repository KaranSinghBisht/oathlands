//! The seat's own cities with what each can recruit, build and upgrade right now.
use engine::data::*;
use engine::orders::{build_cost, recruit_limit};
use engine::*;
use serde_json::{json, Value};

use super::reasons;
use crate::text::{self, tile};

const MAX_BUILDS: usize = 8;
/// Build options in order of relevance.
const BUILD_ORDER: [u8; 9] = [WALLS, ACADEMY, MARKET, WONDER, FARM, LUMBER, MINE, BARRACKS, FORT];

/// The seat's cities. With `open` false (the match is over, or the seat's result is final) only the facts are given:
/// the option lists are empty, `canUpgrade` is null and no reason suggests a further action.
/// `planned` holds the (tile, improvement) of every `build` step in the advisers' plan.
pub fn cities(state: &MatchState, seat: u8, now: i64, open: bool, planned: &[(u16, u8)]) -> Vec<Value> {
    (0..MAX_CITIES as u8)
        .filter(|&c| state.cities[usize::from(c)].owner == seat && state.cities[usize::from(c)].level != 0)
        .map(|c| city(state, seat, c, now, open.then_some(planned)))
        .collect()
}

fn garrison(state: &MatchState, seat: u8, t: u16) -> [u8; 3] {
    let mut units = [0u8; 3];
    for a in state.armies.iter().filter(|a| a.owner == seat && a.tile == t) {
        for (sum, &n) in units.iter_mut().zip(&a.units) {
            *sum = sum.saturating_add(n);
        }
    }
    units
}

/// `planned` is `None` when the seat can no longer act: then only the facts are given.
fn city(state: &MatchState, seat: u8, slot: u8, now: i64, planned: Option<&[(u16, u8)]>) -> Value {
    let c = &state.cities[usize::from(slot)];
    let defenders = garrison(state, seat, c.tile);
    let mut value = json!({
        "id": slot,
        "name": bots::names::city_name(state, slot),
        "tile": tile(state, c.tile),
        "level": c.level,
        "capital": c.capital != 0,
        "walls": c.walls != 0,
        "garrison": text::units(defenders),
        "undefended": defenders == [0; 3],
        "canRecruit": [],
        "canBuild": [],
        "canUpgrade": Value::Null,
    });
    if let Some(planned) = planned {
        options(&mut value, state, seat, slot, now, planned);
    }
    value
}

/// What the city can do now. An empty `canRecruit` or `canBuild` gets a one-line `cannotRecruit` or `cannotBuild`
/// beside it, so "nothing listed" is never read as "nothing exists".
fn options(value: &mut Value, state: &MatchState, seat: u8, slot: u8, now: i64, planned: &[(u16, u8)]) {
    let recruit = recruits(state, seat, slot, now);
    let build = builds(state, seat, slot, now, planned);
    let (no_recruit, no_build) = (recruit.is_empty(), build.is_empty());
    value["canRecruit"] = json!(recruit);
    value["canBuild"] = json!(build);
    value["canUpgrade"] = upgrade(state, seat, slot, now);
    if no_recruit {
        value["cannotRecruit"] = json!(reasons::cannot_recruit(state, seat, slot, now));
    }
    if no_build {
        value["cannotBuild"] = json!(reasons::cannot_build(state, seat, &city_tiles(state, seat, slot), &BUILD_ORDER, now));
    }
}

fn recruits(state: &MatchState, seat: u8, slot: u8, now: i64) -> Vec<Value> {
    let limit = recruit_limit(state, slot);
    (0..3usize)
        .filter_map(|unit| {
            let max = (1..=limit)
                .rev()
                .find(|&count| check(state, seat, &Order::Recruit { city: slot, unit: unit as u8, count }, now).is_ok())?;
            let mut entry = json!({
                "unit": strings::UNIT_IDS[unit],
                "max": max,
                "costEach": text::cost_text(&reasons::unit_cost(state, seat, unit)),
            });
            let name = strings::unit_name(state.seats[usize::from(seat)].realm, unit);
            if name != strings::UNIT_NAMES[unit] {
                entry["name"] = json!(name);
            }
            Some(entry)
        })
        .collect()
}

/// Tiles this city can build on: its own tile and the tiles it claimed.
fn city_tiles(state: &MatchState, seat: u8, slot: u8) -> Vec<u16> {
    let center = state.cities[usize::from(slot)].tile;
    let mut out = vec![center];
    out.extend((0..state.tile_count() as u16).filter(|&t| {
        let entry = &state.tiles[usize::from(t)];
        t != center && entry.owner == seat && entry.claim == slot
    }));
    out
}

fn gives(state: &MatchState, seat: u8, what: u8) -> String {
    let ctx = bots::Ctx::new(state, seat);
    let yields = bots::value::improvement_yield(state, &ctx, what);
    if yields.iter().any(|&y| y != 0) {
        let base = strings::IMPROVEMENT_GIVES[usize::from(what)];
        let extra = base.split_once("; ").map_or("", |(_, rest)| rest);
        let text = text::gives_text(yields);
        if extra.is_empty() {
            text
        } else {
            format!("{text}; {extra}")
        }
    } else {
        strings::get(&strings::IMPROVEMENT_GIVES, usize::from(what)).to_string()
    }
}

/// What the city can build now, most relevant first, at most `MAX_BUILDS`. Walls, academies, markets, wonders and
/// barracks are listed on their first legal tile only, so every `build` step of the advisers' plan that is legal now
/// (`planned`) is put first: the plan may choose another tile, and an agent must find the plan's pick in the list.
/// A planned build that becomes legal only after an earlier plan step (Markets researched first, timber traded) is
/// not legal now and is not listed.
fn builds(state: &MatchState, seat: u8, slot: u8, now: i64, planned: &[(u16, u8)]) -> Vec<Value> {
    let tiles = city_tiles(state, seat, slot);
    let mut out = Vec::new();
    'kinds: for what in BUILD_ORDER {
        for &t in &tiles {
            if out.len() >= MAX_BUILDS {
                break 'kinds;
            }
            if check(state, seat, &Order::Build { tile: t, what }, now).is_err() {
                continue;
            }
            out.push(build_entry(state, seat, t, what));
            if matches!(what, WALLS | ACADEMY | MARKET | WONDER | BARRACKS) {
                break;
            }
        }
    }
    let mine = planned.iter().rev().filter(|(t, what)| {
        tiles.contains(t) && check(state, seat, &Order::Build { tile: *t, what: *what }, now).is_ok()
    });
    for &(t, what) in mine {
        let entry = build_entry(state, seat, t, what);
        out.retain(|e| e["tile"] != entry["tile"] || e["what"] != entry["what"]);
        out.insert(0, entry);
    }
    out.truncate(MAX_BUILDS);
    out
}

fn build_entry(state: &MatchState, seat: u8, t: u16, what: u8) -> Value {
    let cost = build_cost(state, seat, what).unwrap_or([0; 5]);
    json!({
        "what": strings::IMPROVEMENT_IDS[usize::from(what)],
        "tile": tile(state, t),
        "cost": text::cost_text(&cost),
        "gives": gives(state, seat, what),
    })
}

/// The next level with its cost, whether or not it can be taken now (null only at the top level). `ready` says
/// whether `upgrade_city` would be accepted; `cannotAfford` names the stock it lacks and `blocked` any other
/// reason, in the same words as research.
fn upgrade(state: &MatchState, seat: u8, slot: u8, now: i64) -> Value {
    let c = &state.cities[usize::from(slot)];
    let Some(&base) = CITY_COST.get(usize::from(c.level.saturating_sub(1))) else {
        return Value::Null;
    };
    let index = usize::from(c.level.clamp(1, 2) - 1);
    let mut cost = base;
    if state.seats[usize::from(seat)].realm == REALM_6 {
        cost = cost.map(|v| v * REALM_6_UPGRADE_PERCENT / 100);
    }
    let verdict = check(state, seat, &Order::UpgradeCity { city: slot }, now);
    let mut value = json!({
        "next": strings::CITY_LEVELS[index + 1],
        "cost": text::cost_text(&cost),
        "gives": "+3 Renown, more yield and militia",
        "ready": verdict.is_ok(),
    });
    if let Some(need) = text::shortfall(state.realms[usize::from(seat)].stock, &cost) {
        value["cannotAfford"] = json!(need);
    }
    if let Some(reason) = verdict.err().as_ref().and_then(reasons::upgrade_blocked) {
        value["blocked"] = json!(reason);
    }
    value
}
