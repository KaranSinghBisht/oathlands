mod common;

use std::collections::BTreeMap;

use common::*;
use engine::data::*;
use engine::map::hex::{distance, neighbors};
use engine::{Army, City, MatchState, Order, NONE, NO_TILE};
use realms::instruction;
use solana_signer::Signer;

type Samples = BTreeMap<&'static str, Vec<u64>>;

#[test]
fn large_map_eight_seat_compute() {
    let mut samples = Samples::new();
    for seed in 0..8 {
        let mut game = Game::new([seed; 16]);
        let mut initial = engine::boxed_zeroed();
        create_and_join(&mut game, &mut initial, 8);
        pick_and_generate(&mut game, &mut initial, 8);
        measure_rounds(&mut game, &initial);
        measure_orders(&mut game, &initial);
        let mut starving = engine::boxed_zeroed();
        *starving = *initial;
        prepare_starving_armies(&mut starving);
        measure_rounds(&mut game, &starving);
        prepare_crowded_board(&mut initial);
        measure_rounds(&mut game, &initial);
        measure_orders(&mut game, &initial);
        measure_close(&mut game);
        merge_samples(&mut samples, game.samples);
    }
    for (label, values) in &mut samples {
        values.sort_unstable();
        eprintln!(
            "{label:24} n={:3} median={:7} max={:7}",
            values.len(),
            (values[(values.len() - 1) / 2] + values[values.len() / 2]) / 2,
            values.last().unwrap(),
        );
    }
}

fn merge_samples(totals: &mut Samples, samples: Samples) {
    for (label, values) in samples {
        totals.entry(label).or_default().extend(values);
    }
}

fn measure_rounds(game: &mut Game, initial: &MatchState) {
    game.inject(initial);
    game.set_time(initial.header.round_started_at);
    for seat in 0..8 {
        let label = if seat == 7 {
            "order_end_turn_tick"
        } else {
            "order_end_turn"
        };
        game.checked_order(seat, Order::EndTurn, label);
    }
    assert_eq!(game.state().header.round, initial.header.round + 1);
    game.inject(initial);
    game.set_time(initial.header.round_started_at + TIMEOUT);
    game.good(
        "advance_round",
        game.crank(instruction::AdvanceRound { match_id: game.id }),
        None,
        GENERAL_LIMIT,
    );
    assert_eq!(game.state().header.round, initial.header.round + 1);
}

fn measure_orders(game: &mut Game, initial: &MatchState) {
    game.set_time(initial.header.round_started_at);

    let mut fixture = engine::boxed_zeroed();
    *fixture = *initial;
    let move_ = prepare_battle(&mut fixture);
    game.inject(&fixture);
    let event = game.checked_order(0, move_, "order_battle_capture");
    let captured_city = game.state().cities[1];
    assert_eq!(event.kind, engine::event::BATTLE_WON);
    assert_eq!(captured_city.owner, 0);

    *fixture = *initial;
    prepare_found(&mut fixture);
    game.inject(&fixture);
    let event = game.checked_order(0, Order::FoundCity { army: 0 }, "order_found_city");
    assert_eq!(event.kind, engine::event::CITY_FOUNDED);

    *fixture = *initial;
    prepare_upgrade(&mut fixture);
    game.inject(&fixture);
    let event = game.checked_order(0, Order::UpgradeCity { city: 0 }, "order_upgrade_radius_2");
    assert_eq!(event.kind, engine::event::CITY_UPGRADED);
    assert_eq!(game.state().cities[0].level, 3);
}

fn prepare_battle(state: &mut MatchState) -> Order {
    let to = state.cities[1].tile;
    let source = neighbors(state.header.cols, state.header.rows, to)
        .into_iter()
        .filter(|&pos| pos != NO_TILE)
        .find(|&pos| {
            state
                .armies
                .iter()
                .all(|army| army.owner == NONE || army.tile != pos)
        })
        .unwrap();
    state.tiles[usize::from(source)].terrain = PLAINS;
    state.armies[0].tile = source;
    state.armies[0].units = [0, 0, ARMY_SIZES[4]];
    state.armies[1].units = [1, 0, 0];
    state.seats[0].realm = REALM_7;
    state.seats[7].realm = REALM_0;
    state.realms[0].age = 4;
    state.realms[0].techs[WAR] = 4;
    state.realms[1].age = 1;
    for (a, b) in [(0, 1), (1, 0)] {
        state.stances[a][b].kind = AT_WAR;
    }
    assert!(engine::battle_preview(state, 0, to).is_some_and(|battle| battle.attacker_wins));
    Order::Move {
        army: 0,
        to,
        half: false,
    }
}

fn prepare_found(state: &mut MatchState) {
    let tile = (0..state.tile_count() as u16)
        .find(|&tile| {
            state.tiles[usize::from(tile)].owner == NONE
                && state
                    .armies
                    .iter()
                    .all(|army| army.owner == NONE || army.tile != tile)
                && state.cities.iter().all(|city| {
                    city.owner == NONE
                        || distance(state.header.cols, city.tile, tile) >= CITY_DISTANCE
                })
        })
        .unwrap();
    state.tiles[usize::from(tile)].terrain = PLAINS;
    state.armies[0].tile = tile;
    state.realms[0].stock = [100; 5];
}

fn prepare_upgrade(state: &mut MatchState) {
    state.cities[0].level = 2;
    state.realms[0].age = 3;
    state.realms[0].stock = [100; 5];
}

fn measure_close(game: &mut Game) {
    let mut state = game.state();
    state.header.phase = engine::FINISHED;
    state.header.round_started_at = NOW;
    game.inject(&state);
    game.set_time(NOW + 86_400);
    game.good(
        "close_match",
        game.close(game.payer.pubkey()),
        None,
        GENERAL_LIMIT,
    );
    assert!(game.vm.get_account(&game.pda).is_none());
}

fn prepare_crowded_board(state: &mut MatchState) {
    state.header.round = 8;
    let reserved = (0..state.tile_count() as u16)
        .find(|&tile| {
            state.tiles[usize::from(tile)].owner == NONE
                && state.cities.iter().all(|city| {
                    city.owner == NONE || {
                        distance(state.header.cols, city.tile, tile) > CITY_DISTANCE
                    }
                })
        })
        .unwrap();
    for realm in &mut state.realms {
        realm.techs = [4, 3, 2, 3];
        realm.age = 4;
        realm.stock = [0; 5];
    }
    // An alliance can bring every visible tile and city into each ally's discovery pass.
    for (seat, stances) in state.stances.iter_mut().enumerate() {
        for (other, stance) in stances.iter_mut().enumerate() {
            if seat != other {
                stance.kind = ALLIANCE;
            }
        }
    }
    for slot in 8..32 {
        add_city(state, slot, reserved);
    }
    for slot in 8..state.armies.len() {
        add_army(state, slot, reserved);
    }
    state.header.land_tiles = state.tiles[..state.tile_count()]
        .iter()
        .filter(|tile| tile.terrain < MOUNTAIN)
        .count() as u16;
}

fn add_city(state: &mut MatchState, slot: usize, reserved: u16) {
    let owner = (slot % 8) as u8;
    let radius = 2;
    let tile = (0..state.tile_count() as u16)
        .find(|&tile| {
            distance(state.header.cols, reserved, tile) > radius
                && state.tiles[usize::from(tile)].owner == NONE
                && state.cities.iter().all(|city| {
                    city.owner == NONE || {
                        distance(state.header.cols, city.tile, tile) >= CITY_DISTANCE
                    }
                })
        })
        .unwrap();
    state.cities[slot] = City {
        owner,
        tile,
        level: 3,
        capital: 0,
        walls: 0,
        last_seen: [0; 8],
        _pad: [0; 2],
    };
    state.tiles[usize::from(tile)].city = slot as u8;
    state.tiles[usize::from(tile)].terrain = PLAINS;
    for pos in 0..state.tile_count() as u16 {
        let entry = &mut state.tiles[usize::from(pos)];
        if entry.owner == NONE && distance(state.header.cols, tile, pos) <= radius {
            entry.owner = owner;
            entry.claim = slot as u8;
        }
    }
}

fn add_army(state: &mut MatchState, slot: usize, reserved: u16) {
    let tile = (0..state.tile_count() as u16)
        .find(|&tile| {
            tile != reserved
                && distance(state.header.cols, state.cities[1].tile, tile) > 1
                && state.tiles[usize::from(tile)].city == NONE
                && state
                    .armies
                    .iter()
                    .all(|army| army.owner == NONE || army.tile != tile)
        })
        .unwrap();
    state.tiles[usize::from(tile)].terrain = PLAINS;
    state.armies[slot] = Army {
        tile,
        owner: (slot % 8) as u8,
        units: [ARMY_SIZES[4], 0, 0],
        water_since: 0,
        _pad: [0],
    };
}

fn prepare_starving_armies(state: &mut MatchState) {
    state.header.round = 8;
    let reserve = state.cities[0].tile;
    for seat in 0..8 {
        state.realms[seat].stock = [0; 5];
        state.realms[seat].techs[WAR] = 4;
        state.armies[seat].units = [ARMY_SIZES[4], 0, 0];
    }
    for slot in 8..state.armies.len() {
        add_army(state, slot, reserve);
    }
}

#[test]
fn generation_progresses_with_the_client_limit_across_map_sizes_and_modes() {
    for map_size in 0..=2 {
        for seed in 0..4 {
            let mut game = Game::new([map_size * 4 + seed + 12; 16]);
            let mut native = engine::boxed_zeroed();
            let mut cfg = config(0);
            cfg.map_size = map_size;
            cfg.seats_total = if map_size == 0 { 4 } else { 8 };
            cfg.mode = engine::BANNERS;
            cfg.team_size = if map_size == 0 || seed % 2 == 0 { 2 } else { 4 };
            create_and_join_with_config(&mut game, &mut native, cfg);
            pick_and_generate(&mut game, &mut native, 0);
            assert_eq!(native.header.phase, engine::PLAYING);
            let calls = &game.samples["generate_map"];
            eprintln!(
                "Banners map {map_size}, teams of {}, seed {seed}: {} calls, max {} CU",
                cfg.team_size,
                calls.len(),
                calls.iter().max().unwrap()
            );
        }
    }
}
