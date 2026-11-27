//! How a seat sizes up the other realms: who borders it, who is weak, who leads, who it has reason to fight
//! and who it has reason to stand beside. Only what the seat may know: standings, treaties between realms it
//! has met, armies in sight and cities as last seen.
use alloc::vec::Vec;

use engine::data::*;
use engine::sight::{last_seen_city, last_seen_feature, terrain_known};
use engine::*;

use crate::ctx::{army_power, militia_power, stance_of, Ctx};
use crate::profile::{CHANCELLOR, REAVER};

/// Living realms other than the seat.
pub fn others(state: &MatchState, seat: u8) -> impl Iterator<Item = u8> + '_ {
    (0..state.seat_count() as u8).filter(move |&o| o != seat && state.is_living(o))
}

/// Seats ordered by Renown, highest first.
pub fn leaders(state: &MatchState) -> Vec<u8> {
    let mut seats: Vec<u8> = (0..state.seat_count() as u8).filter(|&s| state.is_living(s)).collect();
    seats.sort_by_key(|&s| (-engine::renown(state, s), s));
    seats
}

/// The Renown leader if it is clearly ahead of the field: 15% and 6 points over the second.
pub fn runaway(state: &MatchState) -> Option<u8> {
    let ranks = leaders(state);
    let (&first, &second) = (ranks.first()?, ranks.get(1)?);
    let (a, b) = (engine::renown(state, first), engine::renown(state, second));
    (a * 100 >= b * 115 && a >= b + 6).then_some(first)
}

pub fn cities_of(state: &MatchState, seat: u8) -> u32 {
    state.cities.iter().filter(|c| c.owner == seat && (1..=3).contains(&c.level)).count() as u32
}

/// The seat's whole army power.
pub fn my_force(state: &MatchState, ctx: &Ctx) -> u32 {
    ctx.armies
        .iter()
        .map(|&a| army_power(state, ctx.seat, state.armies[usize::from(a)].units))
        .sum()
}

/// Estimated army power of another realm: what is in sight, but at least three units per city at its age.
pub fn their_force(state: &MatchState, ctx: &Ctx, other: u8) -> u32 {
    let seen: u32 = (0..MAX_ARMIES)
        .map(|a| &state.armies[a])
        .filter(|a| a.owner == other && ctx.sight.contains(a.tile))
        .map(|a| army_power(state, other, a.units))
        .sum();
    let guess = cities_of(state, other) * army_power(state, other, [3, 0, 0]);
    seen.max(guess)
}

/// Whether the two realms are at war, as far as this seat can know (it has met both).
pub fn known_war(state: &MatchState, seat: u8, a: u8, b: u8) -> bool {
    let met = |o: u8| o == seat || stance_of(state, seat, o) != UNMET;
    met(a) && met(b) && stance_of(state, a, b) == AT_WAR
}

pub fn wars_of(state: &MatchState, seat: u8) -> usize {
    others(state, seat).filter(|&o| stance_of(state, seat, o) == AT_WAR).count()
}

pub fn alliances_of(state: &MatchState, seat: u8) -> usize {
    others(state, seat).filter(|&o| stance_of(state, seat, o) == ALLIANCE).count()
}

/// Most alliances a bot keeps at once: one, or two in matches of seven or eight realms.
pub fn alliance_cap(state: &MatchState) -> usize {
    if state.seat_count() >= 7 {
        2
    } else {
        1
    }
}

/// Distance from the seat's land to the nearest known land of the other realm.
pub fn border_gap(state: &MatchState, ctx: &Ctx, other: u8) -> u8 {
    let count = state.tile_count() as u16;
    let mine: Vec<u16> = (0..count).filter(|&t| state.tiles[usize::from(t)].owner == ctx.seat).collect();
    (0..count)
        .filter(|&t| state.tiles[usize::from(t)].owner == other && terrain_known(state, ctx.seat, t))
        .flat_map(|t| mine.iter().map(move |&m| (t, m)))
        .map(|(t, m)| ctx.dist(t, m))
        .min()
        .unwrap_or(u8::MAX)
}

/// A rare node the other realm holds close to the seat's cities.
fn covets(state: &MatchState, ctx: &Ctx, other: u8) -> bool {
    (0..state.tile_count() as u16).any(|t| {
        state.tiles[usize::from(t)].owner == other
            && last_seen_feature(state, ctx.seat, t).is_some_and(|f| (FIRST_NODE..=RUNES).contains(&f))
            && ctx.cities.iter().any(|&c| ctx.dist(state.cities[usize::from(c)].tile, t) <= 4)
    })
}

/// Estimated defence of a known city: militia and walls, a garrison in sight or a guess.
pub fn city_defence(state: &MatchState, ctx: &Ctx, slot: u8) -> u32 {
    let city = &state.cities[usize::from(slot)];
    let garrison: u32 = if ctx.sight.contains(city.tile) {
        state
            .armies
            .iter()
            .filter(|a| a.tile == city.tile && a.owner == city.owner)
            .map(|a| army_power(state, a.owner, a.units) * 3 / 2)
            .sum()
    } else {
        army_power(state, city.owner, [2, 1, 0]) * 3 / 2
    };
    militia_power(state, city) + garrison
}

/// The other realm's known city that is cheapest to take, with its estimated defence.
pub fn softest_city(state: &MatchState, ctx: &Ctx, other: u8) -> Option<(u8, u32)> {
    (0..MAX_CITIES as u8)
        .filter(|&c| last_seen_city(state, ctx.seat, c).is_some_and(|s| s.owner == other))
        .filter(|&c| state.cities[usize::from(c)].owner == other)
        .map(|c| (c, city_defence(state, ctx, c)))
        .min_by_key(|&(c, d)| (d, c))
}

/// The seat's strongest single army.
pub fn strike_power(state: &MatchState, ctx: &Ctx) -> u32 {
    ctx.armies
        .iter()
        .map(|&a| army_power(state, ctx.seat, state.armies[usize::from(a)].units))
        .max()
        .unwrap_or(0)
}

/// Whether the seat is ahead in a war: it can take a city, or it clearly outguns the other realm.
pub fn winning(state: &MatchState, ctx: &Ctx, other: u8) -> bool {
    let strike = strike_power(state, ctx);
    let city = softest_city(state, ctx, other).is_some_and(|(_, d)| strike * 10 > d * 11);
    city || my_force(state, ctx) * 10 >= their_force(state, ctx, other) * 13
}

/// Whether the other realm's visible armies outmatch this realm's whole force.
pub fn losing_to(state: &MatchState, ctx: &Ctx, other: u8) -> bool {
    let theirs: u32 = ctx.foes.iter().filter(|f| f.owner == other).map(|f| f.power).sum();
    theirs > my_force(state, ctx) * 6 / 5
}

/// How many rounds the two realms have held their current stance.
pub fn stance_age(state: &MatchState, a: u8, b: u8) -> u8 {
    let entry = &state.stances[usize::from(a)][usize::from(b)];
    state.header.round.saturating_sub(entry.since_round)
}

/// Reasons to go to war with a met realm at peace, as a score. Zero for realms that are not neighbours.
pub fn motive(state: &MatchState, ctx: &Ctx, other: u8) -> i32 {
    let gap = border_gap(state, ctx, other);
    if gap > 5 {
        return 0;
    }
    let mut score = if gap <= 2 { 2 } else { 1 };
    if covets(state, ctx, other) {
        score += 2;
    }
    let (mine, theirs) = (my_force(state, ctx), their_force(state, ctx, other));
    score += match () {
        _ if mine * 10 >= theirs * 13 => 3,
        _ if mine >= theirs => 1,
        _ if mine * 10 < theirs * 7 => -3,
        _ => 0,
    };
    let distracted = others(state, ctx.seat).any(|x| x != other && known_war(state, ctx.seat, other, x));
    score += 2 * i32::from(distracted);
    if runaway(state) == Some(other) {
        score += if ctx.temper == CHANCELLOR { 4 } else { 2 };
    }
    if state.realms[usize::from(ctx.seat)].wronged_until[usize::from(other)] != 0
        || state.realms[usize::from(other)].oaths_broken > 0
    {
        score += 2;
    }
    let ally_of_foe = others(state, ctx.seat).any(|x| {
        stance_of(state, ctx.seat, x) == AT_WAR && stance_of(state, other, x) == ALLIANCE
    });
    score += 2 * i32::from(ally_of_foe);
    if engine::renown(state, other) * 5 < engine::renown(state, ctx.seat) * 4 {
        score += 1;
    }
    score
}

/// Motive needed before a temperament declares, and the first round it may.
pub fn war_bar(ctx: &Ctx) -> (i32, u8) {
    match ctx.temper {
        REAVER => (3, 3),
        CHANCELLOR => (4, 5),
        _ => (5, 6),
    }
}

/// A third realm both have reason to stand against: a shared war, or a runaway leader one of them borders.
pub fn common_cause(state: &MatchState, ctx: &Ctx, partner: u8) -> Option<u8> {
    let shared = others(state, ctx.seat).find(|&x| {
        x != partner && stance_of(state, ctx.seat, x) == AT_WAR && known_war(state, ctx.seat, partner, x)
    });
    shared.or_else(|| {
        let leader = runaway(state)?;
        let fronts = border_gap(state, ctx, leader) <= 4 || known_war(state, ctx.seat, partner, leader);
        (leader != ctx.seat && leader != partner && fronts).then_some(leader)
    })
}

/// One line per met realm: gap, motive and forces, for traces.
pub fn assess(state: &MatchState, ctx: &Ctx) -> alloc::string::String {
    use core::fmt::Write;
    let mut out = alloc::string::String::new();
    for o in others(state, ctx.seat).filter(|&o| stance_of(state, ctx.seat, o) != UNMET) {
        let _ = write!(
            out,
            " [{o} st{} gap{} mot{} mine{} theirs{} soft{:?} strike{}]",
            stance_of(state, ctx.seat, o),
            border_gap(state, ctx, o),
            motive(state, ctx, o),
            my_force(state, ctx),
            their_force(state, ctx, o),
            softest_city(state, ctx, o).map(|c| c.1),
            strike_power(state, ctx)
        );
    }
    out
}
