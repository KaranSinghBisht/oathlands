//! Regression tests for the defects in progress/audit-rust.md.
mod common;

use common::*;
use engine::data::*;
use engine::map::hex;
use engine::sight::last_seen_feature;
use engine::*;

fn tribute(world: &mut World, from: u8, to: u8, amount: u16) {
    world.order(from, Order::SendTribute { realm_seat: to, resource: GOLD as u8, amount });
}

#[test]
fn an_abdicated_seat_no_longer_answers_to_its_former_key() {
    let mut world = sandbox(&[REALM_1, REALM_2]);
    assert_eq!(signer_seat(world.state(), &[1; 32]), Some(0));
    assert_eq!(signer_seat(world.state(), &[2; 32]), Some(1));
    assert_eq!(signer_seat(world.state(), &[0; 32]), None);
    world.order(0, Order::Abdicate);
    assert_eq!(world.state().seats[0].status, ABDICATED);
    assert_eq!(signer_seat(world.state(), &[1; 32]), None, "the steward path is the only way to order this seat");
    assert_eq!(signer_seat(world.state(), &[2; 32]), Some(1));
}

#[test]
fn an_allied_army_cannot_stop_in_a_city_so_the_city_stays_assailable() {
    let mut world = sandbox(&[REALM_1, REALM_2, REALM_3]);
    let s = world.state_mut();
    let city = s.cities[0].tile;
    let mut around = adjacent(s, city);
    let (guest_at, enemy_at) = (around.next().unwrap(), around.next().unwrap());
    set_stance(s, 0, 1, ALLIANCE);
    set_stance(s, 0, 2, AT_WAR);
    set_stance(s, 1, 2, AT_WAR);
    s.armies[0].units = [0; 3];
    s.armies[0].owner = NONE;
    place_army(s, 1, 1, guest_at, [1, 0, 0]);
    place_army(s, 2, 2, enemy_at, [12, 0, 0]);
    let guest = Order::Move { army: 1, to: city, half: false };
    assert_eq!(check(s, 1, &guest, NOW), Err(RuleError::GuestInCity));
    assert_eq!(move_kind(s, 1, city), Err(RuleError::GuestInCity));
    assert_eq!(move_kind(s, 2, city), Ok(MoveKind::Attack));
    world.order(2, Order::Move { army: 2, to: city, half: false });
    assert_eq!(world.state().cities[0].owner, 2);
}

#[test]
fn aurevane_gains_its_bonus_once_a_round_and_never_from_an_ally() {
    let mut world = sandbox(&[REALM_1, REALM_0]);
    let s = world.state_mut();
    set_stance(s, 0, 1, PEACE);
    s.realms[0].stock[GOLD] = 500;
    s.realms[1].stock[GOLD] = 0;
    tribute(&mut world, 0, 1, 20);
    assert_eq!(world.state().realms[1].stock[GOLD], 22);
    tribute(&mut world, 0, 1, 20);
    assert_eq!(world.state().realms[1].stock[GOLD], 42, "the second tribute this round carries no bonus");
    world.next();
    let before = world.state().realms[1].stock[GOLD];
    tribute(&mut world, 0, 1, 20);
    assert_eq!(world.state().realms[1].stock[GOLD], before + 22, "the bonus returns next round");
    world.next();
    set_stance(world.state_mut(), 0, 1, ALLIANCE);
    let before = world.state().realms[1].stock[GOLD];
    tribute(&mut world, 0, 1, 20);
    assert_eq!(world.state().realms[1].stock[GOLD], before + 20, "no bonus from a sworn ally");
}

#[test]
fn aurevane_gains_no_bonus_from_a_teammate() {
    let mut world = make(config(4, 1, BANNERS, 2), &[REALM_1, REALM_2, REALM_0, REALM_3], 11).unwrap();
    let s = world.state_mut();
    assert_eq!(s.seats[0].team, s.seats[2].team);
    s.realms[0].stock[GOLD] = 100;
    let before = s.realms[2].stock[GOLD];
    tribute(&mut world, 0, 2, 20);
    assert_eq!(world.state().realms[2].stock[GOLD], before + 20);
}

#[test]
fn a_standing_offer_cannot_be_rewritten_before_it_is_answered() {
    let mut world = sandbox(&[REALM_1, REALM_2]);
    set_stance(world.state_mut(), 0, 1, PEACE);
    world.order(0, Order::ProposeTreaty { realm_seat: 1, kind: TRUCE, rounds: 5 });
    let alliance = Order::ProposeTreaty { realm_seat: 1, kind: ALLIANCE, rounds: 0 };
    assert_eq!(check(world.state(), 0, &alliance, NOW), Err(RuleError::OfferPending));
    let longer = Order::ProposeTreaty { realm_seat: 1, kind: TRUCE, rounds: 8 };
    assert_eq!(check(world.state(), 0, &longer, NOW), Err(RuleError::OfferPending));
    assert_eq!(world.state().stances[0][1].offer_rounds, 5);
    let counter = Order::ProposeTreaty { realm_seat: 0, kind: ALLIANCE, rounds: 0 };
    assert_eq!(check(world.state(), 1, &counter, NOW), Ok(()), "the other side may still make its own offer");
    world.next();
    world.next();
    assert_eq!(world.state().stances[0][1].offer_kind, 0, "the offer lapsed");
    assert_eq!(check(world.state(), 0, &alliance, world.state().header.round_started_at), Ok(()));
}

/// A tile 3 or 4 tiles from seat 0's land: outside its sight, inside its Cartography reach.
fn cartography_site(state: &MatchState) -> (u16, u16) {
    let cols = state.header.cols;
    let gap = |t: u16, seat: u8| {
        (0..state.tile_count() as u16)
            .filter(|&o| state.tiles[usize::from(o)].owner == seat)
            .map(|o| hex::distance(cols, t, o))
            .min()
            .unwrap_or(u8::MAX)
    };
    (0..state.tile_count() as u16)
        .filter(|&t| (3..=4).contains(&gap(t, 0)) && state.tiles[usize::from(t)].owner == NONE)
        .find_map(|t| adjacent(state, t).find(|&n| gap(n, 0) >= 3 && state.tiles[usize::from(n)].owner == NONE).map(|n| (t, n)))
        .unwrap()
}

#[test]
fn a_ruin_known_through_cartography_stays_on_the_map_when_taken_out_of_sight() {
    let mut world = sandbox(&[REALM_1, REALM_2]);
    let s = world.state_mut();
    let (ruin, from) = cartography_site(s);
    s.realms[0].techs[LORE_TRACK] = 2;
    s.tiles[usize::from(ruin)].feature = RUIN;
    s.header.ruin_tiles[0] = ruin;
    s.header.ruin_seen_by[0] = 0;
    s.header.ruin_gone_by[0] = 0;
    place_army(s, 1, 1, from, [2, 0, 0]);
    assert!(!sight(s, 0).contains(ruin));
    assert_eq!(last_seen_feature(s, 0, ruin), Some(RUIN));
    world.order(1, Order::Move { army: 1, to: ruin, half: false });
    let s = world.state();
    assert_eq!(s.tiles[usize::from(ruin)].feature, 0);
    assert!(!sight(s, 0).contains(ruin));
    assert_eq!(last_seen_feature(s, 0, ruin), Some(RUIN), "seat 0 has not seen the ruin go");
    assert_eq!(last_seen_feature(s, 1, ruin), Some(0));
}

#[test]
fn starting_and_generating_the_map_refresh_the_progress_clock() {
    let mut world = World::new();
    let s = world.state_mut();
    init(s, config(2, NONE, CROWN, 0), [1; 32], NOW).unwrap();
    join(s, [1; 32], b"a", NOW).unwrap();
    join(s, [2; 32], b"b", NOW).unwrap();
    start(s, [3; 32], NOW + 9_000).unwrap();
    assert_eq!(s.header.round_started_at, NOW + 9_000, "a lobby that waited a long time is not yet a stalled map");
    generate_map_step(s, NOW + 9_500).unwrap();
    assert_eq!(s.header.round_started_at, NOW + 9_500);
}

#[test]
fn a_winner_keeps_at_least_one_unit() {
    let mut world = sandbox(&[REALM_1, REALM_2]);
    let (from, to) = pair(world.state());
    let s = world.state_mut();
    set_stance(s, 0, 1, AT_WAR);
    place_army(s, 0, 0, from, [1, 0, 0]);
    place_army(s, 1, 1, to, [0, 0, 1]);
    let preview = battle_preview(s, 0, to).unwrap();
    assert_eq!((preview.attacker_power_milli, preview.defender_power_milli), (4_500, 4_000));
    assert!(preview.attacker_wins);
    assert_eq!(preview.attacker_losses, 0, "the formula gives 1 casualty; the survivor floor keeps the spear");
    assert_eq!(preview.attacker_remaining, [1, 0, 0]);
}

#[test]
fn callsigns_are_utf8_without_control_characters() {
    assert!(valid_callsign("byte · kestrel ✨".as_bytes()));
    assert!(valid_callsign(&[b'x'; 24]));
    assert!(!valid_callsign(&[b'x'; 25]));
    assert!(!valid_callsign(b""));
    assert!(!valid_callsign(b"tab\there"));
    assert!(!valid_callsign(b"nul\0"));
    assert!(!valid_callsign(&[0xff, 0x41]));
}

#[test]
fn a_lobby_with_one_agent_starts_after_the_fill_wait_with_a_house_bot() {
    let mut world = World::new();
    let s = world.state_mut();
    init(
        s,
        Config { mode: CROWN, team_size: 0, seats_total: 4, agents_required: 2, bots_fill: true, map_size: NONE, rounds_total: LENGTHS[0] },
        [1; 32],
        NOW,
    )
    .unwrap();
    join(s, [2; 32], b"a", NOW).unwrap();
    assert!(!can_start(s, NOW + FILL_WAIT - 1));
    assert!(can_start(s, NOW + FILL_WAIT), "one agent is enough once the fill wait passes");
    start(s, [9; 32], NOW + FILL_WAIT).unwrap();
    assert_eq!(s.header.phase, GENERATING);
    assert_eq!(s.seats[0].kind, AGENT);
    assert_eq!(s.seats[1].kind, BOT, "the empty seat is filled by a house bot");
    assert_eq!(s.seats[2].kind, BOT);
    assert_eq!(s.seats[3].kind, BOT);
}

#[test]
fn a_join_with_a_callsign_already_seated_is_refused() {
    let mut world = World::new();
    let s = world.state_mut();
    init(s, config(2, NONE, CROWN, 0), [1; 32], NOW).unwrap();
    assert_eq!(join(s, [2; 32], b"Oathkeeper", NOW), Ok(0));
    assert_eq!(join(s, [3; 32], b"Oathkeeper", NOW), Err(RuleError::CallsignTaken));
    assert_eq!(join(s, [3; 32], b"Other", NOW), Ok(1));
}

#[test]
fn a_silent_seat_is_taken_over_after_two_timed_out_rounds() {
    let mut world = sandbox(&[REALM_1, REALM_2]);
    assert_eq!(signer_seat(world.state(), &[1; 32]), Some(0));
    // Two rounds in which seat 0 sends nothing and never ends its turn; seat 1 ends each round.
    for _ in 0..2 {
        world.order(1, Order::EndTurn);
        world.next();
    }
    assert_eq!(world.state().seats[0].status, ABDICATED);
    assert_eq!(world.state().seats[0].kind, BOT);
    assert_eq!(signer_seat(world.state(), &[1; 32]), None, "the silent agent's key is refused");
}

#[test]
fn a_timed_out_round_says_so() {
    let mut world = sandbox(&[REALM_1, REALM_2]);
    let late = world.state().header.round_started_at + TIMEOUT;
    let order = Order::Research { track: 0 };
    assert_eq!(check(world.state(), 0, &order, late), Err(RuleError::RoundOver));
    assert!(RuleError::RoundOver.to_string().contains("300 seconds"));
    assert_eq!(check(world.state(), 0, &Order::EndTurn, late), Ok(()));
    world.order(0, Order::EndTurn);
    assert_eq!(check(world.state(), 0, &order, NOW), Err(RuleError::TurnEnded));
}
