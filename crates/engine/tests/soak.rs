mod common;

use common::*;
use engine::data::*;
use engine::map::hex;
use engine::*;

#[derive(Clone, Copy)]
struct Rng(u32);

impl Rng {
    fn next(&mut self, limit: u32) -> u32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 17;
        self.0 ^= self.0 << 5;
        self.0 % limit
    }
}

fn random_order(state: &MatchState, seat: u8, rng: &mut Rng) -> Order {
    let owner = |i| i == seat;
    let own_armies = state
        .armies
        .iter()
        .enumerate()
        .filter(|(_, a)| owner(a.owner));
    let own_cities = state
        .cities
        .iter()
        .enumerate()
        .filter(|(_, c)| owner(c.owner));
    let army = own_armies
        .clone()
        .nth(rng.next(own_armies.clone().count().max(1) as u32) as usize)
        .map_or(u8::MAX, |(i, _)| i as u8);
    let city = own_cities
        .clone()
        .nth(rng.next(own_cities.clone().count().max(1) as u32) as usize)
        .map_or(u8::MAX, |(i, _)| i as u8);
    let other = rng.next(u32::from(state.header.seats_total)) as u8;
    let tile = rng.next(state.tile_count() as u32) as u16;
    match rng.next(24) {
        0..=5 => nearby_move(state, rng, army),
        6 | 7 => Order::Recruit {
            city,
            unit: rng.next(3) as u8,
            count: 1 + rng.next(3) as u8,
        },
        8 | 9 => Order::FoundCity { army },
        10 => Order::Build {
            tile,
            what: 1 + rng.next(9) as u8,
        },
        11 => local_build(state, rng, city),
        12 => Order::UpgradeCity { city },
        13 => Order::Research {
            track: rng.next(4) as u8,
        },
        14 => Order::AdvanceAge,
        15 => Order::DeclareWar { realm_seat: other },
        16 => Order::ProposeTreaty {
            realm_seat: other,
            kind: TRUCE,
            rounds: 3,
        },
        17 => Order::AnswerTreaty {
            realm_seat: other,
            accept: rng.next(2) == 0,
        },
        18 => Order::SendTribute {
            realm_seat: other,
            resource: rng.next(5) as u8,
            amount: 1 + rng.next(5) as u16,
        },
        19 => Order::Trade {
            give: rng.next(5) as u8,
            get: rng.next(5) as u8,
            amount: 1 + rng.next(8) as u16,
        },
        20 => Order::Move {
            army: NONE,
            to: NO_TILE,
            half: true,
        },
        21 => Order::Build {
            tile: NO_TILE,
            what: u8::MAX,
        },
        22 => Order::RenounceAlliance { realm_seat: other },
        _ if rng.next(16) == 0 => Order::Abdicate,
        _ => Order::EndTurn,
    }
}

fn nearby_move(state: &MatchState, rng: &mut Rng, army: u8) -> Order {
    let from = state
        .armies
        .get(usize::from(army))
        .map_or(NO_TILE, |a| a.tile);
    let mut to = NO_TILE;
    if from != NO_TILE {
        let options = hex::neighbors(state.header.cols, state.header.rows, from);
        let start = rng.next(6) as usize;
        to = options[start];
        for offset in 0..6 {
            let next = options[(start + offset) % 6];
            if move_kind(state, army, next).is_ok() {
                to = next;
                break;
            }
        }
    }
    Order::Move {
        army,
        to,
        half: rng.next(4) == 0,
    }
}

fn local_build(state: &MatchState, rng: &mut Rng, city: u8) -> Order {
    let from = state
        .cities
        .get(usize::from(city))
        .map_or(NO_TILE, |c| c.tile);
    let options = hex::neighbors(state.header.cols, state.header.rows, from);
    let tile = options[rng.next(6) as usize];
    let what = state
        .tiles
        .get(usize::from(tile))
        .map_or(0, |t| match t.terrain {
            PLAINS => FARM,
            FOREST => LUMBER,
            HILLS => MINE,
            WASTES => FORT,
            _ => 0,
        });
    Order::Build { tile, what }
}

fn verify_map(state: &MatchState) {
    assert_eq!(state.header.round, 1);
    let capitals = &state.header.gen_capitals[..state.seat_count()];
    for (i, &city) in capitals.iter().enumerate() {
        assert_eq!(state.tiles[usize::from(city)].terrain, PLAINS);
        assert_eq!(state.cities[i].tile, city);
        assert!(capitals[..i]
            .iter()
            .all(|&other| hex::distance(state.header.cols, city, other) >= CAPITAL_DISTANCE));
    }
    let mut visited = TileSet::default();
    let mut queue = std::collections::VecDeque::from([capitals[0]]);
    visited.insert(capitals[0]);
    while let Some(tile) = queue.pop_front() {
        for n in adjacent(state, tile) {
            if state.tiles[usize::from(n)].terrain <= WASTES && visited.insert(n) {
                queue.push_back(n);
            }
        }
    }
    assert!(capitals.iter().all(|&tile| visited.contains(tile)));
    let tiles = &state.tiles[..state.tile_count()];
    assert_eq!(
        tiles.iter().filter(|t| t.feature == RUIN).count(),
        state.seat_count() * 2
    );
    assert_eq!(
        tiles.iter().filter(|t| t.feature >= FIRST_NODE).count(),
        state.seat_count() + 2
    );
    assert_eq!(
        tiles.iter().filter(|t| t.terrain <= WASTES).count(),
        usize::from(state.header.land_tiles)
    );
    for (i, t) in tiles.iter().enumerate().filter(|(_, t)| t.feature != 0) {
        assert!(t.terrain <= WASTES);
        assert!(capitals
            .iter()
            .all(|&c| hex::distance(state.header.cols, c, i as u16) >= FEATURE_DISTANCE));
    }
}

fn invariants(state: &MatchState, prev_seq: u32) {
    assert!(state.header.round <= state.header.rounds_total);
    assert!(state.header.event_seq >= prev_seq);
    for seq in state
        .header
        .event_seq
        .saturating_sub(CHRONICLE_LEN as u32)
        .saturating_add(1)..=state.header.event_seq
    {
        let event = state.chronicle[(seq as usize - 1) % CHRONICLE_LEN];
        assert_eq!(event.seq, seq);
        assert!(event.round <= state.header.round);
    }
    let mut occupied = TileSet::default();
    for army in state.armies.iter().filter(|a| a.owner != NONE) {
        assert!(occupied.insert(army.tile));
        assert!(state.is_living(army.owner));
        assert!(usize::from(army.tile) < state.tile_count());
        let units: u16 = army.units.into_iter().map(u16::from).sum();
        assert!((1..=u16::from(orders::army_size_cap(state, army.owner))).contains(&units));
    }
    for city in state.cities.iter().filter(|c| c.owner != NONE) {
        assert!(state.is_living(city.owner));
        assert!((1..=3).contains(&city.level));
        assert_eq!(state.tiles[usize::from(city.tile)].owner, city.owner);
    }
    for tile in &state.tiles[..state.tile_count()] {
        if tile.owner != NONE {
            assert!(state.is_living(tile.owner));
            assert_eq!(state.cities[usize::from(tile.claim)].owner, tile.owner);
        }
    }
    for (i, realm) in state.realms[..state.seat_count()].iter().enumerate() {
        let seat = i as u8;
        assert!(realm.stock.iter().all(|&n| n < 100_000));
        assert!(
            state.armies.iter().filter(|a| a.owner == seat).count()
                <= usize::from(orders::army_cap(state, seat))
        );
        assert!(
            state.cities.iter().filter(|c| c.owner == seat).count()
                <= usize::from(orders::city_cap(state, seat))
        );
        for j in 0..state.seat_count() {
            assert_eq!(state.stances[i][j].kind, state.stances[j][i].kind);
        }
    }
}

fn apply_and_check(world: &mut World, seat: u8, order: Order, now: i64) -> bool {
    let before = world.state();
    let expected = check(before, seat, &order, now);
    let old_seq = before.header.event_seq;
    let old_counter = before.realms.get(usize::from(seat)).map(|r| r.move_counter);
    let mut result = world.clone();
    let actual = apply(result.state_mut(), seat, order, now);
    assert_eq!(expected, actual.map(|_| ()), "seat {seat}, order {order:?}");
    if let Ok(event) = actual {
        assert!(event.seq > old_seq);
        assert_eq!(
            Some(result.state().realms[usize::from(seat)].move_counter - 1),
            old_counter
        );
        *world = result;
    } else {
        assert_eq!(
            bytes(before),
            bytes(result.state()),
            "failed order {order:?} mutated state"
        );
    }
    invariants(world.state(), old_seq);
    actual.is_ok()
}

fn play(cfg: Config, seed: u32) -> (World, [usize; 2]) {
    let mut world = make(cfg, &[], seed).unwrap();
    let mut rng = Rng(seed);
    let mut totals = [0; 2];
    verify_map(world.state());
    while world.state().header.phase == PLAYING {
        let round = world.state().header.round;
        let now = world.state().header.round_started_at;
        let seq = world.state().header.event_seq;
        for _ in 0..7 {
            for offset in 0..cfg.seats_total {
                if world.state().header.round != round || world.state().header.phase != PLAYING {
                    break;
                }
                let seat = (offset + round) % cfg.seats_total;
                let order = random_order(world.state(), seat, &mut rng);
                totals[usize::from(apply_and_check(&mut world, seat, order, now))] += 1;
            }
        }
        if world.state().header.round == round && world.state().header.phase == PLAYING {
            world.next();
            invariants(world.state(), seq);
        }
    }
    let now = world.state().header.round_started_at;
    assert!(!apply_and_check(&mut world, 0, Order::EndTurn, now));
    assert!(totals.into_iter().all(|n| n > 0));
    (world, totals)
}

#[test]
fn full_match_soak_all_map_sizes_and_valid_team_layouts() {
    let mut matches = 0;
    let mut tested_orders = 0;
    for (length, seed) in [17, 2_105, 51_271, 81_414].into_iter().enumerate() {
        for map in 0..3 {
            for seats in 2..=8 {
                for (mode, team) in [(CROWN, 0), (BANNERS, 2), (BANNERS, 3), (BANNERS, 4)] {
                    let cfg = Config {
                        rounds_total: LENGTHS[length % LENGTHS.len()],
                        ..config(seats, map, mode, team)
                    };
                    let valid_mode =
                        mode == CROWN || (seats.is_multiple_of(team) && seats / team >= 2);
                    if !valid_mode || seats > MAP_MAX_SEATS[usize::from(map)] {
                        let mut world = World::new();
                        assert!(init(world.state_mut(), cfg, [1; 32], NOW).is_err());
                        continue;
                    }
                    let (_, totals) = play(cfg, seed);
                    tested_orders += totals.into_iter().sum::<usize>();
                    matches += 1;
                }
            }
        }
    }
    assert_eq!(matches, 128);
    assert!(tested_orders > 50_000);
}

#[test]
fn identical_seed_and_orders_produce_identical_bytes() {
    let cfg = config(8, 2, BANNERS, 2);
    let (a, a_counts) = play(cfg, 5_123);
    let (b, b_counts) = play(cfg, 5_123);
    assert_eq!(bytes(a.state()), bytes(b.state()));
    assert_eq!(a_counts, b_counts);
}

#[test]
fn corrupted_order_indices_are_rejected_atomically() {
    let mut world = sandbox(&[REALM_1, REALM_2]);
    for (seat, order) in [
        (NONE, Order::EndTurn),
        (
            0,
            Order::Move {
                army: NONE,
                to: NO_TILE,
                half: false,
            },
        ),
        (
            0,
            Order::Move {
                army: 0,
                to: NO_TILE,
                half: false,
            },
        ),
        (
            0,
            Order::Recruit {
                city: NONE,
                unit: NONE,
                count: NONE,
            },
        ),
        (
            0,
            Order::Recruit {
                city: 0,
                unit: NONE,
                count: NONE,
            },
        ),
        (
            0,
            Order::Build {
                tile: NO_TILE,
                what: NONE,
            },
        ),
        (0, Order::Research { track: NONE }),
        (0, Order::DeclareWar { realm_seat: NONE }),
        (
            0,
            Order::SendTribute {
                realm_seat: NONE,
                resource: NONE,
                amount: u16::MAX,
            },
        ),
        (
            0,
            Order::Trade {
                give: NONE,
                get: NONE,
                amount: u16::MAX,
            },
        ),
    ] {
        assert!(!apply_and_check(&mut world, seat, order, NOW));
    }
}
