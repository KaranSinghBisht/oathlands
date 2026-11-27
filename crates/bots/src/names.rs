//! Tile IDs and city names, shared by counsel and the views.
use alloc::string::String;

use engine::map::hex;
use engine::*;

/// Column letter plus one-based row number, e.g. `H7`.
pub fn tile_id(cols: u8, tile: u16) -> String {
    let mut id = String::new();
    if cols == 0 || tile == NO_TILE {
        id.push('?');
        return id;
    }
    let col = (tile % u16::from(cols)) as u8;
    let row = tile / u16::from(cols) + 1;
    id.push(char::from(b'A' + col.min(25)));
    push_number(&mut id, row);
    id
}

fn push_number(out: &mut String, mut n: u16) {
    let mut digits = [0u8; 5];
    let mut len = 0;
    loop {
        digits[len] = b'0' + (n % 10) as u8;
        len += 1;
        n /= 10;
        if n == 0 {
            break;
        }
    }
    for &d in digits[..len].iter().rev() {
        out.push(char::from(d));
    }
}

/// Parses a tile ID (`H7`, case-insensitive) on the state's map.
pub fn parse_tile(state: &MatchState, text: &str) -> Option<u16> {
    let text = text.trim();
    let mut chars = text.chars();
    let letter = chars.next()?.to_ascii_uppercase();
    if !letter.is_ascii_uppercase() {
        return None;
    }
    let col = u16::from(letter as u8 - b'A');
    let rest = chars.as_str();
    if rest.is_empty() || rest.len() > 3 || !rest.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let row: u16 = rest.parse().ok()?;
    let (cols, rows) = (u16::from(state.header.cols), u16::from(state.header.rows));
    if col >= cols || row == 0 || row > rows {
        return None;
    }
    Some((row - 1) * cols + col)
}

/// The seat whose starting capital is nearest the tile: the valley the tile belongs to.
fn region(state: &MatchState, tile: u16) -> usize {
    (0..state.seat_count())
        .filter(|&s| state.header.gen_capitals[s] != NO_TILE)
        .min_by_key(|&s| (hex::distance(state.header.cols, state.header.gen_capitals[s], tile), s))
        .unwrap_or(0)
}

/// A stable display name: capitals take their realm's first name, other cities the next free name of the
/// realm whose valley they stand in, in founding order.
pub fn city_name(state: &MatchState, slot: u8) -> &'static str {
    let Some(city) = state.cities.get(usize::from(slot)) else {
        return "a city";
    };
    if city.tile == NO_TILE {
        return "a city";
    }
    if city.capital != 0 {
        let realm = state.seats.get(usize::from(slot)).map_or(NONE, |s| s.realm);
        return strings::city_name(realm, 0);
    }
    let home = region(state, city.tile);
    let ordinal = state.cities[..usize::from(slot)]
        .iter()
        .filter(|c| c.tile != NO_TILE && c.capital == 0 && region(state, c.tile) == home)
        .count();
    strings::city_name(state.seats[home].realm, ordinal + 1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tile_ids_round_trip() {
        let mut state = engine::boxed_zeroed();
        state.header.cols = 19;
        state.header.rows = 15;
        for tile in 0..285u16 {
            let id = tile_id(19, tile);
            assert_eq!(parse_tile(&state, &id), Some(tile), "{id}");
        }
        assert_eq!(tile_id(19, 0), "A1");
        assert_eq!(tile_id(15, 97), "H7");
        assert_eq!(parse_tile(&state, "Z99"), None);
        assert_eq!(parse_tile(&state, "A0"), None);
        assert_eq!(parse_tile(&state, ""), None);
        assert_eq!(parse_tile(&state, "é1"), None);
    }
}
