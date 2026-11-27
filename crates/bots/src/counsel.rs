//! Counsel notes: up to three plain sentences for an agent: the biggest threat, the best opportunity, the
//! nearest goal. Written from the seat's knowledge only (`knowledge::fogged`).
use std::string::String;
use std::vec::Vec;

use engine::data::*;
use engine::orders::MoveKind;
use engine::research::{next_age, research_cost};
use engine::*;

use crate::ctx::{stance_of, units_of, Ctx};
use crate::names::{city_name, tile_id};
use crate::{goals::Goals, sites};

pub fn counsel(state: &MatchState, seat: u8, out: &mut Vec<String>) {
    out.clear();
    if state.header.phase != PLAYING || !state.is_living(seat) {
        return;
    }
    let fog = crate::knowledge::fogged(state, seat);
    let state = &*fog;
    let ctx = Ctx::new(state, seat);
    let goals = Goals::new(state, &ctx);
    out.extend(threat(state, &ctx));
    out.extend(opportunity(state, &ctx, &goals));
    out.extend(goal(state, &ctx));
    out.truncate(3);
}

fn realm_of(state: &MatchState, seat: u8) -> &'static str {
    strings::realm_name(state.seats[usize::from(seat)].realm)
}

fn threat(state: &MatchState, ctx: &Ctx) -> Option<String> {
    let near = ctx
        .foes
        .iter()
        .filter_map(|f| {
            let (city, d) = ctx
                .cities
                .iter()
                .map(|&c| (c, ctx.dist(state.cities[usize::from(c)].tile, f.tile)))
                .min_by_key(|&(_, d)| d)?;
            (d <= 4).then_some((f, city, d))
        })
        .max_by_key(|&(f, _, d)| (f.power, core::cmp::Reverse(d)));
    if let Some((foe, city, d)) = near {
        return Some(format!(
            "{}'s army of {} is {} tiles from {}; garrison it or strike first.",
            realm_of(state, foe.owner),
            units_of(foe.units),
            d,
            city_name(state, city)
        ));
    }
    if let Some(enemy) = (0..state.seat_count() as u8).find(|&o| stance_of(state, ctx.seat, o) == AT_WAR) {
        return Some(format!(
            "You are at war with {}; keep your cities garrisoned.",
            realm_of(state, enemy)
        ));
    }
    standing(state, ctx.seat)
}

/// Where the seat stands on Renown. It leads only when strictly ahead of every other living realm.
fn standing(state: &MatchState, seat: u8) -> Option<String> {
    let mine = engine::renown(state, seat);
    let rival = crate::leaders(state).into_iter().find(|&s| s != seat)?;
    let best = engine::renown(state, rival);
    if mine > best {
        return Some("You lead on Renown; expect rivals to turn on you.".into());
    }
    if mine == best {
        return Some(format!("You are level with {} on Renown at {mine}.", realm_of(state, rival)));
    }
    Some(format!("{} leads on Renown with {best}; you have {mine}.", realm_of(state, rival)))
}

fn opportunity(state: &MatchState, ctx: &Ctx, goals: &Goals) -> Option<String> {
    let cols = ctx.cols;
    let mut pillage = None;
    for &army in &ctx.armies {
        let from = state.armies[usize::from(army)].tile;
        for to in crate::fields::neighbours(state, from).filter(|&t| ctx.sight.contains(t)) {
            match engine::move_kind(state, army, to) {
                Ok(MoveKind::Attack) => {
                    let Some(p) = engine::battle_preview(state, army, to) else {
                        continue;
                    };
                    if p.attacker_wins {
                        return Some(format!(
                            "Your army {} at {} can win at {} ({} vs {}).",
                            army,
                            tile_id(cols, from),
                            tile_id(cols, to),
                            p.attacker_power,
                            p.defender_power
                        ));
                    }
                }
                Ok(MoveKind::Pillage) => pillage = pillage.or(Some((army, to))),
                _ => {}
            }
        }
    }
    if let Some((army, to)) = pillage {
        return Some(format!("Your army {army} can burn an undefended enemy holding at {}.", tile_id(cols, to)));
    }
    if let Some(tile) = nearest_ruin(state, ctx, goals) {
        return Some(format!("A ruin lies at {}; the first army there takes its reward.", tile_id(cols, tile)));
    }
    let (site, _) = sites::best_site(state, ctx)?;
    Some(format!("{} is a good site for your next city.", tile_id(cols, site)))
}

fn nearest_ruin(state: &MatchState, ctx: &Ctx, goals: &Goals) -> Option<u16> {
    state
        .header
        .ruin_tiles
        .iter()
        .copied()
        .filter(|&t| t != NO_TILE && goals.ruins.at(t) == 0)
        .map(|t| {
            let near = ctx
                .armies
                .iter()
                .map(|&a| ctx.dist(state.armies[usize::from(a)].tile, t))
                .min()
                .unwrap_or(u8::MAX);
            (near, t)
        })
        .filter(|&(near, _)| near <= 6)
        .min()
        .map(|(_, t)| t)
}

fn goal(state: &MatchState, ctx: &Ctx) -> Option<String> {
    let realm = &state.realms[usize::from(ctx.seat)];
    if let Some((needed, cost)) = next_age(state, ctx.seat) {
        let techs: u8 = realm.techs.iter().sum();
        let age = usize::from(realm.age);
        if techs >= needed {
            let name = strings::get(&strings::AGE_NAMES, age);
            let grain = u32::from(cost[GRAIN]).saturating_sub(realm.stock[GRAIN]);
            let gold = u32::from(cost[GOLD]).saturating_sub(realm.stock[GOLD]);
            if grain == 0 && gold == 0 {
                return Some(format!("You can enter the {name} now for {} grain and {} gold.", cost[GRAIN], cost[GOLD]));
            }
            return Some(format!("You have the techs for the {name}; you need {grain} more grain and {gold} more gold."));
        }
    }
    let lore = realm.stock[LORE];
    let (track, cost) = (0..4u8)
        .filter_map(|t| research_cost(state, ctx.seat, t).map(|c| (t, c)))
        .min_by_key(|&(t, c)| (c, t))?;
    let level = usize::from(realm.techs[usize::from(track)]);
    let name = strings::TECH_NAMES[usize::from(track)][level];
    if u32::from(cost) <= lore {
        return Some(format!("You can research {name} now for {cost} lore."));
    }
    Some(format!("You are {} lore from {name}.", u32::from(cost) - lore))
}
