mod common;

use common::*;
use engine::data::*;
use engine::map::hex;
use engine::*;

fn build(world: &mut World, seat: u8, tile: u16, what: u8) -> Event {
    world.order(seat, Order::Build { tile, what })
}

fn land_by_city(state: &MatchState, id: usize) -> Vec<u16> {
    let city = state.cities[id];
    adjacent(state, city.tile)
        .filter(|&n| state.tiles[usize::from(n)].owner == city.owner)
        .collect()
}

#[test]
fn district_build_cost_yield_recruitment_walls_and_market_limits() {
    let mut world = sandbox(&[REALM_0, REALM_1]);
    let s = world.state_mut();
    s.realms[0].techs = [1, 2, 1, 1];
    s.realms[0].stock = [500; 5];
    let spots = land_by_city(s, 0);
    build(&mut world, 0, spots[0], MARKET);
    build(&mut world, 0, spots[1], ACADEMY);
    build(&mut world, 0, spots[2], BARRACKS);
    assert_eq!(orders::recruit_limit(world.state(), 0), 5);
    assert_eq!(income(world.state(), 0), [4, 3, 0, 7, 5]);
    world.next();
    let stock = world.state().realms[0].stock;
    world.order(
        0,
        Order::Trade {
            give: TIMBER as u8,
            get: IRON as u8,
            amount: 10,
        },
    );
    let s = world.state();
    assert_eq!(s.realms[0].stock[TIMBER], stock[TIMBER] - 20);
    assert_eq!(s.realms[0].stock[IRON], stock[IRON] + 10);
    assert_eq!(s.realms[0].orders_left, BASE_ORDERS);
    assert_eq!(
        check(
            s,
            0,
            &Order::Trade {
                give: 0,
                get: 1,
                amount: 1
            },
            0
        ),
        Err(RuleError::TradeLimit(0))
    );
    assert_eq!(
        check(
            s,
            0,
            &Order::Build {
                tile: spots[3],
                what: MARKET
            },
            0
        ),
        Err(RuleError::AlreadyBuilt)
    );
    let tile = s.cities[0].tile;
    assert_eq!(world.state().cities[1].walls, 1);
    assert_eq!(
        orders::build_cost(world.state(), 1, WALLS),
        Some([0, 4, 3, 0, 0])
    );
    build(&mut world, 0, tile, WALLS);
    assert_eq!(world.state().cities[0].walls, 1);
    world.order(
        0,
        Order::Recruit {
            city: 0,
            unit: FOOT as u8,
            count: 5,
        },
    );
    assert_eq!(world.state().armies[0].units[FOOT], 8);
}

#[test]
fn trade_routes_update_with_stances_and_pair_of_markets() {
    let mut world = sandbox(&[REALM_0, REALM_1]);
    let s = world.state_mut();
    set_stance(s, 0, 1, PEACE);
    s.realms[0].techs[COIN] = 2;
    s.realms[1].techs[COIN] = 2;
    let a = land_by_city(s, 0)[0];
    let b = land_by_city(s, 1)[0];
    build(&mut world, 0, a, MARKET);
    assert_eq!(income(world.state(), 0)[GOLD], 7);
    build(&mut world, 1, b, MARKET);
    assert_eq!(income(world.state(), 0)[GOLD], 9);
    assert_eq!(income(world.state(), 1)[GOLD], 6);
    set_stance(world.state_mut(), 0, 1, ALLIANCE);
    assert_eq!(income(world.state(), 0)[GOLD], 10);
    assert_eq!(income(world.state(), 1)[GOLD], 7);
    set_stance(world.state_mut(), 0, 1, AT_WAR);
    assert_eq!(income(world.state(), 0)[GOLD], 7);
}

#[test]
fn halloway_upgrade_dominion_claims_and_wonder_effect() {
    let mut world = sandbox(&[REALM_6, REALM_5]);
    let s = world.state_mut();
    s.realms[0].age = 3;
    s.realms[0].stock = [500; 5];
    let spots = land_by_city(s, 0);
    let before_g = income(s, 0)[GRAIN];
    build(&mut world, 0, spots[0], FARM);
    assert_eq!(income(world.state(), 0)[GRAIN], before_g + 3);
    world.order(0, Order::UpgradeCity { city: 0 });
    assert_eq!(world.state().cities[0].level, 2);
    assert_eq!(world.state().realms[0].stock[GRAIN], 491);
    world.order(0, Order::UpgradeCity { city: 0 });
    assert_eq!(world.state().cities[0].level, 3);
    assert_eq!(world.state().realms[0].stock[IRON], 495);
    let s = world.state();
    assert!(
        s.tiles[..s.tile_count()]
            .iter()
            .filter(|t| t.claim == 0)
            .count()
            > spots.len() + 1
    );
    world.next();
    let points = renown(world.state(), 0);
    let grain = income(world.state(), 0)[GRAIN];
    assert_eq!(build(&mut world, 0, spots[1], WONDER).other, GRANARY);
    assert!(sight::has_wonder(world.state(), 0, GRANARY));
    assert_eq!(renown(world.state(), 0), points + 8);
    assert_eq!(income(world.state(), 0)[GRAIN], grain + 4);
}

#[test]
fn mounted_raid_keeps_fraction_until_final_rounding() {
    let mut world = sandbox(&[REALM_3, REALM_0]);
    let (from, to) = pair(world.state());
    let s = world.state_mut();
    set_stance(s, 0, 1, AT_WAR);
    place_army(s, 0, 0, from, [0, 0, 2]);
    s.tiles[usize::from(to)].owner = 1;
    s.tiles[usize::from(to)].claim = 1;
    s.tiles[usize::from(to)].improvement = FARM;
    assert_eq!(move_kind(s, 0, to), Ok(MoveKind::Pillage));
    let ev = world.order(
        0,
        Order::Move {
            army: 0,
            to,
            half: false,
        },
    );
    assert_eq!((ev.kind, ev.a, ev.other), (event::PILLAGED, 10, 1));
    assert_eq!(world.state().realms[0].stock[GOLD], 16);
    assert_eq!(world.state().tiles[usize::from(to)].improvement, 0);
}

#[test]
fn supply_attrition_logistics_and_realm_exception() {
    let mut world = sandbox(&[REALM_3, REALM_1]);
    let far = open_far(world.state(), SUPPLY_RANGE);
    let s = world.state_mut();
    place_army(s, 0, 0, far, [0, 0, 3]);
    let other = adjacent(s, far)
        .find(|&n| {
            s.tiles[..s.tile_count()].iter().enumerate().all(|(i, t)| {
                t.owner != 1 || hex::distance(s.header.cols, n, i as u16) > SUPPLY_RANGE
            })
        })
        .unwrap();
    place_army(s, 1, 1, other, [3, 0, 0]);
    assert!(round::supplied(s, 0));
    assert!(!round::supplied(s, 1));
    world.next();
    assert_eq!(world.state().armies[0].units, [0, 0, 3]);
    assert_eq!(world.state().armies[1].units, [2, 0, 0]);
    world.state_mut().realms[1].techs[WAR] = 2;
    assert!(round::supplied(world.state(), 1));
    world.next();
    assert_eq!(world.state().armies[1].units, [2, 0, 0]);
}

#[test]
fn upkeep_desertion_salt_and_mercenaries() {
    let mut world = sandbox(&[REALM_1, REALM_0]);
    let s = world.state_mut();
    s.armies[0].units = [12, 0, 0];
    s.armies[1].units = [8, 4, 0];
    assert_eq!(round::upkeep_cost(s, 1), [2, 0, 0, 4, 0]);
    s.realms[1].node_mask = 1 << (SALT - FIRST_NODE);
    assert_eq!(round::upkeep_cost(s, 1), [1, 0, 0, 2, 0]);
    s.realms[0].stock[GRAIN] = 0;
    world.next();
    assert_eq!(world.state().realms[0].stock[GRAIN], 0);
    assert_eq!(world.state().armies[0].units, [11, 0, 0]);
}

#[test]
fn ruin_reward_is_one_time_and_doubles_for_realm_four() {
    let mut world = sandbox(&[REALM_4, REALM_0]);
    let mut normal = world.clone();
    normal.state_mut().seats[0].realm = REALM_1;
    let (from, to) = pair(world.state());
    for game in [&mut world, &mut normal] {
        let s = game.state_mut();
        place_army(s, 0, 0, from, [2, 0, 0]);
        s.tiles[usize::from(to)].feature = RUIN;
        let points = renown(s, 0);
        game.order(
            0,
            Order::Move {
                army: 0,
                to,
                half: false,
            },
        );
        assert_eq!(game.state().tiles[usize::from(to)].feature, 0);
        assert_eq!(renown(game.state(), 0), points + 1);
        game.order(
            0,
            Order::Move {
                army: 0,
                to: from,
                half: false,
            },
        );
        game.order(
            0,
            Order::Move {
                army: 0,
                to,
                half: false,
            },
        );
        assert_eq!(game.state().realms[0].ruins_taken, 1);
    }
    let reward = |w: &World| {
        w.state()
            .chronicle
            .iter()
            .find(|e| e.kind == event::RUIN_TAKEN)
            .unwrap()
            .a
    };
    assert_eq!(reward(&world), 2 * reward(&normal));
}

#[test]
fn coast_movement_protection_expiry_and_dismounted_terrain_bonus() {
    let mut world = sandbox(&[REALM_5, REALM_1]);
    let (from, water) = pair(world.state());
    let s = world.state_mut();
    let shore = adjacent(s, water)
        .find(|&n| n != from && s.tiles[usize::from(n)].owner == NONE)
        .unwrap();
    s.tiles[usize::from(water)].terrain = WATER;
    s.tiles[usize::from(shore)].terrain = HILLS;
    set_stance(s, 0, 1, AT_WAR);
    place_army(s, 0, 0, from, [6, 0, 0]);
    place_army(s, 1, 1, shore, [0, 3, 0]);
    assert_eq!(move_kind(s, 1, water), Err(RuleError::Impassable));
    world.order(
        0,
        Order::Move {
            army: 0,
            to: water,
            half: false,
        },
    );
    let s = world.state();
    assert_eq!(s.armies[0].water_since, 1);
    let preview = battle_preview(s, 0, shore).unwrap();
    assert_eq!(preview.defender_power, 13);
    world.next();
    assert_eq!(world.state().armies[0].tile, water);
    world.next();
    assert_eq!(world.state().armies[0].owner, NONE);
}

#[test]
fn forest_concealment_and_cartography_are_view_side() {
    let mut world = sandbox(&[REALM_2, REALM_4]);
    let far = open_far(world.state(), 2);
    let s = world.state_mut();
    let near = adjacent(s, far).next().unwrap();
    place_army(s, 0, 0, far, [0, 1, 0]);
    s.tiles[usize::from(far)].terrain = FOREST;
    assert!(is_concealed(s, 0, 1));
    place_army(s, 1, 1, near, [0, 1, 0]);
    assert!(!is_concealed(s, 0, 1));
    assert!(sight(s, 1).contains(far));
    assert!(sight(s, 1).iter().all(|i| usize::from(i) < s.tile_count()));
}

#[test]
fn battle_capture_eliminates_and_last_end_turn_awards_conquest() {
    let mut world = sandbox(&[REALM_3, REALM_0]);
    let s = world.state_mut();
    let target = s.cities[1].tile;
    let from = adjacent(s, target).next().unwrap();
    set_stance(s, 0, 1, AT_WAR);
    place_army(s, 0, 0, from, [0, 0, 12]);
    s.realms[1].stock = [20; 5];
    s.cities[1].walls = 1;
    s.cities[1].level = 2;
    let gold = s.realms[0].stock[GOLD];
    world.order(
        0,
        Order::Move {
            army: 0,
            to: target,
            half: false,
        },
    );
    let s = world.state();
    assert_eq!(s.cities[1].owner, 0);
    assert_eq!((s.cities[1].level, s.cities[1].walls), (1, 0));
    assert_eq!(s.realms[0].stock[GOLD], gold + 10);
    assert_eq!(s.seats[1].status, ELIMINATED);
    assert!(!s.tiles.iter().any(|t| t.owner == 1));
    assert!(!s.armies.iter().any(|a| a.owner == 1));
    assert_eq!(s.stances[0][1].kind, UNMET);
    assert_eq!(s.header.phase, PLAYING);
    let ev = world.order(0, Order::EndTurn);
    assert_eq!(ev.kind, event::TURN_ENDED);
    assert_eq!(world.state().header.phase, FINISHED);
    assert_eq!(world.state().header.victory_kind, victory::CONQUEST);
    assert_eq!(world.state().header.winner_seat, 0);
}

#[test]
fn round_end_and_victory_priority() {
    let mut world = sandbox(&[REALM_2, REALM_3]);
    world.order(0, Order::EndTurn);
    assert!(!round_ready(world.state(), NOW));
    world.order(1, Order::EndTurn);
    assert_eq!(world.state().header.round, 2);
    assert_eq!(world.state().realms[0].ended, 0);
    let s = world.state_mut();
    s.header.land_tiles = 12;
    world.next();
    assert_eq!(world.state().header.victory_kind, victory::DOMINION);

    let mut world = sandbox(&[REALM_2, REALM_3]);
    let s = world.state_mut();
    s.header.round = s.header.rounds_total;
    s.realms[1].capture_renown = 20;
    world.next();
    assert_eq!(world.state().header.victory_kind, victory::RENOWN);
    assert_eq!(world.state().header.winner_seat, 1);
}

#[test]
fn banners_allies_share_sight_and_score_as_team() {
    let mut world = make(
        config(4, 1, BANNERS, 2),
        &[REALM_0, REALM_1, REALM_2, REALM_3],
        11,
    )
    .unwrap();
    let s = world.state();
    assert_eq!(s.stances[0][2].kind, ALLIANCE);
    assert!(sight(s, 0).contains(s.cities[2].tile));
    assert_eq!(
        check(s, 0, &Order::DeclareWar { realm_seat: 2 }, NOW),
        Err(RuleError::TeamDiplomacy)
    );
    let s = world.state_mut();
    s.header.round = s.header.rounds_total;
    s.realms[2].capture_renown = 20;
    world.next();
    assert_eq!(world.state().header.winner_team, 0);
    assert_eq!(world.state().header.winner_seat, NONE);
}
