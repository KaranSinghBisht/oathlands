use crate::data::*;
use crate::map::{hex, is_land};
use crate::orders::city::claim;
use crate::round::reset_budget;
use crate::sight::refresh;
use crate::*;

const TERRAIN_SAMPLE: u16 = MAX_SEATS as u16;
const TERRAIN_ASSIGN: u16 = TERRAIN_SAMPLE + MAX_ROWS as u16;
const CAPITAL_SHAPE: u16 = TERRAIN_ASSIGN + MAX_ROWS as u16;
const CONNECT: u16 = CAPITAL_SHAPE + MAX_SEATS as u16;
const FEATURES: u16 = CONNECT + MAX_SEATS as u16;

pub(crate) struct Seed(u32);

fn mix(mut value: u32) -> u32 {
    value ^= value >> 16;
    value = value.wrapping_mul(0x7feb_352d);
    value ^= value >> 15;
    value = value.wrapping_mul(0x846c_a68b);
    value ^ (value >> 16)
}

pub(crate) fn seeded(seed: &[u8; 32]) -> Seed {
    let mut hash = 0x9e37_79b9;
    for &byte in seed {
        hash = mix(hash ^ u32::from(byte));
    }
    Seed(hash)
}

impl Seed {
    pub(crate) fn sample(&self, point: u32, domain: u32) -> u32 {
        mix(self.0 ^ mix(point) ^ domain.wrapping_mul(0x9e37_79b9))
    }
}

pub fn generate_map_step(state: &mut MatchState, now: i64) -> Result<bool, RuleError> {
    if state.header.phase == PLAYING {
        return Ok(true);
    }
    if state.header.phase != GENERATING {
        return Err(RuleError::NotGenerating);
    }
    let map = usize::from(state.header.map_size);
    let dims = (state.header.cols, state.header.rows);
    let seats = state.seat_count();
    if MAP_DIMENSIONS.get(map) != Some(&dims)
        || seats < 2
        || seats > usize::from(MAP_MAX_SEATS[map])
        || state.seats[..seats]
            .iter()
            .any(|s| usize::from(s.realm) >= REALMS.len())
    {
        return Err(RuleError::BadMap);
    }
    let rng = seeded(&state.header.seed);
    let cursor = state.header.gen_cursor;
    let features = feature_count(seats as u16);
    match cursor {
        c if c < TERRAIN_SAMPLE => choose_capital(state, &rng, usize::from(c)),
        c if c < TERRAIN_ASSIGN => sample_row(state, &rng, c - TERRAIN_SAMPLE),
        c if c < CAPITAL_SHAPE => assign_row(state, c - TERRAIN_ASSIGN),
        c if c < CONNECT => shape_capital(state, &rng, usize::from(c - CAPITAL_SHAPE)),
        c if c < FEATURES => connect_capital(state, usize::from(c - CONNECT)),
        c if c < FEATURES + features => scatter(state, &rng, c - FEATURES),
        c if c == FEATURES + features => {
            if !valid_capitals(state) {
                return Err(RuleError::BadMap);
            }
            finish(state, now);
            return Ok(true);
        }
        _ => return Err(RuleError::BadMap),
    }
    state.header.gen_cursor += 1;
    state.header.round_started_at = now.max(state.header.round_started_at);
    Ok(false)
}

fn fallback(state: &mut MatchState, rng: &Seed) {
    const SMALL: [(u8, u8); 6] = [(0, 0), (10, 0), (5, 2), (0, 6), (10, 6), (5, 8)];
    const STANDARD: [(u8, u8); 8] = [
        (0, 0),
        (6, 0),
        (14, 0),
        (10, 4),
        (0, 6),
        (5, 7),
        (14, 7),
        (10, 10),
    ];
    const LARGE: [(u8, u8); 8] = [
        (1, 1),
        (9, 1),
        (17, 1),
        (1, 7),
        (17, 7),
        (1, 13),
        (9, 13),
        (17, 13),
    ];
    let pattern: &[(u8, u8)] = match state.header.map_size {
        0 => &SMALL,
        1 => &STANDARD,
        _ => &LARGE,
    };
    let count = state.seat_count();
    let cols = u16::from(state.header.cols);
    for (i, &(x, y)) in pattern.iter().take(count).enumerate() {
        state.header.gen_capitals[i] = cols * u16::from(y) + u16::from(x);
    }
    for i in (1..count).rev() {
        let j = rng.sample(i as u32, 7) as usize % (i + 1);
        state.header.gen_capitals.swap(i, j);
    }
}

fn choose_capital(state: &mut MatchState, rng: &Seed, index: usize) {
    if index >= state.seat_count() || state.header.gen_capitals[index] != NO_TILE {
        return;
    }
    if state.header.map_size == 0 && state.seat_count() == usize::from(MAP_MAX_SEATS[0]) {
        fallback(state, rng);
        return;
    }
    let cols = u16::from(state.header.cols);
    let rows = u16::from(state.header.rows);
    let mut best = None;
    let mut best_score = 0;
    for y in 1..rows - 1 {
        for x in 1..cols - 1 {
            let tile = y * cols + x;
            let roll = rng.sample(u32::from(tile), 3);
            if !(x + y + (roll % 3) as u16).is_multiple_of(3) {
                continue;
            }
            let spacing = state.header.gen_capitals[..index]
                .iter()
                .map(|&previous| hex::distance(cols as u8, tile, previous))
                .min()
                .unwrap_or(CAPITAL_DISTANCE);
            let score = u32::from(spacing) * 256 + (roll & 255);
            if spacing >= CAPITAL_DISTANCE && score > best_score {
                best = Some(tile);
                best_score = score;
            }
        }
    }
    if let Some(tile) = best {
        state.header.gen_capitals[index] = tile;
        if index + 1 == state.seat_count() && !has_feature_space(state) {
            fallback(state, rng);
        }
    } else {
        fallback(state, rng);
    }
}

fn has_feature_space(state: &MatchState) -> bool {
    let count = state.seat_count();
    let needed = usize::from(feature_count(count as u16).saturating_sub(1));
    let radius = usize::from(FEATURE_DISTANCE.saturating_sub(1));
    let excluded = count * (1 + 3 * radius * (radius + 1));
    state.tile_count().saturating_sub(excluded) >= needed
        || (0..state.tile_count() as u16)
            .filter(|&tile| {
                state.header.gen_capitals[..count].iter().all(|&capital| {
                    hex::distance(state.header.cols, capital, tile) >= FEATURE_DISTANCE
                })
            })
            .take(needed)
            .count()
            == needed
}

fn sample_row(state: &mut MatchState, rng: &Seed, y: u16) {
    if y >= u16::from(state.header.rows) {
        return;
    }
    let cols = u16::from(state.header.cols);
    let spacing = u16::from(NOISE_SPACING);
    for x in 0..cols {
        let fx = x % spacing;
        let fy = y % spacing;
        let base = u32::from((y / spacing) * 16 + x / spacing);
        let top = (rng.sample(base, 4) & 255) * u32::from(spacing - fx)
            + (rng.sample(base + 1, 4) & 255) * u32::from(fx);
        let bottom = (rng.sample(base + 16, 4) & 255) * u32::from(spacing - fx)
            + (rng.sample(base + 17, 4) & 255) * u32::from(fx);
        let value = top * u32::from(spacing - fy) + bottom * u32::from(fy);
        let tile = y * cols + x;
        state.tiles[usize::from(tile)].feature = (value / u32::from(spacing * spacing)) as u8;
    }
}

#[inline(never)]
fn assign_row(state: &mut MatchState, y: u16) {
    if y >= u16::from(state.header.rows) {
        return;
    }
    let cols = usize::from(state.header.cols);
    let start = usize::from(y) * cols;
    let count = state.tile_count();
    let mut ranks = [0u16; 256];
    for tile in &state.tiles[..count] {
        ranks[usize::from(tile.feature)] += 1;
    }
    let mut total = 0;
    for rank in &mut ranks {
        let next = total + *rank;
        *rank = total;
        total = next;
    }
    for tile in &state.tiles[..start] {
        ranks[usize::from(tile.feature)] += 1;
    }
    for tile in &mut state.tiles[start..start + cols] {
        let rank = &mut ranks[usize::from(tile.feature)];
        let percentile = usize::from(*rank) * 100 / count;
        tile.terrain = TERRAIN_THRESHOLDS
            .iter()
            .take_while(|&&t| percentile >= usize::from(t))
            .count() as u8;
        *rank += 1;
    }
}

fn valid_capitals(state: &MatchState) -> bool {
    let count = state.seat_count();
    let capitals = &state.header.gen_capitals[..count];
    capitals.iter().enumerate().all(|(i, &tile)| {
        usize::from(tile) < state.tile_count()
            && capitals[..i]
                .iter()
                .all(|&other| hex::distance(state.header.cols, tile, other) >= CAPITAL_DISTANCE)
    })
}

fn shape_capital(state: &mut MatchState, rng: &Seed, i: usize) {
    let tile = state.header.gen_capitals[i];
    if let Some(capital) = state.tiles.get_mut(usize::from(tile)) {
        capital.terrain = PLAINS;
    }
    let mut pattern = [PLAINS, PLAINS, FOREST, FOREST, HILLS];
    for j in (1..pattern.len()).rev() {
        let k = rng.sample(u32::from(tile) + j as u32, 5) as usize % (j + 1);
        pattern.swap(j, k);
    }
    let neighbors = hex::neighbors(state.header.cols, state.header.rows, tile);
    for (next, terrain) in neighbors.into_iter().filter(|&n| n != NO_TILE).zip(pattern) {
        if let Some(entry) = state.tiles.get_mut(usize::from(next)) {
            entry.terrain = terrain;
        }
    }
}

#[inline(never)]
fn connected(state: &MatchState, start: u16, end: u16) -> bool {
    let mut queue = [0u16; MAX_TILES];
    let mut visited = TileSet::default();
    visited.insert(start);
    queue[0] = start;
    let mut head = 0;
    let mut len = 1;
    while head < len {
        let pos = queue[head];
        if pos == end {
            return true;
        }
        head += 1;
        for next in hex::around(state, pos) {
            if is_land(state.tiles[usize::from(next)].terrain) && visited.insert(next) {
                if let Some(slot) = queue.get_mut(len) {
                    *slot = next;
                    len += 1;
                }
            }
        }
    }
    false
}

fn connect_capital(state: &mut MatchState, i: usize) {
    let mut tile = state.header.gen_capitals[i];
    let end = state.header.gen_capitals[0];
    if i == 0
        || usize::from(tile) >= state.tile_count()
        || usize::from(end) >= state.tile_count()
        || connected(state, tile, end)
    {
        return;
    }
    let cols = state.header.cols;
    while tile != end {
        let d = hex::distance(cols, tile, end);
        let next = hex::around(state, tile)
            .filter(|&n| hex::distance(cols, n, end) < d)
            .min_by_key(|&n| !is_land(state.tiles[usize::from(n)].terrain));
        let Some(next) = next else { break };
        let terrain = &mut state.tiles[usize::from(next)].terrain;
        if !is_land(*terrain) {
            *terrain = WASTES;
        }
        tile = next;
    }
}

fn feature_count(seats: u16) -> u16 {
    1 + if tiers::RARE_NODES {
        seats + u16::from(EXTRA_NODES)
    } else {
        0
    } + if tiers::RUINS {
        seats * u16::from(RUINS_PER_SEAT)
    } else {
        0
    }
}

fn scatter(state: &mut MatchState, rng: &Seed, i: u16) {
    let count = state.tile_count();
    if i == 0 {
        for entry in &mut state.tiles[..count] {
            entry.feature = 0;
        }
        return;
    }
    let seats = state.seat_count();
    let nodes = if tiers::RARE_NODES {
        seats + usize::from(EXTRA_NODES)
    } else {
        0
    };
    let start = rng.sample(u32::from(i), 6) as usize % count;
    let capitals = &state.header.gen_capitals[..seats];
    let cols = state.header.cols;
    let feature = if usize::from(i) <= nodes {
        FIRST_NODE + ((i - 1) % 6) as u8
    } else {
        RUIN
    };
    let mut blocked = None;
    for offset in 0..count {
        let index = (start + offset) % count;
        let entry = &mut state.tiles[index];
        if entry.feature != 0
            || !capitals
                .iter()
                .all(|&capital| hex::distance(cols, capital, index as u16) >= FEATURE_DISTANCE)
        {
            continue;
        }
        if is_land(entry.terrain) {
            place_feature(state, index, i, nodes, feature);
            return;
        }
        blocked = blocked.or(Some(index));
    }
    if let Some(index) = blocked {
        state.tiles[index].terrain = WASTES;
        place_feature(state, index, i, nodes, feature);
    }
}

fn place_feature(state: &mut MatchState, index: usize, i: u16, nodes: usize, feature: u8) {
    state.tiles[index].feature = feature;
    if feature == RUIN {
        if let Some(tile) = state.header.ruin_tiles.get_mut(usize::from(i) - nodes - 1) {
            *tile = index as u16;
        }
    }
}

/// Capital sites are found in a fixed order, which would give some seats
/// closer neighbours than others. Shuffling decides which seat gets which site.
fn shuffle_capitals(state: &mut MatchState) {
    let rng = seeded(&state.header.seed);
    for i in (1..state.seat_count()).rev() {
        let j = rng.sample(i as u32, 11) as usize % (i + 1);
        state.header.gen_capitals.swap(i, j);
    }
}

fn finish(state: &mut MatchState, now: i64) {
    state.header.phase = PLAYING;
    state.header.round = 1;
    state.header.round_started_at = now;
    state.header.land_tiles = state.tiles[..state.tile_count()]
        .iter()
        .filter(|t| is_land(t.terrain))
        .count() as u16;
    shuffle_capitals(state);
    for i in 0..state.seat_count() {
        place_start(state, i);
    }
    crate::diplomacy::init_teams(state);
    refresh(state);
}

fn place_start(state: &mut MatchState, i: usize) {
    let seat = i as u8;
    let tile = state.header.gen_capitals[i];
    let realm = &REALMS[usize::from(state.seats[i].realm)];
    state.cities[i] = City {
        tile,
        owner: seat,
        level: 1,
        capital: 1,
        walls: u8::from(tiers::DISTRICTS && realm.starting_walls),
        last_seen: [0; MAX_SEATS],
        _pad: [0; 2],
    };
    state.tiles[usize::from(tile)].city = seat;
    state.tiles[usize::from(tile)].owner = seat;
    state.tiles[usize::from(tile)].claim = seat;
    claim(state, i);
    let mut units = START_UNITS;
    units[HORSE] += realm.starting_riders;
    state.armies[i] = Army {
        tile,
        owner: seat,
        units,
        water_since: 0,
        _pad: [0],
    };
    let rules = &mut state.realms[i];
    rules.age = 1;
    rules.stock = START_STOCK;
    if let Some((resource, add)) = realm.starting_stock {
        rules.stock[resource] += add;
    }
    if let Some(tech) = realm.starting_tech {
        rules.techs[tech] = 1;
    }
    reset_budget(rules);
    if realm.starting_explore > 0 {
        let tiles = span_set(state, tile, realm.starting_explore);
        for pos in tiles.iter() {
            state.tiles[usize::from(pos)].explored_by |= 1 << seat;
        }
    }
}

fn span_set(state: &MatchState, tile: u16, radius: u8) -> TileSet {
    let mut set = TileSet::default();
    for pos in hex::span(state, tile, radius) {
        set.insert(pos);
    }
    set
}
