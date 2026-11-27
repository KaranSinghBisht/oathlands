use crate::data::*;
use crate::*;

pub(crate) fn tile_count(state: &MatchState, seat: u8) -> i32 {
    state.tiles[..state.tile_count()]
        .iter()
        .filter(|tile| tile.owner == seat)
        .count() as i32
}

pub fn renown(state: &MatchState, seat: u8) -> i32 {
    let i = usize::from(seat);
    if i >= state.seat_count() || state.seats[i].kind == EMPTY {
        return 0;
    }
    let realm = &state.realms[i];
    let cities: i32 = state
        .cities
        .iter()
        .filter(|city| city.owner == seat)
        .map(|city| i32::from(city.level))
        .sum();
    let techs: i32 = realm.techs.into_iter().map(i32::from).sum();
    let wonders = if tiers::WONDERS {
        realm.wonder_mask.count_ones() as i32
    } else {
        0
    };
    let illumination = if realm.techs[LORE_TRACK] >= 4 {
        ILLUMINATION_RENOWN
    } else {
        0
    };
    cities * CITY_RENOWN
        + tile_count(state, seat) / TILES_PER_RENOWN
        + techs * TECH_RENOWN
        + i32::from(realm.age.saturating_sub(1)) * AGE_RENOWN
        + wonders * WONDER_RENOWN
        + i32::from(realm.capture_renown)
        + i32::from(realm.battles_won.min(BATTLE_RENOWN_LIMIT))
        + i32::from(realm.ruins_taken)
        + illumination
        - i32::from(realm.oath_penalty)
}
