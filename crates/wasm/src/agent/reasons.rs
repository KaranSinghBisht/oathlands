//! Why an option list is empty or an option cannot be taken now, in a few words. An empty `canBuild` must not
//! read as "nothing exists": an agent told why can plan for it instead of guessing.
use engine::data::*;
use engine::orders::build_cost;
use engine::sight::last_seen_city;
use engine::*;

use crate::text;

/// Refusals that block every order of a kind at once: the turn or the round's Orders are spent.
pub fn budget(err: &RuleError) -> Option<&'static str> {
    match err {
        RuleError::TurnEnded => Some("your turn has ended"),
        RuleError::RoundOver => Some("this round's time is up"),
        RuleError::NoOrders => Some("no Orders left this round"),
        RuleError::NotPlaying => Some("the match is not in play"),
        _ => None,
    }
}

/// Why an upgrade that exists cannot be taken now, other than its cost (`cannotAfford` says that).
pub fn upgrade_blocked(err: &RuleError) -> Option<String> {
    if let Some(reason) = budget(err) {
        return Some(reason.into());
    }
    match err {
        RuleError::Stock { .. } => None,
        RuleError::NeedsAge(age) => {
            Some(format!("needs the {}", strings::get(&strings::AGE_NAMES, usize::from(age.saturating_sub(1)))))
        }
        other => Some(other.to_string()),
    }
}

/// Why a city whose `canBuild` is empty can build nothing: the budget, the closest option it cannot pay for, or
/// that every tile is taken.
pub fn cannot_build(state: &MatchState, seat: u8, tiles: &[u16], order: &[u8], now: i64) -> String {
    let stock = state.realms[usize::from(seat)].stock;
    let mut closest: Option<(u32, u8, u16)> = None;
    let mut needs_tech = false;
    for &what in order {
        for &t in tiles {
            match check(state, seat, &Order::Build { tile: t, what }, now) {
                Err(e) if budget(&e).is_some() => return budget(&e).unwrap_or_default().into(),
                Err(RuleError::Stock { .. }) => {
                    let gap = text::shortfall_total(stock, &build_cost(state, seat, what).unwrap_or([0; 5]));
                    if closest.is_none_or(|(best, _, _)| gap < best) {
                        closest = Some((gap, what, t));
                    }
                }
                Err(RuleError::NeedsTech { .. } | RuleError::NeedsAge(_)) => needs_tech = true,
                _ => {}
            }
        }
    }
    match closest {
        Some((_, what, t)) => {
            let cost = build_cost(state, seat, what).unwrap_or([0; 5]);
            let name = strings::get(&strings::IMPROVEMENT_NAMES, usize::from(what));
            let need = text::shortfall(stock, &cost).unwrap_or_default();
            format!("nothing affordable; closest: {} {name} at {}, {need}", crate::events::article(name), text::tile(state, t))
        }
        None if needs_tech => "every tile is improved or needs a technology or age first".into(),
        None => "every tile of this city is improved".into(),
    }
}

/// Why a city whose `canRecruit` is empty can raise nothing: the budget, a full or blocked army, or the closest
/// unit it cannot pay for.
pub fn cannot_recruit(state: &MatchState, seat: u8, slot: u8, now: i64) -> String {
    let stock = state.realms[usize::from(seat)].stock;
    let mut closest: Option<(u32, String)> = None;
    for unit in 0..3u8 {
        match check(state, seat, &Order::Recruit { city: slot, unit, count: 1 }, now) {
            Err(e) if budget(&e).is_some() => return budget(&e).unwrap_or_default().into(),
            Err(RuleError::ArmySize(cap)) => return format!("the army in this city is full ({cap} units)"),
            Err(RuleError::ArmyCap(cap)) => return format!("every army slot is used ({cap}); merge or lose one first"),
            Err(RuleError::Occupied) => return "a foreign army stands in this city".into(),
            Err(RuleError::Stock { .. }) => {
                let cost = unit_cost(state, seat, usize::from(unit));
                let gap = text::shortfall_total(stock, &cost);
                if closest.as_ref().is_none_or(|(best, _)| gap < *best) {
                    let name = strings::unit_name_one(state.seats[usize::from(seat)].realm, usize::from(unit));
                    closest = Some((gap, format!("1 {name}, {}", text::shortfall(stock, &cost).unwrap_or_default())));
                }
            }
            Err(e) => return e.to_string(),
            Ok(()) => {}
        }
    }
    closest.map_or_else(|| "nothing can be raised here now".into(), |(_, text)| format!("nothing affordable; closest: {text}"))
}

/// Why an army with `canFoundCity: false` cannot found a city where it stands. A spent budget is the whole answer;
/// otherwise every blocker is named, joined by "; ": the tile, a city too near (named when the seat knows it), the
/// city cap and the Crown technology that lifts it, and the grain and timber still missing. The engine stops at the
/// first one it meets, but an agent told only "at the city cap" would move there after Charter and be refused again.
pub fn cannot_found(state: &MatchState, seat: u8, army: u8, now: i64) -> String {
    let Err(err) = check(state, seat, &Order::FoundCity { army }, now) else {
        return String::new();
    };
    if let Some(reason) = budget(&err) {
        return reason.into();
    }
    let tile = state.armies[usize::from(army)].tile;
    let realm = &state.realms[usize::from(seat)];
    let owner = state.tiles[usize::from(tile)].owner;
    let cap = engine::orders::city_cap(state, seat);
    let cost = if realm.techs[CROWN_TRACK] >= 1 { CHARTER_FOUND_COST } else { FOUND_COST };
    let mut reasons = Vec::new();
    if state.tiles[usize::from(tile)].terrain > WASTES {
        reasons.push(format!("a city needs land; this tile is {}", terrain_name(state, tile)));
    }
    if owner != NONE && owner != seat {
        reasons.push(format!("{} holds this tile", text::realm_of(state, owner)));
    }
    if let Some(city) = nearest_city(state, seat, tile, CITY_DISTANCE) {
        reasons.push(format!("under {CITY_DISTANCE} tiles from {city}"));
    }
    if text::city_count(state, seat) >= usize::from(cap) {
        reasons.push(city_cap_reason(state, seat, cap));
    }
    reasons.extend(text::shortfall(realm.stock, &cost));
    if reasons.is_empty() {
        return err.to_string();
    }
    reasons.join("; ")
}

/// The nearest city closer than `gap` tiles, by name when the seat has seen it, or `None` when none is that near.
fn nearest_city(state: &MatchState, seat: u8, tile: u16, gap: u8) -> Option<String> {
    let cols = state.header.cols;
    let near = (0..MAX_CITIES as u8)
        .filter(|&c| state.cities[usize::from(c)].owner != NONE)
        .map(|c| (engine::map::hex::distance(cols, state.cities[usize::from(c)].tile, tile), c))
        .filter(|&(d, _)| d < gap)
        .min();
    let (_, c) = near?;
    let known = state.cities[usize::from(c)].owner == seat || last_seen_city(state, seat, c).is_some();
    Some(if known {
        format!("{} ({})", bots::names::city_name(state, c), text::tile(state, state.cities[usize::from(c)].tile))
    } else {
        "another city".into()
    })
}

/// The city cap and the Crown technology that raises it, if any.
fn city_cap_reason(state: &MatchState, seat: u8, cap: u8) -> String {
    let level = usize::from(state.realms[usize::from(seat)].techs[CROWN_TRACK]);
    match strings::TECH_NAMES[CROWN_TRACK].get(level) {
        Some(next) if cap < CITY_CAP_MAX => format!("at the city cap of {cap}; {next} raises it"),
        _ => format!("at the city cap of {cap}"),
    }
}

fn terrain_name(state: &MatchState, tile: u16) -> &'static str {
    strings::get(&strings::TERRAIN_IDS, usize::from(state.tiles[usize::from(tile)].terrain))
}

/// Why a research track or the next age cannot be taken now, other than its cost (`cannotAfford` says that).
pub fn council_blocked(err: &RuleError) -> Option<String> {
    match err {
        RuleError::NoCouncil => Some("this round's Council action is used".into()),
        RuleError::Stock { .. } => None,
        RuleError::NeedsTechCount(n) => Some(format!("needs {n} tech levels in all")),
        other => Some(budget(other).map_or_else(|| other.to_string(), str::to_string)),
    }
}

/// What one unit of a kind costs this realm (its unique unit has its own price).
pub fn unit_cost(state: &MatchState, seat: u8, unit: usize) -> Cost {
    let realm = &REALMS[usize::from(state.seats[usize::from(seat)].realm.min(7))];
    if realm.unique_unit == unit {
        realm.unique_cost
    } else {
        UNIT_COST[unit]
    }
}
