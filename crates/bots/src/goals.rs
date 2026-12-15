//! Shared goals for one decision: where to explore, settle, defend and strike, and who guards what.
use alloc::vec::Vec;

use engine::data::*;
use engine::sight::{last_seen_city, last_seen_feature, last_seen_improvement, terrain_known};
use engine::*;

use crate::ctx::{army_power, garrison_units, militia_power, stance_of, Ctx};
use crate::fields::{self, Field};
use crate::sites;

pub struct Goals {
    pub frontier: Field,
    pub ruins: Field,
    pub site: Option<(u16, i32)>,
    pub site_field: Field,
    pub settler: Option<u8>,
    pub enemy: Field,
    pub defend: Field,
    /// Distance to the city where field armies gather.
    pub gather: Field,
    /// Desired garrison units per own city slot.
    pub wanted: Vec<(u8, u16)>,
    /// The city where new field units are raised and field armies gather.
    pub muster: Option<u8>,
    /// At war: the field army that leads the strike, the power it needs before it marches, and the field
    /// other field armies follow to join it.
    pub main: Option<u8>,
    pub need: u32,
    pub join: Field,
    /// A Chancellor late in the match gathers its field army next to the sworn partner it may turn on.
    pub staging: bool,
    /// Whether a city's militia and garrison are outmatched by enemies in reach: then even the main army
    /// comes home.
    pub peril: bool,
}

impl Goals {
    pub fn new(state: &MatchState, ctx: &Ctx) -> Self {
        let wanted: Vec<(u8, u16)> = ctx
            .cities
            .iter()
            .map(|&c| (c, wanted_garrison(state, ctx, c)))
            .collect();
        let site = sites::best_site(state, ctx);
        let site_field = match site {
            Some((tile, _)) => fields::build(state, ctx.seat, &[tile]),
            None => Field::empty(),
        };
        let mut goals = Self {
            frontier: frontier(state, ctx),
            ruins: ruins(state, ctx),
            site,
            site_field,
            settler: None,
            enemy: enemy(state, ctx),
            defend: Field::empty(),
            gather: Field::empty(),
            wanted,
            muster: None,
            main: None,
            need: 0,
            join: Field::empty(),
            staging: false,
            peril: false,
        };
        goals.defend = defend(state, ctx, &goals.wanted);
        goals.peril = ctx.cities.iter().any(|&c| outmatched(state, ctx, c));
        let mark = betrayal_mark(state, ctx).or_else(|| crate::boxed::way_out(state, ctx).map(|(_, tile)| tile));
        let toward = mark.map(|t| fields::build(state, ctx.seat, &[t]));
        goals.staging = mark.is_some();
        goals.muster = muster(state, ctx, toward.as_ref().unwrap_or(&goals.enemy), goals.staging);
        if let Some(city) = goals.muster {
            let active = goals.staging || ctx.at_war_with_anyone(state);
            let camp = camp(state, ctx, toward.as_ref().unwrap_or(&goals.enemy), city, active);
            goals.gather = fields::build(state, ctx.seat, &[camp]);
        }
        goals.settler = goals.pick_settler(state, ctx);
        if ctx.at_war_with_anyone(state) {
            goals.need = strike_need(state, ctx);
            goals.main = goals.pick_main(state, ctx);
            if let Some(main) = goals.main {
                goals.join = fields::build(state, ctx.seat, &[state.armies[usize::from(main)].tile]);
            }
        }
        goals
    }

    /// Power of the units an army could take into the field without leaving its city short.
    pub fn field_power(&self, state: &MatchState, ctx: &Ctx, army: u8) -> u32 {
        let a = &state.armies[usize::from(army)];
        let total = u32::from(crate::ctx::units_of(a.units).max(1));
        army_power(state, ctx.seat, a.units) * u32::from(self.spare(state, ctx, army)) / total
    }

    fn pick_main(&self, state: &MatchState, ctx: &Ctx) -> Option<u8> {
        ctx.armies
            .iter()
            .copied()
            .filter(|&a| Some(a) != self.settler && self.spare(state, ctx, a) > 0)
            .filter(|&a| self.enemy.from(state, state.armies[usize::from(a)].tile) <= 16)
            .max_by_key(|&a| (self.field_power(state, ctx, a), core::cmp::Reverse(a)))
    }

    pub fn wanted_at(&self, state: &MatchState, tile: u16) -> u16 {
        self.wanted
            .iter()
            .find(|&&(c, _)| state.cities[usize::from(c)].tile == tile)
            .map_or(0, |&(_, w)| w)
    }

    /// Units an army may take away from the tile it stands on without leaving a city short.
    pub fn spare(&self, state: &MatchState, ctx: &Ctx, army: u8) -> u16 {
        let a = &state.armies[usize::from(army)];
        let total = crate::ctx::units_of(a.units);
        let wanted = self.wanted_at(state, a.tile);
        let here = garrison_units(state, ctx.seat, a.tile);
        total.min(here.saturating_sub(wanted))
    }

    fn pick_settler(&self, state: &MatchState, ctx: &Ctx) -> Option<u8> {
        self.site?;
        ctx.armies
            .iter()
            .copied()
            .filter(|&a| self.spare(state, ctx, a) > 0)
            .min_by_key(|&a| {
                let tile = state.armies[usize::from(a)].tile;
                (self.site_field.from(state, tile), a)
            })
            .filter(|&a| self.site_field.from(state, state.armies[usize::from(a)].tile) < 12)
    }
}

fn wanted_garrison(state: &MatchState, ctx: &Ctx, slot: u8) -> u16 {
    let city = &state.cities[usize::from(slot)];
    let threat = ctx.threat_to(city.tile);
    let militia = militia_power(state, city);
    let per_unit = (army_power(state, ctx.seat, [1, 0, 0]) * 5 / 4).max(1);
    let needed = (threat * 6 / 5).saturating_sub(militia);
    let by_threat = needed.div_ceil(per_unit) as u16;
    let met = (0..state.seat_count() as u8).any(|o| stance_of(state, ctx.seat, o) == PEACE)
        || ctx.at_war_with_anyone(state);
    let baseline = match (city.capital != 0, ctx.round) {
        (_, r) if r < 3 => 0,
        (true, _) => [4, 3, 3][usize::from(ctx.temper)] + u16::from(met),
        (false, r) if r >= 6 => 2 + u16::from(met),
        _ => u16::from(met),
    };
    by_threat.max(baseline).min(u16::from(ctx.size_cap))
}

fn frontier(state: &MatchState, ctx: &Ctx) -> Field {
    let sources: Vec<u16> = (0..state.tile_count() as u16)
        .filter(|&t| !terrain_known(state, ctx.seat, t))
        .collect();
    fields::build(state, ctx.seat, &sources)
}

fn ruins(state: &MatchState, ctx: &Ctx) -> Field {
    let sources: Vec<u16> = state
        .header
        .ruin_tiles
        .iter()
        .copied()
        .filter(|&t| t != NO_TILE && last_seen_feature(state, ctx.seat, t) == Some(RUIN))
        .collect();
    fields::build(state, ctx.seat, &sources)
}

/// Power the strike needs to take the softest known city of a realm at war with the seat, with a margin.
fn strike_need(state: &MatchState, ctx: &Ctx) -> u32 {
    crate::rivals::others(state, ctx.seat)
        .filter(|&o| stance_of(state, ctx.seat, o) == AT_WAR)
        .filter_map(|o| crate::rivals::softest_city(state, ctx, o))
        .map(|(_, d)| d * 23 / 20)
        .min()
        .unwrap_or(0)
}

/// Where field armies wait: a tile of the seat's next to the muster city, toward the enemy; else the city.
fn camp(state: &MatchState, ctx: &Ctx, enemy: &Field, city: u8, active: bool) -> u16 {
    let tile = state.cities[usize::from(city)].tile;
    if !active {
        return tile;
    }
    fields::neighbours(state, tile)
        .filter(|&t| {
            let entry = &state.tiles[usize::from(t)];
            entry.owner == ctx.seat && entry.city == NONE && entry.terrain <= WASTES
        })
        .min_by_key(|&t| (enemy.at(t), t))
        .unwrap_or(tile)
}

/// Holdings to burn and weaker armies to catch, when no city is within the strike's reach.
fn raid_targets(state: &MatchState, ctx: &Ctx, strike: u32) -> Vec<u16> {
    let mut out: Vec<u16> = ctx
        .sight
        .iter()
        .filter(|&t| {
            let tile = &state.tiles[usize::from(t)];
            let improved = last_seen_improvement(state, ctx.seat, t).is_some_and(|i| i != 0 && i != WONDER);
            improved && tile.owner != NONE && tile.city == NONE && stance_of(state, ctx.seat, tile.owner) == AT_WAR
        })
        .collect();
    out.extend(ctx.foes.iter().filter(|f| f.power * 10 < strike * 9).map(|f| f.tile));
    out
}

/// Targets worth marching on: cities the strike force could take first; otherwise holdings to burn and
/// weaker armies; otherwise any known land of the enemy.
fn enemy(state: &MatchState, ctx: &Ctx) -> Field {
    let strike = crate::rivals::strike_power(state, ctx);
    let mut sources = Vec::new();
    for c in 0..MAX_CITIES as u8 {
        if let Some(seen) = last_seen_city(state, ctx.seat, c) {
            let hostile = stance_of(state, ctx.seat, seen.owner) == AT_WAR && state.is_living(seen.owner);
            if hostile && crate::rivals::city_defence(state, ctx, c) * 10 < strike * 11 {
                sources.push(state.cities[usize::from(c)].tile);
            }
        }
    }
    if !sources.is_empty() {
        return fields::build(state, ctx.seat, &sources);
    }
    sources.extend(raid_targets(state, ctx, strike));
    if sources.is_empty() {
        sources.extend((0..state.tile_count() as u16).filter(|&t| {
            let owner = state.tiles[usize::from(t)].owner;
            owner != NONE && stance_of(state, ctx.seat, owner) == AT_WAR && terrain_known(state, ctx.seat, t)
        }));
    }
    fields::build(state, ctx.seat, &sources)
}

fn defend(state: &MatchState, ctx: &Ctx, wanted: &[(u8, u16)]) -> Field {
    let sources: Vec<u16> = wanted
        .iter()
        .filter(|&&(c, w)| {
            let tile = state.cities[usize::from(c)].tile;
            garrison_units(state, ctx.seat, tile) < w && ctx.war_threat_to(tile) > 0
        })
        .map(|&(c, _)| state.cities[usize::from(c)].tile)
        .collect();
    fields::build(state, ctx.seat, &sources)
}

/// The city where field armies gather: at war, the city closest to the enemy; otherwise the capital if held,
/// else the oldest city.
pub fn muster(state: &MatchState, ctx: &Ctx, enemy: &Field, staging: bool) -> Option<u8> {
    let at_war = staging || ctx.at_war_with_anyone(state);
    ctx.cities.iter().copied().min_by_key(|&c| {
        let city = &state.cities[usize::from(c)];
        let front = if at_war { enemy.from(state, city.tile) } else { 0 };
        (front, u8::from(city.capital == 0), c)
    })
}

/// The tile of the softest city of a sworn partner a Chancellor may betray in the closing rounds.
fn betrayal_mark(state: &MatchState, ctx: &Ctx) -> Option<u16> {
    let realm = &state.realms[usize::from(ctx.seat)];
    let late = ctx.round + 5 >= ctx.last_round;
    if ctx.temper != crate::profile::CHANCELLOR || state.header.mode == BANNERS || !late || realm.oaths_broken > 0 {
        return None;
    }
    if ctx.at_war_with_anyone(state) || crate::rivals::leaders(state).first() == Some(&ctx.seat) {
        return None;
    }
    crate::rivals::others(state, ctx.seat)
        .filter(|&o| matches!(stance_of(state, ctx.seat, o), TRUCE | ALLIANCE))
        .filter_map(|o| crate::rivals::softest_city(state, ctx, o))
        .min_by_key(|&(c, d)| (d, c))
        .map(|(c, _)| state.cities[usize::from(c)].tile)
}

/// Enemies at war in reach of the city outgun its militia, walls and garrison.
fn outmatched(state: &MatchState, ctx: &Ctx, slot: u8) -> bool {
    let city = &state.cities[usize::from(slot)];
    let garrison: u32 = state
        .armies
        .iter()
        .filter(|a| a.tile == city.tile && a.owner == ctx.seat)
        .map(|a| army_power(state, ctx.seat, a.units) * 3 / 2)
        .sum();
    ctx.war_threat_to(city.tile) > militia_power(state, city) + garrison
}
