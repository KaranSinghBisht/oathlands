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
        Order::Recruit { city, .. } => recruit_reason(step, city),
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
        _ if !step.tile_known(to) => "explore: new land, ruins and city sites lie in the fog".into(),
        _ => "scout toward unexplored land".into(),
    }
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

fn recruit_reason(step: &Step, city: u8) -> String {
    let ctx = Ctx::new(step.sim, step.seat);
    let goals = Goals::new(step.sim, &ctx);
    let tile = step.sim.cities[usize::from(city)].tile;
    let name = city_name(step.sim, city);
    let short = goals.wanted_at(step.sim, tile).saturating_sub(garrison_units(step.sim, step.seat, tile));
    match (short, ctx.threat_to(tile) > 0) {
        (0, _) if ctx.at_war_with_anyone(step.sim) => "raise a field army for the war".into(),
        (0, _) => "raise a field army to guard your land and strike later".into(),
        (n, true) => format!("{name} needs {n} more defenders; enemies are near"),
        (n, false) => format!("{name} needs {n} more defenders to hold"),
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
