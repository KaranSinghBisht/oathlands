#![allow(dead_code)]

use engine::data::*;
use engine::map::hex;
use engine::*;

pub const NOW: i64 = 100;

#[derive(Clone)]
pub struct World(Box<[u64]>);

impl World {
    pub fn new() -> Self {
        Self(vec![0; core::mem::size_of::<MatchState>() / 8].into_boxed_slice())
    }

    pub fn state(&self) -> &MatchState {
        bytemuck::from_bytes(bytemuck::cast_slice(&self.0))
    }

    pub fn state_mut(&mut self) -> &mut MatchState {
        from_bytes_mut(bytemuck::cast_slice_mut(&mut self.0)).unwrap()
    }

    pub fn order(&mut self, seat: u8, order: Order) -> Event {
        let now = self.state().header.round_started_at;
        apply(self.state_mut(), seat, order, now).unwrap()
    }

    pub fn next(&mut self) {
        let now = self.state().header.round_started_at + TIMEOUT;
        advance_round(self.state_mut(), now).unwrap();
    }
}

pub fn config(count: u8, map: u8, mode: u8, team: u8) -> Config {
    Config {
        mode,
        team_size: team,
        seats_total: count,
        agents_required: count,
        bots_fill: false,
        map_size: map,
        rounds_total: LENGTHS[0],
    }
}

pub fn make(cfg: Config, ids: &[u8], seed: u32) -> Result<World, RuleError> {
    let mut world = World::new();
    let state = world.state_mut();
    init(state, cfg, [1; 32], NOW)?;
    for i in 0..cfg.agents_required {
        assert_eq!(join(state, [i + 1; 32], format!("test-{i}").as_bytes(), NOW)?, i);
        if let Some(&realm) = ids.get(usize::from(i)) {
            pick_realm(state, i, realm)?;
        }
    }
    let mut hash = [0; 32];
    hash[..4].copy_from_slice(&seed.to_le_bytes());
    start(state, hash, NOW + LOBBY_TIMEOUT)?;
    let mut steps = 0;
    while !generate_map_step(state, NOW)? {
        steps += 1;
        assert!(steps < 100);
    }
    Ok(world)
}

pub fn sandbox(ids: &[u8]) -> World {
    let mut world = make(config(ids.len() as u8, NONE, CROWN, 0), ids, 514).unwrap();
    let state = world.state_mut();
    let count = state.tile_count();
    for tile in &mut state.tiles[..count] {
        tile.terrain = PLAINS;
        tile.feature = 0;
    }
    state.header.land_tiles = count as u16;
    for realm in &mut state.realms {
        realm.node_mask = 0;
        realm.wonder_mask = 0;
    }
    world
}

pub fn set_stance(state: &mut MatchState, a: usize, b: usize, kind: u8) {
    for (i, j) in [(a, b), (b, a)] {
        state.stances[i][j].kind = kind;
        state.stances[i][j].since_round = state.header.round;
    }
}

pub fn place_army(state: &mut MatchState, slot: usize, seat: u8, pos: u16, units: [u8; 3]) {
    state.armies[slot] = Army {
        tile: pos,
        owner: seat,
        units,
        water_since: 0,
        _pad: [0],
    };
}

pub fn pair(state: &MatchState) -> (u16, u16) {
    (0..state.tile_count() as u16)
        .find_map(|from| {
            (state.tiles[usize::from(from)].owner == NONE)
                .then(|| {
                    adjacent(state, from)
                        .find(|&to| state.tiles[usize::from(to)].owner == NONE)
                        .map(|to| (from, to))
                })
                .flatten()
        })
        .unwrap()
}

pub fn adjacent(state: &MatchState, tile: u16) -> impl Iterator<Item = u16> {
    hex::neighbors(state.header.cols, state.header.rows, tile)
        .into_iter()
        .filter(|&n| n != NO_TILE)
}

pub fn open_far(state: &MatchState, range: u8) -> u16 {
    (0..state.tile_count() as u16)
        .find(|&tile| {
            state.tiles[usize::from(tile)].owner == NONE
                && state.tiles[..state.tile_count()]
                    .iter()
                    .enumerate()
                    .filter(|(_, t)| t.owner != NONE)
                    .all(|(i, _)| hex::distance(state.header.cols, tile, i as u16) > range)
        })
        .unwrap()
}
