//! What a seat knows at the moment of a decision: its holdings, its budget and the armies it can see.
use alloc::vec::Vec;

use engine::data::*;
use engine::map::hex;
use engine::orders::{army_cap, army_size_cap, city_cap};
use engine::round::upkeep_cost;
use engine::*;

/// A visible foreign army.
#[derive(Clone, Copy, Debug)]
pub struct Foe {
    pub slot: u8,
    pub owner: u8,
    pub tile: u16,
    pub power: u32,
    pub units: [u8; 3],
}

pub struct Ctx {
    pub seat: u8,
    pub realm: u8,
    pub temper: u8,
    /// The seat is planned by an agent's advisers (`profile::ADVISER`), not a house bot.
    pub adviser: bool,
    /// Advisers only: the realm cannot grow in peace (`boxed::detect`).
    pub boxed: bool,
    pub round: u8,
    pub last_round: u8,
    pub cols: u8,
    pub sight: TileSet,
    pub cities: Vec<u8>,
    pub armies: Vec<u8>,
    pub city_cap: u8,
    pub army_cap: u8,
    pub size_cap: u8,
    pub income: [i32; 5],
    pub upkeep: [u32; 5],
    pub stock: [u32; 5],
    /// Visible armies of realms this seat is at war with.
    pub foes: Vec<Foe>,
    /// Visible armies of met realms at unsworn peace: they may declare war at no cost.
    pub strangers: Vec<Foe>,
}

impl Ctx {
    pub fn new(state: &MatchState, seat: u8) -> Self {
        let i = usize::from(seat);
        let sight = engine::sight(state, seat);
        let (foes, strangers) = visible_armies(state, seat, &sight);
        let temperament = state.seats[i].temperament;
        let adviser = temperament == crate::profile::ADVISER;
        let mut ctx = Self {
            seat,
            realm: state.seats[i].realm,
            temper: if adviser { crate::profile::adviser_temper(state.seats[i].realm) } else { temperament.min(2) },
            adviser,
            boxed: false,
            round: state.header.round,
            last_round: state.header.rounds_total,
            cols: state.header.cols,
            sight,
            cities: own_cities(state, seat),
            armies: own_armies(state, seat),
            city_cap: city_cap(state, seat),
            army_cap: army_cap(state, seat),
            size_cap: army_size_cap(state, seat),
            income: engine::income(state, seat),
            upkeep: upkeep_cost(state, seat),
            stock: state.realms[i].stock,
            foes,
            strangers,
        };
        ctx.boxed = adviser && crate::boxed::detect(state, &ctx);
        ctx
    }

    /// Change in stock per round after upkeep.
    pub fn net(&self, resource: usize) -> i32 {
        self.income[resource] - self.upkeep[resource] as i32
    }

    pub fn dist(&self, a: u16, b: u16) -> u8 {
        hex::distance(self.cols, a, b)
    }

    pub fn total_units(&self, state: &MatchState) -> u16 {
        self.armies
            .iter()
            .map(|&a| units_of(state.armies[usize::from(a)].units))
            .sum()
    }

    pub fn at_war_with_anyone(&self, state: &MatchState) -> bool {
        (0..state.seat_count() as u8).any(|o| stance_of(state, self.seat, o) == AT_WAR)
    }

    /// Estimated power of hostile armies that could strike the tile within a round.
    pub fn threat_to(&self, tile: u16) -> u32 {
        let mut total = 0;
        for foe in &self.foes {
            if self.dist(foe.tile, tile) <= reach(foe.units) {
                total += foe.power;
            }
        }
        for foe in &self.strangers {
            if self.dist(foe.tile, tile) <= 2 {
                total += foe.power * 2 / 5;
            }
        }
        total
    }

    /// Power of armies of realms at war with the seat that could strike the tile within a round.
    pub fn war_threat_to(&self, tile: u16) -> u32 {
        self.foes
            .iter()
            .filter(|f| self.dist(f.tile, tile) <= reach(f.units))
            .map(|f| f.power)
            .sum()
    }

    pub fn is_city_tile(&self, state: &MatchState, tile: u16) -> bool {
        self.cities
            .iter()
            .any(|&c| state.cities[usize::from(c)].tile == tile)
    }
}

pub fn units_of(units: [u8; 3]) -> u16 {
    units.iter().map(|&u| u16::from(u)).sum()
}

pub fn stance_of(state: &MatchState, a: u8, b: u8) -> u8 {
    if a == b || usize::from(a) >= MAX_SEATS || usize::from(b) >= MAX_SEATS {
        return UNMET;
    }
    state.stances[usize::from(a)][usize::from(b)].kind
}

/// How far an army can strike within one round of three Orders.
pub fn reach(units: [u8; 3]) -> u8 {
    if units[FOOT] == 0 && units[BOW] == 0 && units[HORSE] != 0 {
        6
    } else {
        3
    }
}

/// Plain power estimate: count × strength × age, without terrain or counters.
pub fn army_power(state: &MatchState, owner: u8, units: [u8; 3]) -> u32 {
    let age = state
        .realms
        .get(usize::from(owner))
        .map_or(1, |r| r.age.clamp(1, 4));
    let base: u32 = units
        .iter()
        .zip(UNIT_STRENGTH)
        .map(|(&n, s)| u32::from(n) * s)
        .sum();
    base * AGE_POWER[usize::from(age - 1)] / SCALE
}

/// Militia and walls of a city as plain power, without its garrison.
pub fn militia_power(state: &MatchState, city: &City) -> u32 {
    let mut power = MILITIA[usize::from(city.level.clamp(1, 3) - 1)];
    if state
        .realms
        .get(usize::from(city.owner))
        .is_some_and(|r| r.techs[CROWN_TRACK] >= 2)
    {
        power = power * 3 / 2;
    }
    if city.walls != 0 {
        power = power * 3 / 2;
    }
    power
}

/// Units of the seat's own armies standing on the tile.
pub fn garrison_units(state: &MatchState, seat: u8, tile: u16) -> u16 {
    state
        .armies
        .iter()
        .filter(|a| a.owner == seat && a.tile == tile)
        .map(|a| units_of(a.units))
        .sum()
}

fn own_cities(state: &MatchState, seat: u8) -> Vec<u8> {
    (0..MAX_CITIES as u8)
        .filter(|&c| {
            let city = &state.cities[usize::from(c)];
            city.owner == seat && (1..=3).contains(&city.level)
        })
        .collect()
}

fn own_armies(state: &MatchState, seat: u8) -> Vec<u8> {
    (0..MAX_ARMIES as u8)
        .filter(|&a| {
            let army = &state.armies[usize::from(a)];
            army.owner == seat
                && units_of(army.units) != 0
                && usize::from(army.tile) < state.tile_count()
        })
        .collect()
}

fn visible_armies(state: &MatchState, seat: u8, sight: &TileSet) -> (Vec<Foe>, Vec<Foe>) {
    let mut foes = Vec::new();
    let mut strangers = Vec::new();
    for slot in 0..MAX_ARMIES as u8 {
        let army = &state.armies[usize::from(slot)];
        if army.owner == seat
            || !state.is_living(army.owner)
            || units_of(army.units) == 0
            || !sight.contains(army.tile)
            || engine::is_concealed(state, slot, seat)
        {
            continue;
        }
        let foe = Foe {
            slot,
            owner: army.owner,
            tile: army.tile,
            power: army_power(state, army.owner, army.units),
            units: army.units,
        };
        match stance_of(state, seat, army.owner) {
            AT_WAR => foes.push(foe),
            PEACE => strangers.push(foe),
            _ => {}
        }
    }
    (foes, strangers)
}

/// Whether an army on `tile` would be in supply at the round's start: own or allied land within `SUPPLY_RANGE`, or
/// Logistics (`engine::round::supplied`).
pub fn supplied_at(state: &MatchState, seat: u8, tile: u16) -> bool {
    let cols = state.header.cols;
    state.realms[usize::from(seat)].techs[engine::data::WAR] >= 2
        || (0..state.tile_count() as u16).any(|t| {
            let owner = state.tiles[usize::from(t)].owner;
            let ours = owner == seat || crate::ctx::stance_of(state, seat, owner) == engine::data::ALLIANCE;
            ours && engine::map::hex::distance(cols, tile, t) <= engine::data::SUPPLY_RANGE
        })
}
