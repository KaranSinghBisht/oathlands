//! When seat 0 ends its turn with Orders left, the most useful legal order it passed over, by kind.
use engine::data::*;
use engine::orders::MoveKind;
use engine::*;

/// Kinds in the order they are looked for. The last is "nothing useful was legal".
pub const KINDS: [&str; 9] = [
    "found city",
    "farm/lumber/mine",
    "district or wonder",
    "upgrade city",
    "recruit it can feed",
    "recruit it cannot feed",
    "explore",
    "other move",
    "nothing",
];

/// Whether the realm still feeds its armies after the order: grain (and Aurevane's gold) income covers upkeep.
fn fed_after(state: &MatchState, seat: u8, order: Order, now: i64) -> bool {
    let mut copy = engine::boxed_zeroed();
    *copy = *state;
    if apply(&mut copy, seat, order, now).is_err() {
        return false;
    }
    let income = engine::income(&copy, seat);
    let upkeep = engine::round::upkeep_cost(&copy, seat);
    [GRAIN, GOLD].iter().all(|&r| income[r] >= upkeep[r] as i32)
}

/// The kind of the most useful legal order the seat could still give.
pub fn best_left(state: &MatchState, seat: u8, now: i64) -> usize {
    let legal = |order: Order| check(state, seat, &order, now).is_ok();
    let armies: Vec<u8> = (0..MAX_ARMIES as u8)
        .filter(|&a| state.armies[usize::from(a)].owner == seat && state.armies[usize::from(a)].units.iter().any(|&u| u > 0))
        .collect();
    let cities: Vec<u8> = (0..MAX_CITIES as u8).filter(|&c| state.cities[usize::from(c)].owner == seat).collect();
    let tiles = 0..state.tile_count() as u16;
    if armies.iter().any(|&army| legal(Order::FoundCity { army })) {
        return 0;
    }
    if tiles.clone().any(|tile| [FARM, LUMBER, MINE].iter().any(|&what| legal(Order::Build { tile, what }))) {
        return 1;
    }
    if tiles.clone().any(|tile| [MARKET, ACADEMY, BARRACKS, WONDER].iter().any(|&what| legal(Order::Build { tile, what }))) {
        return 2;
    }
    if cities.iter().any(|&city| legal(Order::UpgradeCity { city })) {
        return 3;
    }
    let recruits: Vec<Order> = cities
        .iter()
        .flat_map(|&city| (0..3).map(move |unit| Order::Recruit { city, unit, count: 1 }))
        .filter(|&order| legal(order))
        .collect();
    if recruits.iter().any(|&order| fed_after(state, seat, order, now)) {
        return 4;
    }
    if !recruits.is_empty() {
        return 5;
    }
    let moves = |kind: MoveKind| {
        armies.iter().any(|&army| {
            tiles.clone().any(|to| engine::move_kind(state, army, to) == Ok(kind) && legal(Order::Move { army, to, half: false }))
        })
    };
    if moves(MoveKind::Explore) {
        return 6;
    }
    if moves(MoveKind::Move) {
        return 7;
    }
    8
}
