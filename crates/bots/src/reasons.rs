//! One short sentence per planned order, from the planner's own goals at that step. A reason names a tile
//! or realm only if the seat knew it when the state was read (`known`), and stays under 90 characters.
use std::format;
use std::string::{String, ToString};
use std::vec::Vec;

use engine::data::*;
use engine::orders::MoveKind;
use engine::sight::{feature_known, last_seen_feature, terrain_known};
use engine::*;

use crate::advice::Advice;
use crate::ctx::{garrison_units, stance_of, Ctx};
use crate::goals::Goals;
use crate::names::{city_name, tile_id};
use crate::rivals;

/// Longest reason, in bytes.
pub const MAX_REASON: usize = 89;

/// What the seat knew when the state was read, and the planner's state before the order.
pub(crate) struct Step<'a> {
    pub known: &'a MatchState,
    pub sim: &'a MatchState,
    pub seat: u8,
}

impl Step<'_> {
    fn realm(&self, other: u8) -> &'static str {
        strings::realm_name(self.sim.seats[usize::from(other)].realm)
    }

    fn met(&self, other: u8) -> bool {
        stance_of(self.known, self.seat, other) != UNMET
    }

    fn tile_known(&self, tile: u16) -> bool {
        terrain_known(self.known, self.seat, tile)
    }

    fn tile(&self, tile: u16) -> String {
        tile_id(self.sim.header.cols, tile)
    }
}

pub fn describe(known: &MatchState, fog: &MatchState, seat: u8, now: i64, orders: &[Order]) -> Vec<Advice> {
    let mut sim = engine::boxed_zeroed();
    *sim = *fog;
    let mut out = Vec::with_capacity(orders.len());
    for &order in orders {
        let because = reason(&Step { known, sim: &sim, seat }, order);
        out.push(Advice { order, because: short(because), grave: matches!(order, Order::DeclareWar { .. }) });
        let _ = engine::apply(&mut sim, seat, order, now);
    }
    out
}

/// Cuts a sentence at a word boundary so it fits `MAX_REASON`.
fn short(text: String) -> String {
    if text.len() <= MAX_REASON {
        return text;
    }
    let mut cut = MAX_REASON;
    while !text.is_char_boundary(cut) {
        cut -= 1;
    }
    let end = text[..cut].rfind(' ').unwrap_or(cut);
    text[..end].trim_end_matches([',', ';', ':']).to_string()
}

fn reason(step: &Step, order: Order) -> String {
    match order {
        Order::Move { army, to, half } => move_reason(step, army, to, half),
        Order::Recruit { city, unit, count } => recruit_reason(step, city, unit, count),
        Order::Build { what, tile } => build_reason(step, what, tile),
        Order::FoundCity { .. } => "found a city here: new land, more yield and Renown".into(),
        Order::UpgradeCity { city } => upgrade_reason(step, city),
        Order::Research { track } => research_reason(step, track),
        Order::AdvanceAge => age_reason(step),
        Order::Trade { give, get, amount } => format!(
            "trade spare {} for {amount} {} you are short of",
            strings::get(&strings::RESOURCE_IDS, usize::from(give)),
            strings::get(&strings::RESOURCE_IDS, usize::from(get))
        ),
        Order::EndTurn => "nothing useful is left this round".into(),
        _ => crate::reasons_diplomacy::reason(step, order),
    }
}

fn move_reason(step: &Step, army: u8, to: u16, half: bool) -> String {
    match engine::move_kind(step.sim, army, to) {
        Ok(MoveKind::Attack) => attack_reason(step, army, to, half),
        Ok(MoveKind::Pillage) => {
            let owner = step.sim.tiles[usize::from(to)].owner;
            let what = strings::get(&strings::IMPROVEMENT_NAMES, usize::from(step.sim.tiles[usize::from(to)].improvement));
            format!("burn the {} {what} at {} for gold and to starve them", step.realm(owner), step.tile(to))
        }
        Ok(MoveKind::Merge) => format!("join your army at {} into one stronger force", step.tile(to)),
        _ => travel_reason(step, army, to),
    }
}

fn attack_reason(step: &Step, army: u8, to: u16, half: bool) -> String {
    let tile = &step.sim.tiles[usize::from(to)];
    let defender = step.sim.armies.iter().find(|a| a.tile == to && a.owner != NONE && a.units.iter().any(|&u| u > 0));
    let owner = defender.map_or(tile.owner, |a| a.owner);
    let target = if tile.city != NONE {
        format!("{} city {}", step.realm(owner), city_name(step.sim, tile.city))
    } else {
        format!("the {} army at {}", step.realm(owner), step.tile(to))
    };
    match engine::battle::battle_preview_half(step.sim, army, to, half) {
        Some(p) => format!("attack {target}: you win {} vs {}, losing {}", p.attacker_power, p.defender_power, p.attacker_losses),
        None => format!("attack {target}"),
    }
}

fn travel_reason(step: &Step, army: u8, to: u16) -> String {
    let ctx = Ctx::new(step.sim, step.seat);
    let goals = Goals::new(step.sim, &ctx);
    let a = step.sim.armies[usize::from(army)];
    let serves_goal = crate::military::army_goal(step.sim, &ctx, &goals, army, &a)
        .is_some_and(|(field, _)| field.progress(step.sim, a.tile, to) > 0);
    if !serves_goal && !engine::round::supplied(step.sim, army) && crate::ctx::supplied_at(step.sim, step.seat, to) {
        return "back into supply: an army left out here loses a unit each round".into();
    }
    match crate::military::goal_name(step.sim, &ctx, &goals, army, &a) {
        Some("settle") => match goals.site.map(|(s, _)| s).filter(|&s| step.tile_known(s)) {
            Some(site) if site == to => format!("reach {}, a good site for your next city", step.tile(site)),
            Some(site) => format!("march toward the city site at {}", step.tile(site)),
            None => "march out to settle new land".into(),
        },
        Some("war") => war_march(step),
        Some("ruin") => match nearest_ruin(step, to) {
            Some(r) => format!("head for the ruin at {}; the first army there takes its reward", step.tile(r)),
            None => "head for a ruin; the first army there takes its reward".into(),
        },
        Some("defend") => match nearest_city(step, &ctx, to) {
            Some(c) => format!("reinforce {}: enemy armies can reach it", city_name(step.sim, c)),
            None => "reinforce a city that enemy armies can reach".into(),
        },
        Some("gather") => match goals.muster {
            Some(c) => format!("gather your field army near {}", city_name(step.sim, c)),
            None => "gather your field army".into(),
        },
        Some("join") => "join your main army before it strikes".into(),
        None => home_reason(step, &ctx, &goals, army),
        Some("explore") if goals.frontier.progress(step.sim, a.tile, to) <= 0 => home_reason(step, &ctx, &goals, army),
        _ if !step.tile_known(to) => "explore: new land, ruins and city sites lie in the fog".into(),
        _ => "scout toward unexplored land".into(),
    }
}

/// An army with no goal of its own heads for `spare::destination`; the reason names that city and why the army is idle:
/// at war it is too small to strike and has no camp to gather at; at peace nothing is left to settle or explore.
fn home_reason(step: &Step, ctx: &Ctx, goals: &Goals, army: u8) -> String {
    let a = step.sim.armies[usize::from(army)];
    let Some((city, _)) = crate::spare::destination(step.sim, ctx, goals, a.tile) else {
        return "bring the army home: nothing is left to settle or explore nearby".into();
    };
    let name = city_name(step.sim, city);
    let tile = step.sim.cities[usize::from(city)].tile;
    let short = goals.wanted_at(step.sim, tile).saturating_sub(garrison_units(step.sim, step.seat, tile));
    if short > 0 {
        return format!("return to {name}, which needs {short} more defenders");
    }
    if crate::military::in_war_reach(step.sim, ctx, goals, army, &a) {
        return format!("return to {name}: the army is too small to strike yet");
    }
    format!("return to {name}: nothing is left to settle or explore nearby")
}

fn war_march(step: &Step) -> String {
    let enemies: Vec<u8> = rivals::others(step.sim, step.seat)
        .filter(|&o| stance_of(step.sim, step.seat, o) == AT_WAR && step.met(o))
        .collect();
    match enemies.as_slice() {
        [one] => format!("advance on {}, with whom you are at war", step.realm(*one)),
        _ => "advance on your enemies".into(),
    }
}

fn nearest_ruin(step: &Step, to: u16) -> Option<u16> {
    let cols = step.sim.header.cols;
    step.sim
        .header
        .ruin_tiles
        .iter()
        .copied()
        .filter(|&t| t != NO_TILE && feature_known(step.known, step.seat, t))
        .filter(|&t| last_seen_feature(step.known, step.seat, t) == Some(RUIN))
        .min_by_key(|&t| (engine::map::hex::distance(cols, t, to), t))
}

fn nearest_city(step: &Step, ctx: &Ctx, to: u16) -> Option<u8> {
    ctx.cities
        .iter()
        .copied()
        .min_by_key(|&c| (ctx.dist(step.sim.cities[usize::from(c)].tile, to), c))
}

/// Names the garrison the city has and the one the planner wants, so the sentence matches the view and the batch
/// (the planner raises at least two or three at a time, which can top a garrison past what it wants).
fn recruit_reason(step: &Step, city: u8, unit: u8, count: u8) -> String {
    let ctx = Ctx::new(step.sim, step.seat);
    let goals = Goals::new(step.sim, &ctx);
    let tile = step.sim.cities[usize::from(city)].tile;
    let realm = step.sim.seats[usize::from(step.seat)].realm;
    let units = if count == 1 { strings::unit_name_one(realm, usize::from(unit)) } else { strings::unit_name(realm, usize::from(unit)) };
    let raise = format!("raise {count} {units}");
    let here = garrison_units(step.sim, step.seat, tile);
    let wanted = goals.wanted_at(step.sim, tile);
    if here >= wanted {
        return field_reason(&raise, ctx.at_war_with_anyone(step.sim));
    }
    garrison_reason(city_name(step.sim, city), here, wanted, &raise, ctx.threat_to(tile) > 0)
}

fn field_reason(raise: &str, war: bool) -> String {
    let why = if war { "for the war" } else { "to guard your land and strike later" };
    format!("{raise} as a field army {why}")
}

/// "X holds 3 of the 5 defenders it wants; raise 3 Spears", with "; enemies are near" only when it fits whole.
fn garrison_reason(name: &str, here: u16, wanted: u16, raise: &str, threat: bool) -> String {
    let base = format!("{name} holds {here} of the {wanted} defenders it wants; {raise}");
    let near = format!("{base}; enemies are near");
    if threat && near.len() <= MAX_REASON {
        near
    } else {
        base
    }
}

fn build_reason(step: &Step, what: u8, tile: u16) -> String {
    let at = step.tile(tile);
    match what {
        FARM => format!("farm at {at}: more grain to feed armies and found cities"),
        LUMBER => format!("lumber camp at {at}: timber for buildings and new cities"),
        MINE => format!("mine at {at}: iron for units and buildings"),
        FORT => format!("fort at {at}: defenders there fight at x1.5"),
        MARKET => "market: more gold, and trade spare stock for what you lack".into(),
        ACADEMY => "academy: more lore a round for research".into(),
        BARRACKS => "barracks: recruit up to 5 units per Order in this city".into(),
        WONDER => "wonder: +8 Renown and a lasting power".into(),
        _ => {
            let city = step.sim.tiles[usize::from(tile)].city;
            format!("walls: {} defends at x1.5", city_name(step.sim, city))
        }
    }
}

fn upgrade_reason(step: &Step, city: u8) -> String {
    let level = step.sim.cities[usize::from(city)].level;
    let next = strings::get(&strings::CITY_LEVELS, usize::from(level));
    format!("grow {} into a {next}: Renown, yield and militia", city_name(step.sim, city))
}

fn research_reason(step: &Step, track: u8) -> String {
    let (t, level) = (usize::from(track), usize::from(step.sim.realms[usize::from(step.seat)].techs[usize::from(track)]));
    let name = strings::TECH_NAMES.get(t).and_then(|row| row.get(level)).copied().unwrap_or("research");
    let gives = strings::TECH_EFFECTS.get(t).and_then(|row| row.get(level)).copied().unwrap_or("");
    format!("{name}: {gives}")
}

fn age_reason(step: &Step) -> String {
    let age = usize::from(step.sim.realms[usize::from(step.seat)].age);
    format!("enter the {}: {}", strings::get(&strings::AGE_NAMES, age), strings::get(&strings::AGE_GIVES, age))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::ADVISER;
    use crate::testkit::generated;

    fn unit_names() -> Vec<&'static str> {
        let unique = strings::UNIQUE_UNITS.iter().chain(&strings::UNIQUE_UNITS_ONE).map(|&(_, name)| name);
        strings::UNIT_NAMES.iter().chain(&strings::UNIT_NAMES_ONE).copied().chain(unique).collect()
    }

    #[test]
    fn recruit_reasons_fit_whole_with_the_longest_names_and_two_digit_counts() {
        let cities = strings::CITY_NAMES.iter().flatten().copied().chain(["a city"]);
        for name in cities {
            for unit in unit_names() {
                for count in [1u8, 9, 16, 99] {
                    let raise = format!("raise {count} {unit}");
                    for text in [garrison_reason(name, 99, 99, &raise, true), field_reason(&raise, false), field_reason(&raise, true)] {
                        assert!(text.len() <= MAX_REASON, "{} bytes: {text}", text.len());
                        assert!(!text.contains("enemies") || text.ends_with("; enemies are near"), "{text}");
                        assert!(text.contains(&raise), "{text}");
                    }
                }
            }
        }
    }

    /// Seat 0 founds a second city, its capital is fully garrisoned, the new city is empty, and an army with nothing
    /// to do stands beside the capital: it heads for the new city, and its reason must say so.
    fn two_cities(seed: u32) -> Option<(Box<MatchState>, u8, u8, u8)> {
        let mut state = generated(seed);
        state.seats[0].temperament = ADVISER;
        state.header.round = 6;
        state.realms[0].stock = [60, 60, 20, 20, 0];
        let ctx = Ctx::new(&state, 0);
        let capital = *ctx.cities.first()?;
        let home = state.cities[usize::from(capital)].tile;
        let army = *ctx.armies.first()?;
        let site = (0..state.tile_count() as u16)
            .find(|&t| (3..=5).contains(&ctx.dist(home, t)) && crate::sites::site_value(&state, &ctx, t).is_some())?;
        state.armies[usize::from(army)].tile = site;
        let now = state.header.round_started_at;
        engine::apply(&mut state, 0, Order::FoundCity { army }, now).ok()?;
        let new = state.tiles[usize::from(site)].city;
        let beside = crate::fields::neighbours(&state, home).find(|&t| {
            let tile = &state.tiles[usize::from(t)];
            tile.terrain <= WASTES && tile.city == NONE && ctx.dist(t, site) >= 2
        })?;
        state.armies[usize::from(army)].tile = beside;
        let free = state.armies.iter().position(|a| a.units == [0; 3])?;
        state.armies[free].owner = 0;
        state.armies[free].tile = home;
        state.armies[free].units = [10, 0, 0];
        Some((state, army, capital, new))
    }

    #[test]
    fn the_return_reason_names_the_city_the_army_is_sent_to() {
        for seed in 0..50 {
            let Some((state, army, capital, new)) = two_cities(seed) else {
                continue;
            };
            let ctx = Ctx::new(&state, 0);
            let goals = Goals::new(&state, &ctx);
            let tile = state.armies[usize::from(army)].tile;
            let sent = crate::spare::destination(&state, &ctx, &goals, tile).map(|(city, _)| city);
            assert_eq!(sent, Some(new), "seed {seed}: the empty new city is short of defenders, the capital is not");
            let because = home_reason(&Step { known: &state, sim: &state, seat: 0 }, &ctx, &goals, army);
            assert!(because.contains(city_name(&state, new)), "seed {seed}: {because}");
            assert!(!because.contains(city_name(&state, capital)), "seed {seed}: {because}");
            return;
        }
        panic!("no map in 50 seeds gave seat 0 a second city to test");
    }
}
