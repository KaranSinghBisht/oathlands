//! `--trace INDEX`: a round-by-round account of one match, for reading what the bots do.
use engine::*;

fn units(state: &MatchState, seat: u8) -> u32 {
    state
        .armies
        .iter()
        .filter(|a| a.owner == seat)
        .map(|a| a.units.iter().map(|&u| u32::from(u)).sum::<u32>())
        .sum()
}

pub fn round(state: &MatchState) {
    println!("-- after round {} (phase {})", state.header.round, state.header.phase);
    for seat in 0..state.seat_count() as u8 {
        let i = usize::from(seat);
        let r = &state.realms[i];
        let cities = state.cities.iter().filter(|c| c.owner == seat).count();
        let tiles = state.tiles[..state.tile_count()].iter().filter(|t| t.owner == seat).count();
        let wars: Vec<u8> = (0..state.seat_count() as u8)
            .filter(|&o| state.stances[i][usize::from(o)].kind == engine::data::AT_WAR)
            .collect();
        println!(
            "  {seat} {:<11} {:<10} st{} renown {:>3} cities {cities} tiles {tiles:>3} units {:>2} age {} techs {:?} stock {:?} wars {:?} won {}",
            strings::realm_name(state.seats[i].realm),
            strings::TEMPERAMENT_IDS[usize::from(state.seats[i].temperament.min(2))],
            state.seats[i].status,
            renown(state, seat),
            units(state, seat),
            r.age,
            r.techs,
            r.stock,
            wars,
            r.battles_won,
        );
    }
}

pub fn orders(state: &MatchState, seat: u8, orders: &[Order]) {
    let list: Vec<String> = orders.iter().map(|o| format!("{o:?}")).collect();
    println!("  r{} seat {seat}: {}", state.header.round, list.join(" | "));
    println!("    rivals:{}", bots::assess(state, seat));
    println!("    plan: {}", bots::explain(state, seat, state.header.round_started_at));
}

/// Every attack an army could make right now, with its preview.
pub fn attacks(state: &MatchState) {
    for (i, a) in state.armies.iter().enumerate() {
        if a.owner == NONE || a.units.iter().all(|&u| u == 0) {
            continue;
        }
        for to in engine::map::hex::neighbors(state.header.cols, state.header.rows, a.tile) {
            if usize::from(to) >= state.tile_count() {
                continue;
            }
            if let Some(p) = engine::battle_preview(state, i as u8, to) {
                let city = state.tiles[usize::from(to)].city != NONE;
                println!(
                    "    attack? seat {} army {i} {:?} -> {to} city {city}: {} {} vs {}",
                    a.owner, a.units, if p.attacker_wins { "WIN" } else { "lose" }, p.attacker_power, p.defender_power
                );
            }
        }
    }
}
