//! Pointy-top odd-row offset hexes, addressed using row-major tile indices.

use crate::{MatchState, NO_TILE};

fn axial(cols: u8, tile: u16) -> (i16, i16) {
    let width = u16::from(cols.max(1));
    let row = (tile / width) as i16;
    let col = (tile % width) as i16;
    (col - row / 2, row)
}

pub fn distance(cols: u8, a: u16, b: u16) -> u8 {
    if cols == 0 || a == NO_TILE || b == NO_TILE {
        return u8::MAX;
    }
    let (aq, ar) = axial(cols, a);
    let (bq, br) = axial(cols, b);
    let q = i32::from(aq) - i32::from(bq);
    let r = i32::from(ar) - i32::from(br);
    q.abs()
        .max(r.abs())
        .max((q + r).abs())
        .min(i32::from(u8::MAX)) as u8
}

pub fn neighbors(cols: u8, rows: u8, tile: u16) -> [u16; 6] {
    let mut result = [NO_TILE; 6];
    if cols == 0 || tile >= u16::from(cols) * u16::from(rows) {
        return result;
    }
    let (q, r) = axial(cols, tile);
    for (slot, (dq, dr)) in
        result
            .iter_mut()
            .zip([(1, 0), (1, -1), (0, -1), (-1, 0), (-1, 1), (0, 1)])
    {
        let y = r + dr;
        let x = q + dq + y.div_euclid(2);
        if (0..i16::from(cols)).contains(&x) && (0..i16::from(rows)).contains(&y) {
            *slot = y as u16 * u16::from(cols) + x as u16;
        }
    }
    result
}

pub(crate) fn around(state: &MatchState, tile: u16) -> impl Iterator<Item = u16> {
    let count = state.tile_count();
    neighbors(state.header.cols, state.header.rows, tile)
        .into_iter()
        .filter(move |&tile| usize::from(tile) < count)
}

pub(crate) fn span(state: &MatchState, tile: u16, radius: u8) -> impl Iterator<Item = u16> {
    let cols = u16::from(state.header.cols.max(1));
    let rows = u16::from(state.header.rows);
    let radius = u16::from(radius);
    let row = tile / cols;
    let col = tile % cols;
    let start_col = col.saturating_sub(radius);
    let end_col = (col + radius + 1).min(cols);
    let start_row = row.saturating_sub(radius);
    let end_row = row.saturating_add(radius + 1).min(rows);
    let width = state.header.cols;
    (start_row..end_row)
        .flat_map(move |y| (start_col..end_col).map(move |x| y * cols + x))
        .filter(move |&pos| distance(width, tile, pos) <= radius as u8)
}
