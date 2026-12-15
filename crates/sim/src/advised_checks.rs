//! The play-test checks (player-plain-2): a note naming a city site the engine refuses, an army standing beside a
//! ruin it could take, an empty capital in the first rounds, and Renown left unbought in the last round.
use engine::data::*;
use engine::map::hex;
use engine::sight::{feature_known, last_seen_city};
use engine::*;

/// The tile a "X is a good site for your next city." note names, if any.
pub fn noted_site(state: &MatchState, seat: u8) -> Option<u16> {
    let mut notes = Vec::new();
    bots::counsel(state, seat, &mut notes);
    let name = notes.iter().find_map(|n| n.strip_suffix(" is a good site for your next city."))?.to_string();
    bots::names::parse_tile(state, &name)
}

/// Whether founding on `tile` is refused (cost and Orders aside): first on what the seat can see (cities it knows, or
/// any city when its own army stands there, as `canFoundCity` shows), then on the full state.
pub fn site_refused(state: &MatchState, seat: u8, tile: u16) -> (bool, bool) {
    let entry = &state.tiles[usize::from(tile)];
    let cols = state.header.cols;
    let army_here = state.armies.iter().any(|a| a.owner == seat && a.tile == tile && a.units.iter().any(|&u| u > 0));
    let near = |c: usize| {
        let city = &state.cities[c];
        city.owner != NONE && hex::distance(cols, city.tile, tile) < CITY_DISTANCE
    };
    let known = |c: usize| state.cities[c].owner == seat || last_seen_city(state, seat, c as u8).is_some();
    let ground = entry.terrain > WASTES || (entry.owner != NONE && entry.owner != seat);
    let seen = ground || (0..MAX_CITIES).any(|c| near(c) && (known(c) || army_here));
    let any = ground || (0..MAX_CITIES).any(near);
    (seen, any)
}

/// Field armies of the seat (not standing on one of its cities) that could step onto an untaken ruin they know of.
pub fn ruins_in_reach(state: &MatchState, seat: u8, now: i64) -> u32 {
    let ruins: Vec<u16> = state
        .header
        .ruin_tiles
        .iter()
        .copied()
        .filter(|&t| t != NO_TILE && state.tiles[usize::from(t)].feature == RUIN && feature_known(state, seat, t))
        .collect();
    (0..MAX_ARMIES as u8)
        .filter(|&army| {
            let a = &state.armies[usize::from(army)];
            let home = state.cities.iter().any(|c| c.owner == seat && c.tile == a.tile);
            a.owner == seat && a.units.iter().any(|&u| u > 0) && !home
        })
        .filter(|&army| ruins.iter().any(|&to| check(state, seat, &Order::Move { army, to, half: false }, now).is_ok()))
        .count() as u32
}

/// Renown-giving orders still legal: an upgrade, a wonder, a founding, the next age (one each at most).
pub fn renown_left(state: &MatchState, seat: u8, now: i64) -> u32 {
    let legal = |order: Order| check(state, seat, &order, now).is_ok();
    let upgrade = (0..MAX_CITIES as u8).any(|city| legal(Order::UpgradeCity { city }));
    let wonder = (0..state.tile_count() as u16).any(|tile| legal(Order::Build { tile, what: WONDER }));
    let found = (0..MAX_ARMIES as u8).any(|army| state.armies[usize::from(army)].owner == seat && legal(Order::FoundCity { army }));
    let age = legal(Order::AdvanceAge);
    [upgrade, wonder, found, age].iter().filter(|&&b| b).count() as u32
}

/// Units standing on the seat's capital.
pub fn capital_garrison(state: &MatchState, seat: u8) -> Option<u16> {
    let capital = state.cities.iter().find(|c| c.owner == seat && c.capital != 0)?;
    Some(
        state
            .armies
            .iter()
            .filter(|a| a.owner == seat && a.tile == capital.tile)
            .map(|a| a.units.iter().map(|&u| u16::from(u)).sum::<u16>())
            .sum(),
    )
}

/// Whether a visible army of a realm at war with the seat stands within `reach` of the tile.
pub fn war_foe_near(state: &MatchState, seat: u8, tile: u16, reach: u8) -> bool {
    let sight = engine::sight(state, seat);
    (0..MAX_ARMIES as u8).any(|a| {
        let army = &state.armies[usize::from(a)];
        army.owner != seat
            && army.owner != NONE
            && army.units.iter().any(|&u| u > 0)
            && state.stances[usize::from(seat)][usize::from(army.owner)].kind == AT_WAR
            && sight.contains(army.tile)
            && !engine::is_concealed(state, a, seat)
            && hex::distance(state.header.cols, army.tile, tile) <= reach
    })
}

/// Units the seat keeps on its city at `tile` after `army` moves (`half` leaves `total / 2`); `None` off its cities.
pub fn left_behind(state: &MatchState, seat: u8, army: u8, half: bool) -> Option<u16> {
    let a = &state.armies[usize::from(army)];
    state.cities.iter().find(|c| c.owner == seat && c.tile == a.tile)?;
    let units = |x: &Army| x.units.iter().map(|&u| u16::from(u)).sum::<u16>();
    let here: u16 = state.armies.iter().filter(|x| x.owner == seat && x.tile == a.tile).map(units).sum();
    let total = units(a);
    Some(here - total + if half { total / 2 } else { 0 })
}

/// Whether a trade (it costs twice what it receives) turns an age the Council could take (its techs in hand, its grain
/// cost plus a round of upkeep and its gold cost in store) into one it cannot.
pub fn eats_age(state: &MatchState, seat: u8, give: u8, amount: u16) -> bool {
    let Some((needed, cost)) = engine::research::next_age(state, seat) else {
        return false;
    };
    let realm = &state.realms[usize::from(seat)];
    let techs: u8 = realm.techs.iter().sum();
    let upkeep = engine::round::upkeep_cost(state, seat)[GRAIN];
    let ready = |stock: [u32; 5]| stock[GRAIN] >= u32::from(cost[GRAIN]) + upkeep && stock[GOLD] >= u32::from(cost[GOLD]);
    let mut after = realm.stock;
    after[usize::from(give)] = after[usize::from(give)].saturating_sub(2 * u32::from(amount));
    techs >= needed && ready(realm.stock) && !ready(after)
}

/// Treaty offers in the plan to a realm that refused the same kind from the seat within the last 3 rounds.
pub fn re_offers(state: &MatchState, seat: u8, plan: &[bots::Advice]) -> u32 {
    let refused = |other: u8, kind: u8| {
        state.chronicle.iter().any(|e| {
            e.seq != 0 && e.kind == engine::event::TREATY_REFUSED && e.seat == other && e.other == seat
                && e.a == u16::from(kind) && e.round + 3 > state.header.round
        })
    };
    plan.iter()
        .filter(|a| matches!(a.order, Order::ProposeTreaty { realm_seat, kind, .. } if refused(realm_seat, kind)))
        .count() as u32
}
