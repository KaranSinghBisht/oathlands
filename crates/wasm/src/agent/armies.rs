//! The seat's armies with every legal destination: kind, target and, for attacks, the exact preview. An army that
//! stands in one of the seat's cities is that city's `garrison`, not more units: `inCity` names the city.
use engine::data::*;
use engine::orders::MoveKind;
use engine::round::supplied;
use engine::sight::{last_seen_feature, terrain_known};
use engine::*;
use serde_json::{json, Value};

use crate::text::{self, tile};

const MAX_MOVES: usize = 12;
const MAX_RANGE: u8 = 5;

/// The seat's armies. With `open` false (the match is over, or the seat's result is final) only the facts are given:
/// no moves, no founding and no note about the next round turn.
pub fn armies(state: &MatchState, seat: u8, now: i64, open: bool) -> Vec<Value> {
    (0..MAX_ARMIES as u8)
        .filter(|&a| {
            let army = &state.armies[usize::from(a)];
            army.owner == seat && army.units.iter().any(|&u| u > 0)
        })
        .map(|a| army(state, seat, a, now, open))
        .collect()
}

fn army(state: &MatchState, seat: u8, id: u8, now: i64, open: bool) -> Value {
    let a = &state.armies[usize::from(id)];
    let supplied = supplied(state, id);
    let found = open && check(state, seat, &Order::FoundCity { army: id }, now).is_ok();
    let mut value = json!({
        "id": id,
        "tile": tile(state, a.tile),
        "inCity": in_city(state, seat, a.tile),
        "units": text::units(a.units),
        "supplied": supplied,
        "canFoundCity": found,
        "moves": if open { moves(state, seat, id, now) } else { Vec::new() },
    });
    if !open {
        return value;
    }
    if !found {
        value["cannotFound"] = json!(super::reasons::cannot_found(state, seat, id, now));
    }
    if !supplied {
        // Attrition is judged where the army stands when the round turns, not where it is now.
        value["attrition"] = json!("loses 1 unit if still out of supply when the round turns");
    }
    value
}

/// The id of the seat's own city on this tile, whose `garrison` counts this army.
fn in_city(state: &MatchState, seat: u8, t: u16) -> Value {
    let slot = state.tiles[usize::from(t)].city;
    let own = state.cities.get(usize::from(slot)).is_some_and(|c| c.owner == seat && c.level != 0);
    if own {
        json!(slot)
    } else {
        Value::Null
    }
}

/// Legal destinations for a whole-army move, most relevant first, at most `MAX_MOVES`.
pub fn legal_moves(state: &MatchState, seat: u8, id: u8, now: i64) -> Vec<(u16, MoveKind)> {
    let from = state.armies[usize::from(id)].tile;
    let sight = engine::sight(state, seat);
    let mut out: Vec<(u16, MoveKind)> = (0..state.tile_count() as u16)
        .filter(|&t| {
            let d = engine::map::hex::distance(state.header.cols, from, t);
            (1..=MAX_RANGE).contains(&d)
        })
        .filter(|&to| check(state, seat, &Order::Move { army: id, to, half: false }, now).is_ok())
        .filter_map(|to| engine::move_kind(state, id, to).ok().map(|k| (to, k)))
        .filter(|&(to, kind)| !matches!(kind, MoveKind::Attack | MoveKind::Pillage) || seen(state, seat, &sight, to))
        .collect();
    out.sort_by_key(|&(to, kind)| (relevance(state, seat, id, to, kind), to));
    out.truncate(MAX_MOVES);
    out
}

/// Whether the seat can see what stands on the tile (so listing an attack reveals nothing new).
fn seen(state: &MatchState, seat: u8, sight: &TileSet, to: u16) -> bool {
    sight.contains(to)
        && !(0..MAX_ARMIES as u8).any(|a| state.armies[usize::from(a)].tile == to && engine::is_concealed(state, a, seat))
}

fn relevance(state: &MatchState, seat: u8, id: u8, to: u16, kind: MoveKind) -> i32 {
    let d = i32::from(engine::map::hex::distance(state.header.cols, state.armies[usize::from(id)].tile, to));
    let ruin = last_seen_feature(state, seat, to) == Some(RUIN);
    match kind {
        MoveKind::Attack if engine::battle_preview(state, id, to).is_some_and(|p| p.attacker_wins) => 0,
        MoveKind::Pillage => 10,
        _ if ruin => 20,
        MoveKind::Explore => 30 + d,
        MoveKind::Attack => 40,
        MoveKind::Merge => 50 + d,
        MoveKind::Move => 60 + d,
    }
}

fn moves(state: &MatchState, seat: u8, id: u8, now: i64) -> Vec<Value> {
    legal_moves(state, seat, id, now)
        .into_iter()
        .map(|(to, kind)| entry(state, seat, id, to, kind))
        .collect()
}

fn entry(state: &MatchState, seat: u8, id: u8, to: u16, kind: MoveKind) -> Value {
    let at = tile(state, to);
    match kind {
        MoveKind::Attack => attack(state, id, to, at),
        MoveKind::Pillage => pillage(state, seat, id, to, at),
        MoveKind::Merge => json!({ "to": at, "kind": "merge", "target": "your army" }),
        MoveKind::Explore | MoveKind::Move => {
            let known = terrain_known(state, seat, to);
            let terrain = if known {
                strings::get(&strings::TERRAIN_IDS, usize::from(state.tiles[usize::from(to)].terrain))
            } else {
                "unknown"
            };
            let name = if kind == MoveKind::Explore { "explore" } else { "move" };
            let mut value = json!({ "to": at, "kind": name, "terrain": terrain });
            if last_seen_feature(state, seat, to) == Some(RUIN) {
                value["target"] = json!("ruin");
            }
            value
        }
    }
}

fn target(state: &MatchState, to: u16) -> String {
    let t = &state.tiles[usize::from(to)];
    let defender = state.armies.iter().find(|a| a.tile == to && a.owner != NONE && a.units.iter().any(|&u| u > 0));
    let owner = defender.map_or(t.owner, |a| a.owner);
    let realm = text::realm_of(state, owner);
    let army = defender.map(|a| text::units_text(a.units));
    match (t.city != NONE, army) {
        (true, Some(units)) => format!("{realm} city {} ({units})", bots::names::city_name(state, t.city)),
        (true, None) => format!("{realm} city {}", bots::names::city_name(state, t.city)),
        (false, Some(units)) => format!("{realm} army ({units})"),
        (false, None) => format!("{realm} position"),
    }
}

fn result(p: &engine::Preview) -> &'static str {
    if p.attacker_wins {
        "win"
    } else {
        "lose"
    }
}

/// The exact battle for the whole army (`share: all`, said in `share`). When sending half is legal and ends the
/// other way, `halfResult` says so: the preview does not hold for a split.
fn attack(state: &MatchState, id: u8, to: u16, at: String) -> Value {
    let mut value = json!({ "to": at, "kind": "attack", "target": target(state, to) });
    if let Some(p) = engine::battle_preview(state, id, to) {
        value["preview"] = json!({
            "result": result(&p),
            "yourLosses": p.attacker_losses,
            "theirLosses": p.defender_losses,
            "power": format!("{} vs {}", p.attacker_power, p.defender_power),
            "share": "all",
        });
        let half = engine::battle::battle_preview_half(state, id, to, true);
        if let Some(h) = half.filter(|h| h.attacker_wins != p.attacker_wins) {
            value["preview"]["halfResult"] = json!(result(&h));
        }
    }
    value
}

fn pillage(state: &MatchState, seat: u8, id: u8, to: u16, at: String) -> Value {
    let t = &state.tiles[usize::from(to)];
    let units = state.armies[usize::from(id)].units;
    let base = IMPROVEMENTS.get(usize::from(t.improvement)).map_or(0, |i| i.cost[TIMBER]);
    let mut factor = if units[FOOT] == 0 && units[BOW] == 0 { RIDER_PILLAGE } else { 1 };
    if state.seats[usize::from(seat)].realm == REALM_3 {
        factor *= REALM_3_PILLAGE;
    }
    let loot = base * factor / PILLAGE_DIVISOR;
    let what = strings::get(&strings::IMPROVEMENT_NAMES, usize::from(t.improvement));
    json!({
        "to": at,
        "kind": "pillage",
        "target": format!("{} {what}", text::realm_of(state, t.owner)),
        "loot": format!("{loot} gold"),
    })
}
