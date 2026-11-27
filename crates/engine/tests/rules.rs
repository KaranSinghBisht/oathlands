mod common;

use common::*;
use engine::data::*;
use engine::map::hex;
use engine::*;

#[test]
fn lobby_waits_fills_bots_and_is_idempotent() {
    let mut world = World::new();
    let s = world.state_mut();
    init(
        s,
        Config {
            agents_required: 2,
            bots_fill: true,
            ..config(4, NONE, CROWN, 0)
        },
        [7; 32],
        NOW,
    )
    .unwrap();
    assert_eq!((s.header.cols, s.header.rows), (15, 11));
    assert!(!can_start(s, NOW + 100));
    let a = join(s, [7; 32], b"one", NOW + 1).unwrap();
    assert_eq!(join(s, [7; 32], b"changed", NOW + 2), Ok(a));
    assert_eq!(s.header.last_join_at, NOW + 1);
    assert_eq!(
        join(s, [8; 32], &[0xff], NOW + 2),
        Err(RuleError::InvalidCallsign)
    );
    let b = join(s, [8; 32], b"two", NOW + 2).unwrap();
    pick_realm(s, a, REALM_0).unwrap();
    assert_eq!(
        pick_realm(s, b, REALM_0),
        Err(RuleError::RealmTaken(REALM_0))
    );
    assert!(!can_start(s, NOW + 21));
    assert!(can_start(s, NOW + 22));
    start(s, [9; 32], NOW + 22).unwrap();
    assert_eq!(s.seats[2].kind, BOT);
    assert_eq!(s.seats[3].kind, BOT);
    assert_eq!(s.header.phase, GENERATING);
    assert_eq!(s.header.round, 0);
}

#[test]
fn worked_battle_matches_applied_casualties_and_retreat() {
    let mut world = sandbox(&[REALM_0, REALM_6]);
    let (from, to) = pair(world.state());
    let s = world.state_mut();
    s.tiles[usize::from(to)].terrain = HILLS;
    set_stance(s, 0, 1, AT_WAR);
    place_army(s, 0, 0, from, [6, 0, 3]);
    place_army(s, 1, 1, to, [0, 5, 0]);

    let preview = battle_preview(s, 0, to).unwrap();
    assert_eq!(
        (preview.attacker_power_milli, preview.defender_power_milli),
        (36_000, 30_000)
    );
    assert!(preview.attacker_wins);
    assert_eq!((preview.attacker_losses, preview.defender_losses), (3, 3));
    assert_eq!(preview.defender_remaining, [0, 2, 0]);
    let ev = world.order(
        0,
        Order::Move {
            army: 0,
            to,
            half: false,
        },
    );
    let s = world.state();
    assert_eq!((ev.kind, ev.a), (event::BATTLE_WON, 0x0303));
    assert_eq!(s.armies[0].tile, to);
    assert_eq!(s.armies[1].tile, preview.retreat.unwrap());
    assert_eq!(s.armies[0].units, preview.attacker_remaining);
    assert_eq!(s.armies[1].units, preview.defender_remaining);
}

#[test]
fn half_move_splits_merges_and_shares_battle_calculator() {
    let mut world = sandbox(&[REALM_0, REALM_6]);
    let (from, to) = pair(world.state());
    place_army(world.state_mut(), 0, 0, from, [6, 0, 2]);
    world.order(
        0,
        Order::Move {
            army: 0,
            to,
            half: true,
        },
    );
    assert_eq!(world.state().armies[0].units, [3, 0, 1]);
    let split = world
        .state()
        .armies
        .iter()
        .position(|a| a.owner == 0 && a.tile == to)
        .unwrap();
    assert_eq!(
        move_kind(world.state(), split as u8, from),
        Ok(MoveKind::Merge)
    );
    world.order(
        0,
        Order::Move {
            army: split as u8,
            to: from,
            half: false,
        },
    );
    assert_eq!(world.state().armies[0].units, [6, 0, 2]);
    assert_eq!(world.state().armies[split].owner, NONE);

    let s = world.state_mut();
    set_stance(s, 0, 1, AT_WAR);
    place_army(s, 1, 1, to, [0, 1, 0]);
    let full = battle_preview(s, 0, to).unwrap();
    let half = battle::battle_preview_half(s, 0, to, true).unwrap();
    assert_ne!(full.attacker_power, half.attacker_power);
    world.order(
        0,
        Order::Move {
            army: 0,
            to,
            half: true,
        },
    );
    let army = world
        .state()
        .armies
        .iter()
        .find(|a| a.owner == 0 && a.tile == to)
        .unwrap();
    assert_eq!(army.units, half.attacker_remaining);
}

#[test]
fn research_pacing_and_age_requirements() {
    let mut world = sandbox(&[REALM_1, REALM_2]);
    assert_eq!(income(world.state(), 0)[LORE], 3);
    assert_eq!(world.state().realms[0].stock[LORE], 0);
    world.next();
    assert_eq!(world.state().realms[0].stock[LORE], 3);
    world.next();
    world.next();
    let s = world.state_mut();
    assert_eq!(s.realms[0].stock[LORE], 9);
    assert_eq!(TECH_COST.into_iter().sum::<u16>() * 4, 192);
    for (level, cost) in TECH_COST.into_iter().enumerate() {
        s.realms[0].techs[WAR] = level as u8;
        assert_eq!(research::research_cost(s, 0, WAR as u8), Some(cost));
    }
    s.realms[0].techs[WAR] = 0;
    world.order(0, Order::Research { track: WAR as u8 });
    assert_eq!(world.state().realms[0].stock[LORE], 5);
    assert_eq!(
        check(world.state(), 0, &Order::AdvanceAge, 0),
        Err(RuleError::NoCouncil)
    );
    world.next();
    assert_eq!(
        check(world.state(), 0, &Order::AdvanceAge, 0),
        Err(RuleError::NeedsTechCount(2))
    );
    world.order(
        0,
        Order::Research {
            track: CROWN_TRACK as u8,
        },
    );
    world.next();
    world.order(0, Order::AdvanceAge);
    assert_eq!(world.state().realms[0].age, 2);
    assert_eq!(research::next_age(world.state(), 0), Some((5, AGE_COST[1])));
    assert_eq!(3 * 2 + 4 * 2 + 6 * 8, 62);
}

#[test]
fn city_and_army_caps_are_enforced_and_tech_expands_them() {
    let mut world = sandbox(&[REALM_1, REALM_6]);
    assert_eq!(orders::city_cap(world.state(), 0), 2);
    assert_eq!(orders::city_cap(world.state(), 1), 3);
    let tile = open_far(world.state(), 0);
    let s = world.state_mut();
    s.realms[0].stock = [500; 5];
    let colonies: Vec<_> = (0..s.tile_count() as u16)
        .filter(|&pos| {
            s.tiles[usize::from(pos)].owner == NONE
                && s.cities[..2]
                    .iter()
                    .all(|c| hex::distance(s.header.cols, c.tile, pos) >= CITY_DISTANCE)
        })
        .collect();
    let city = *colonies.first().unwrap();
    let next = *colonies
        .iter()
        .find(|&&pos| hex::distance(s.header.cols, city, pos) >= CITY_DISTANCE)
        .unwrap();
    place_army(s, 0, 0, city, [10, 0, 0]);
    world.order(0, Order::FoundCity { army: 0 });
    place_army(world.state_mut(), 0, 0, next, [10, 0, 0]);
    assert_eq!(
        check(world.state(), 0, &Order::FoundCity { army: 0 }, NOW),
        Err(RuleError::CityCap(2))
    );
    world.order(
        0,
        Order::Research {
            track: CROWN_TRACK as u8,
        },
    );
    world.order(0, Order::FoundCity { army: 0 });
    assert_eq!(orders::city_cap(world.state(), 0), 3);
    let s = world.state_mut();
    place_army(s, 0, 0, s.cities[0].tile, [12, 0, 0]);
    place_army(s, 2, 0, tile, [2, 0, 0]);
    place_army(s, 3, 0, next, [2, 0, 0]);
    let recruit = Order::Recruit {
        city: 0,
        unit: FOOT as u8,
        count: 1,
    };
    assert_eq!(check(s, 0, &recruit, NOW), Err(RuleError::ArmySize(12)));
    let to = adjacent(s, s.cities[0].tile)
        .find(|&n| n != tile && n != next)
        .unwrap();
    let split = Order::Move {
        army: 0,
        to,
        half: true,
    };
    assert_eq!(check(s, 0, &split, NOW), Err(RuleError::ArmyCap(3)));
    s.realms[0].techs[WAR] = 1;
    assert_eq!(orders::army_cap(s, 0), 4);
    assert_eq!(orders::army_size_cap(s, 0), 16);
    assert_eq!(check(s, 0, &recruit, NOW), Ok(()));
    assert_eq!(check(s, 0, &split, NOW), Ok(()));
    s.realms[0].techs[WAR] = 4;
    assert_eq!(
        (orders::army_cap(s, 0), orders::army_size_cap(s, 0)),
        (6, 20)
    );
}

#[test]
fn closed_borders_allow_exit_and_internal_walking() {
    let mut world = sandbox(&[REALM_1, REALM_2]);
    let (a, b) = pair(world.state());
    let s = world.state_mut();
    place_army(s, 0, 0, a, [2, 0, 0]);
    s.tiles[usize::from(b)].owner = 1;
    for kind in [PEACE, TRUCE] {
        set_stance(s, 0, 1, kind);
        assert_eq!(move_kind(s, 0, b), Err(RuleError::ClosedBorder(1)));
        s.tiles[usize::from(a)].owner = 1;
        assert!(move_kind(s, 0, b).is_ok());
        s.tiles[usize::from(a)].owner = NONE;
        s.armies[0].tile = b;
        assert!(move_kind(s, 0, a).is_ok());
        s.armies[0].tile = a;
    }
}

#[test]
fn oathbreak_tribute_offer_and_truce_expiry() {
    let mut world = sandbox(&[REALM_7, REALM_0]);
    set_stance(world.state_mut(), 0, 1, PEACE);
    world.order(
        0,
        Order::ProposeTreaty {
            realm_seat: 1,
            kind: TRUCE,
            rounds: 3,
        },
    );
    world.order(
        1,
        Order::AnswerTreaty {
            realm_seat: 0,
            accept: true,
        },
    );
    assert_eq!(world.state().stances[0][1].ends_round, 4);
    let score = renown(world.state(), 0);
    world.order(0, Order::DeclareWar { realm_seat: 1 });
    let s = world.state();
    assert_eq!(renown(s, 0), score - 4);
    assert_eq!(s.realms[0].shaken_until, 2);
    assert_eq!(s.realms[1].wronged_until[0], 4);
    assert_eq!(s.realms[0].oaths_broken, 1);
    let recipient = s.realms[1].stock[GRAIN];
    world.order(
        0,
        Order::SendTribute {
            realm_seat: 1,
            resource: GRAIN as u8,
            amount: 10,
        },
    );
    assert_eq!(world.state().realms[1].stock[GRAIN], recipient + 11);
    assert_eq!(world.state().realms[0].stock[GRAIN], 2);
    world.next();
    assert_eq!(world.state().realms[0].shaken_until, 0);
    world.order(
        0,
        Order::ProposeTreaty {
            realm_seat: 1,
            kind: TRUCE,
            rounds: 3,
        },
    );
    world.order(
        1,
        Order::AnswerTreaty {
            realm_seat: 0,
            accept: true,
        },
    );
    world.next();
    world.next();
    assert_eq!(world.state().stances[0][1].kind, TRUCE);
    assert_eq!(world.state().realms[1].wronged_until[0], 0);
    world.next();
    assert_eq!(world.state().stances[0][1].kind, PEACE);
    world.order(
        0,
        Order::ProposeTreaty {
            realm_seat: 1,
            kind: ALLIANCE,
            rounds: 0,
        },
    );
    world.next();
    world.next();
    assert_eq!(
        check(
            world.state(),
            1,
            &Order::AnswerTreaty {
                realm_seat: 0,
                accept: true
            },
            0
        ),
        Err(RuleError::NoOffer)
    );
}

#[test]
fn normal_oathbreaker_and_honourable_renunciation() {
    let mut world = sandbox(&[REALM_1, REALM_2]);
    set_stance(world.state_mut(), 0, 1, PEACE);
    world.order(
        0,
        Order::ProposeTreaty {
            realm_seat: 1,
            kind: ALLIANCE,
            rounds: 0,
        },
    );
    world.order(
        1,
        Order::AnswerTreaty {
            realm_seat: 0,
            accept: true,
        },
    );
    let renounce = Order::RenounceAlliance { realm_seat: 1 };
    assert_eq!(
        check(world.state(), 0, &renounce, NOW),
        Err(RuleError::AllianceTooNew(3))
    );
    for _ in 0..3 {
        world.next();
    }
    world.order(0, renounce);
    assert_eq!(world.state().stances[0][1].kind, TRUCE);
    assert_eq!(world.state().realms[0].oaths_broken, 0);
    let round = world.state().header.round;
    let score = renown(world.state(), 0);
    world.order(0, Order::DeclareWar { realm_seat: 1 });
    assert_eq!(world.state().realms[0].shaken_until, round + 2);
    assert_eq!(renown(world.state(), 0), score - 8);
}

#[test]
fn a_retreat_into_a_ruin_matches_the_battle_preview() {
    let mut world = sandbox(&[REALM_0, REALM_6]);
    let (from, to) = pair(world.state());
    let s = world.state_mut();
    set_stance(s, 0, 1, AT_WAR);
    place_army(s, 0, 0, from, [6, 0, 3]);
    place_army(s, 1, 1, to, [0, 5, 0]);
    let retreat = battle_preview(s, 0, to).unwrap().retreat.unwrap();
    s.tiles[usize::from(retreat)].feature = RUIN;
    let expected = battle_preview(s, 0, to).unwrap();
    assert!(expected.defender_ruin.is_some());
    world.order(
        0,
        Order::Move {
            army: 0,
            to,
            half: false,
        },
    );
    let s = world.state();
    assert_eq!(s.armies[1].tile, retreat);
    assert_eq!(s.armies[1].units, expected.defender_remaining);
    assert_eq!(s.tiles[usize::from(retreat)].feature, 0);
    assert_eq!(s.realms[1].ruins_taken, 1);
}
