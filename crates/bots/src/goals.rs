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
        };
        goals.defend = defend(state, ctx, &goals.wanted);
        if let Some(city) = muster(state, ctx) {
            goals.gather = fields::build(state, ctx.seat, &[state.cities[usize::from(city)].tile]);
        }
        goals.settler = goals.pick_settler(state, ctx);
        goals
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

/// The strongest army the seat can field, as plain power.
fn strike_power(state: &MatchState, ctx: &Ctx) -> u32 {
    ctx.armies
        .iter()
        .map(|&a| army_power(state, ctx.seat, state.armies[usize::from(a)].units))
        .max()
        .unwrap_or(0)
}

/// Estimated defence of a known enemy city: militia, walls and any garrison in sight.
fn city_defence(state: &MatchState, ctx: &Ctx, slot: u8) -> u32 {
    let city = &state.cities[usize::from(slot)];
    let garrison: u32 = if ctx.sight.contains(city.tile) {
        state
            .armies
            .iter()
            .filter(|a| a.tile == city.tile && a.owner == city.owner)
            .map(|a| army_power(state, a.owner, a.units) * 3 / 2)
            .sum()
    } else {
        12
    };
    militia_power(state, city) + garrison
}

/// Targets worth marching on: cities the strike force could take, holdings to burn, weaker armies.
fn enemy(state: &MatchState, ctx: &Ctx) -> Field {
    let strike = strike_power(state, ctx);
    let mut sources = Vec::new();
    for c in 0..MAX_CITIES as u8 {
        if let Some(seen) = last_seen_city(state, ctx.seat, c) {
            let hostile = stance_of(state, ctx.seat, seen.owner) == AT_WAR && state.is_living(seen.owner);
            if hostile && city_defence(state, ctx, c) * 10 < strike * 11 {
                sources.push(state.cities[usize::from(c)].tile);
            }
        }
    }
    for t in ctx.sight.iter() {
        let tile = &state.tiles[usize::from(t)];
        let improved = last_seen_improvement(state, ctx.seat, t).is_some_and(|i| i != 0 && i != WONDER);
        if improved && tile.owner != NONE && tile.city == NONE && stance_of(state, ctx.seat, tile.owner) == AT_WAR {
            sources.push(t);
        }
    }
    sources.extend(ctx.foes.iter().filter(|f| f.power * 10 < strike * 9).map(|f| f.tile));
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
            garrison_units(state, ctx.seat, tile) < w && ctx.threat_to(tile) > 0
        })
        .map(|&(c, _)| state.cities[usize::from(c)].tile)
        .collect();
    fields::build(state, ctx.seat, &sources)
}

/// The city where field armies gather: the capital if held, else the oldest city.
pub fn muster(state: &MatchState, ctx: &Ctx) -> Option<u8> {
    ctx.cities
        .iter()
        .copied()
        .min_by_key(|&c| (u8::from(state.cities[usize::from(c)].capital == 0), c))
}
