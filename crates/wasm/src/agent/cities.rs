//! The seat's own cities with what each can recruit, build and upgrade right now.
use engine::data::*;
use engine::orders::{build_cost, recruit_limit};
use engine::*;
use serde_json::{json, Value};

use crate::text::{self, tile};

const MAX_BUILDS: usize = 8;
/// Build options in order of relevance.
const BUILD_ORDER: [u8; 9] = [WALLS, ACADEMY, MARKET, WONDER, FARM, LUMBER, MINE, BARRACKS, FORT];

pub fn cities(state: &MatchState, seat: u8, now: i64) -> Vec<Value> {
    (0..MAX_CITIES as u8)
        .filter(|&c| state.cities[usize::from(c)].owner == seat && state.cities[usize::from(c)].level != 0)
        .map(|c| city(state, seat, c, now))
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

fn city(state: &MatchState, seat: u8, slot: u8, now: i64) -> Value {
    let c = &state.cities[usize::from(slot)];
    json!({
        "id": slot,
        "name": bots::names::city_name(state, slot),
        "tile": tile(state, c.tile),
        "level": c.level,
        "capital": c.capital != 0,
        "walls": c.walls != 0,
        "garrison": text::units(garrison(state, seat, c.tile)),
        "canRecruit": recruits(state, seat, slot, now),
        "canBuild": builds(state, seat, slot, now),
        "canUpgrade": upgrade(state, seat, slot, now),
    })
}

fn unit_cost(state: &MatchState, seat: u8, unit: usize) -> Cost {
    let realm = &REALMS[usize::from(state.seats[usize::from(seat)].realm.min(7))];
    if realm.unique_unit == unit {
        realm.unique_cost
    } else {
        UNIT_COST[unit]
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
                "costEach": text::cost_text(&unit_cost(state, seat, unit)),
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

fn builds(state: &MatchState, seat: u8, slot: u8, now: i64) -> Vec<Value> {
    let tiles = city_tiles(state, seat, slot);
    let mut out = Vec::new();
    for what in BUILD_ORDER {
        for &t in &tiles {
            if out.len() >= MAX_BUILDS {
                return out;
            }
            if check(state, seat, &Order::Build { tile: t, what }, now).is_err() {
                continue;
            }
            let cost = build_cost(state, seat, what).unwrap_or([0; 5]);
            out.push(json!({
                "what": strings::IMPROVEMENT_IDS[usize::from(what)],
                "tile": tile(state, t),
                "cost": text::cost_text(&cost),
                "gives": gives(state, seat, what),
            }));
            if matches!(what, WALLS | ACADEMY | MARKET | WONDER | BARRACKS) {
                break;
            }
        }
    }
    out
}

fn upgrade(state: &MatchState, seat: u8, slot: u8, now: i64) -> Value {
    if check(state, seat, &Order::UpgradeCity { city: slot }, now).is_err() {
        return Value::Null;
    }
    let c = &state.cities[usize::from(slot)];
    let index = usize::from(c.level.clamp(1, 2) - 1);
    let mut cost = CITY_COST[index];
    if state.seats[usize::from(seat)].realm == REALM_6 {
        cost = cost.map(|v| v * REALM_6_UPGRADE_PERCENT / 100);
    }
    json!({
        "next": strings::CITY_LEVELS[index + 1],
        "cost": text::cost_text(&cost),
        "gives": "+3 Renown, more yield and militia",
    })
}
