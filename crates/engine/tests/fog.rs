mod common;

use common::*;
use engine::data::*;
use engine::map::hex;
use engine::*;

#[test]
fn previous_sightings_stay_stale_outside_current_sight() {
    let mut world = sandbox(&[REALM_1, REALM_6]);
    let s = world.state_mut();
    let enemy_city = s.cities[1].tile;
    let from = adjacent(s, enemy_city).next().unwrap();
    let farm = adjacent(s, enemy_city).find(|&pos| pos != from).unwrap();
    place_army(s, 0, 0, from, [2, 0, 0]);
    s.tiles[usize::from(from)].terrain = HILLS;
    assert!(sight(s, 0).contains(farm));
    world.order(
        1,
        Order::Build {
            tile: farm,
            what: FARM,
        },
    );
    assert_eq!(
        sight::last_seen_improvement(world.state(), 0, farm),
        Some(FARM)
    );
    assert_eq!(sight::last_seen_city(world.state(), 0, 1).unwrap().level, 1);
    let s = world.state_mut();
    s.armies[0].tile = s.cities[0].tile;
    s.realms[1].age = 2;
    s.realms[1].stock = [100; 5];
    assert!(!sight(s, 0).contains(enemy_city));
    assert!(!sight(s, 0).contains(farm));
    s.tiles[usize::from(farm)].improvement = 0;
    world.order(1, Order::UpgradeCity { city: 1 });
    assert_eq!(
        sight::last_seen_improvement(world.state(), 0, farm),
        Some(FARM)
    );
    assert_eq!(sight::last_seen_city(world.state(), 0, 1).unwrap().level, 1);

    place_army(world.state_mut(), 0, 0, from, [2, 0, 0]);
    world.order(
        1,
        Order::Recruit {
            city: 1,
            unit: FOOT as u8,
            count: 1,
        },
    );
    assert_eq!(
        sight::last_seen_improvement(world.state(), 0, farm),
        Some(0)
    );
    assert_eq!(sight::last_seen_city(world.state(), 0, 1).unwrap().level, 2);
}

#[test]
fn illumination_reveals_terrain_without_revealing_distant_ruins() {
    let mut world = sandbox(&[REALM_1, REALM_2]);
    let pos = open_far(world.state(), 4);
    let s = world.state_mut();
    s.tiles[usize::from(pos)].feature = RUIN;
    s.header.ruin_tiles[0] = pos;
    s.realms[0].techs[LORE_TRACK] = 3;
    s.realms[0].stock[LORE] = 50;
    assert!(!sight::terrain_known(s, 0, pos));
    world.order(
        0,
        Order::Research {
            track: LORE_TRACK as u8,
        },
    );
    let s = world.state();
    assert!(sight::terrain_known(s, 0, pos));
    assert_eq!(sight::last_seen_improvement(s, 0, pos), None);
    assert_eq!(sight::last_seen_feature(s, 0, pos), None);
}

#[test]
fn bitset_expansion_matches_hex_distance_on_every_map_size() {
    for map in 0..3 {
        let mut world = make(config(2, map, CROWN, 0), &[REALM_7, REALM_4], 718).unwrap();
        let s = world.state_mut();
        s.realms[0].techs[LORE_TRACK] = 2;
        s.realms[1].techs[LORE_TRACK] = 2;
        for seat in 0..2 {
            let view = sight(s, seat);
            let cols = s.header.cols;
            let base = if seat == 0 { 3 } else { 2 };
            for pos in 0..s.tile_count() as u16 {
                let terrain = &s.tiles[..s.tile_count()];
                let seen_from_land = terrain.iter().enumerate().any(|(i, t)| {
                    t.owner == seat
                        && hex::distance(cols, i as u16, pos)
                            <= base + u8::from(t.improvement == FORT)
                });
                let seen_from_army = s.armies.iter().any(|a| {
                    a.owner == seat
                        && hex::distance(cols, a.tile, pos)
                            <= base
                                + u8::from(seat == 1)
                                + u8::from(terrain[usize::from(a.tile)].terrain == HILLS)
                });
                assert_eq!(view.contains(pos), seen_from_land || seen_from_army);
            }
        }
    }
}

#[test]
#[cfg(feature = "alloc")]
fn offchain_box_holds_the_same_account_bytes() {
    let world = sandbox(&[REALM_1, REALM_2]);
    let mut loaded = boxed_zeroed();
    let raw = bytemuck::bytes_of_mut(&mut *loaded);
    raw.copy_from_slice(bytes(world.state()));
    assert_eq!(loaded.header.seed, world.state().header.seed);
    assert_eq!(bytes(&loaded), bytes(world.state()));
}
