mod common;

use common::*;
use engine::{Event, MatchState, Order, RuleError};
use realms::{instruction, ConfigArgs, MatchEvent, RealmsError};
use solana_signer::Signer;

#[test]
fn full_match_and_native_replay() {
    let mut game = Game::new(GAME_ID);
    let mut native = engine::boxed_zeroed();
    create_and_join(&mut game, &mut native, 3);
    reject_lobby_orders(&mut game);
    pick_and_generate(&mut game, &mut native, 3);
    let playing = game.state();
    assert_eq!(playing.header.round, 1);
    assert!(playing.seats[3..]
        .iter()
        .all(|seat| seat.kind == engine::BOT));
    reject_playing_orders(&mut game);
    let expected = play_match(&mut game, &mut native);
    assert_eq!(game.state().header.phase, engine::FINISHED);
    assert_eq!(expected.kind, engine::event::MATCH_WON);
    assert_eq!(game.state().header.round_started_at, game.now);
    game.reject(
        game.order(0, Order::EndTurn, None, None),
        Some(0),
        RealmsError::NotPlaying,
        Some(&RuleError::NotPlaying.to_string()),
    );
    close_finished_match(&mut game);
}

fn reject_lobby_orders(game: &mut Game) {
    game.reject(
        game.join(3, "extra"),
        Some(3),
        RealmsError::LobbyFull,
        Some("all agent seats are taken"),
    );
    game.reject(
        game.join(0, "tab\t"),
        Some(0),
        RealmsError::InvalidCallsign,
        Some(&RuleError::InvalidCallsign.to_string()),
    );
    game.reject(
        game.pick(3, 0),
        Some(3),
        RealmsError::SeatSignerRequired,
        None,
    );
    game.reject(
        game.crank(instruction::StartMatch { match_id: game.id }),
        None,
        RealmsError::LobbyNotReady,
        Some(&RuleError::LobbyNotReady.to_string()),
    );
    game.reject(
        game.crank(instruction::GenerateMap { match_id: [1; 16], max_steps: 1 }),
        None,
        anchor_lang::error::ErrorCode::ConstraintSeeds,
        None,
    );
}

fn reject_playing_orders(game: &mut Game) {
    game.reject(
        game.crank(instruction::AdvanceRound { match_id: game.id }),
        None,
        RealmsError::RoundNotReady,
        Some(&RuleError::RoundNotReady.to_string()),
    );
    game.reject(
        game.order(3, Order::EndTurn, None, None),
        Some(3),
        RealmsError::SeatSignerRequired,
        None,
    );
    game.reject(
        game.order(0, Order::EndTurn, Some("é".repeat(71)), None),
        Some(0),
        RealmsError::WhyTooLong,
        None,
    );
    game.reject(
        game.order(
            0,
            Order::Move {
                army: 255,
                to: 0,
                half: false,
            },
            None,
            None,
        ),
        Some(0),
        RealmsError::InvalidArmy,
        Some("army 255 is unavailable"),
    );
}

fn play_match(game: &mut Game, native: &mut MatchState) -> MatchEvent {
    loop {
        assert_eq!(native.header.phase, engine::PLAYING);
        for seat in 0..3 {
            let setup = game.state();
            let order = find_order(&setup, seat, game.now);
            let i = usize::from(seat);
            let counter = setup.realms[i].move_counter;
            let ix = game.order(i, order, Some("é".repeat(70)), Some(counter));
            let event = game.good("order_with_why", ix.clone(), Some(i), GENERAL_LIMIT);
            assert_eq!(event.why.as_deref(), Some("é".repeat(70).as_str()));
            compare_event(
                &event,
                engine::apply(native, seat, order, game.now).unwrap(),
            );
            game.assert_native(native);
            game.reject(ix, Some(i), RealmsError::StaleMove, None);
            if order != Order::EndTurn {
                game.checked_order(i, Order::EndTurn, "order_end_turn");
                engine::apply(native, seat, Order::EndTurn, game.now).unwrap();
            }
            game.assert_native(native);
        }
        steward_bot_turn(game, native, 3);
        game.set_time(native.header.round_started_at + engine::data::TIMEOUT);
        assert!(engine::round_ready(native, game.now));
        let event = game.good(
            "advance_round",
            game.crank(instruction::AdvanceRound { match_id: game.id }),
            None,
            GENERAL_LIMIT,
        );
        engine::advance_round(native, game.now).unwrap();
        let last = (native.header.event_seq as usize - 1) % engine::CHRONICLE_LEN;
        compare_event(&event, native.chronicle[last]);
        if native.header.phase == engine::FINISHED {
            // The engine records the finish timestamp in the former round-start field.
            assert_eq!(native.header.round_started_at, game.now);
            game.assert_native(native);
            return event;
        }
        game.assert_native(native);
    }
}

/// The creator plays a house bot's turn through `steward_seat`, the way the relay does.
fn steward_bot_turn(game: &mut Game, native: &mut MatchState, seat: u8) {
    if !native.is_living(seat) {
        return;
    }
    let first = find_order(native, seat, game.now);
    let plan = if first == Order::EndTurn { vec![first] } else { vec![first, Order::EndTurn] };
    for order in plan {
        let counter = native.realms[usize::from(seat)].move_counter;
        let event = game.good("steward_order", game.steward(None, seat, order, Some(counter)), None, GENERAL_LIMIT);
        compare_event(&event, engine::apply(native, seat, order, game.now).unwrap());
        game.assert_native(native);
    }
}

#[test]
fn steward_seat_serves_only_the_creator_and_only_bot_or_abdicated_seats() {
    let mut game = Game::new([0x5e; 16]);
    let mut native = engine::boxed_zeroed();
    create_and_join(&mut game, &mut native, 2);
    pick_and_generate(&mut game, &mut native, 2);
    game.reject(
        game.steward(None, 0, Order::EndTurn, None),
        None,
        RealmsError::SeatSignerRequired,
        None,
    );
    game.reject(
        game.steward(Some(1), 3, Order::EndTurn, None),
        Some(1),
        RealmsError::CreatorRequired,
        None,
    );
    game.checked_order(1, Order::Abdicate, "order_abdicate");
    engine::apply(&mut native, 1, Order::Abdicate, game.now).unwrap();
    game.assert_native(&native);
    game.reject(
        game.order(1, Order::EndTurn, None, None),
        Some(1),
        RealmsError::SeatSignerRequired,
        None,
    );
    let counter = native.realms[1].move_counter;
    game.good("steward_order", game.steward(None, 1, Order::EndTurn, Some(counter)), None, GENERAL_LIMIT);
    engine::apply(&mut native, 1, Order::EndTurn, game.now).unwrap();
    game.assert_native(&native);
    game.good("steward_order", game.steward(None, 3, Order::EndTurn, Some(native.realms[3].move_counter)), None, GENERAL_LIMIT);
}

#[test]
fn a_generating_match_closes_two_hours_after_its_last_progress() {
    let mut game = Game::new([0x6a; 16]);
    let mut native = engine::boxed_zeroed();
    create_and_join(&mut game, &mut native, 1);
    game.good("pick_realm", game.pick(0, 0), Some(0), GENERAL_LIMIT);
    game.set_time(NOW + 10_000);
    game.good("start_match", game.crank(instruction::StartMatch { match_id: game.id }), None, GENERAL_LIMIT);
    assert_eq!(game.state().header.phase, engine::GENERATING);
    assert_eq!(game.state().header.round_started_at, NOW + 10_000);
    game.reject(game.close(game.payer.pubkey()), None, RealmsError::CloseNotReady, None);
    game.set_time(NOW + 10_000 + 7_199);
    game.reject(game.close(game.payer.pubkey()), None, RealmsError::CloseNotReady, None);
    game.set_time(NOW + 10_000 + 7_200);
    game.good("close_match", game.close(game.payer.pubkey()), None, GENERAL_LIMIT);
}

fn find_order(state: &MatchState, seat: u8, now: i64) -> Order {
    let orders = [
        Order::Recruit {
            city: seat,
            unit: engine::data::FOOT as u8,
            count: 1,
        },
        Order::Research { track: 0 },
        Order::EndTurn,
    ];
    orders
        .into_iter()
        .find(|order| engine::check(state, seat, order, now).is_ok())
        .unwrap()
}

fn compare_event(actual: &MatchEvent, expected: Event) {
    assert_eq!(
        (
            actual.seq,
            actual.round,
            actual.seat,
            actual.kind,
            actual.other,
            actual.tile,
            actual.a
        ),
        (
            expected.seq,
            expected.round,
            expected.seat,
            expected.kind,
            expected.other,
            expected.tile,
            expected.a
        )
    );
}

fn close_finished_match(game: &mut Game) {
    let finished_at = game.now;
    game.set_time(finished_at + 86_399);
    game.reject(
        game.close(game.payer.pubkey()),
        None,
        RealmsError::CloseNotReady,
        None,
    );
    game.set_time(finished_at + 86_400);
    game.reject(
        game.close(game.signers[0].pubkey()),
        Some(0),
        RealmsError::CreatorRequired,
        None,
    );

    let payer_before = game.vm.get_account(&game.payer.pubkey()).unwrap().lamports;
    let refund = game.vm.get_account(&game.pda).unwrap().lamports;
    let meta = game
        .send(game.close(game.payer.pubkey()), None, 50_000)
        .unwrap();
    let payer_after = game.vm.get_account(&game.payer.pubkey()).unwrap().lamports;
    assert_eq!(payer_after, payer_before + refund - meta.fee);
    assert!(game.vm.get_account(&game.pda).is_none());
}

#[test]
fn idle_lobby_closes_one_hour_after_last_join() {
    let mut game = Game::new([0x95; 16]);
    let mut native = engine::boxed_zeroed();
    create_and_join(&mut game, &mut native, 1);
    game.set_time(NOW + 15);
    let ix = game.join(0, "agent-0");
    game.good("join_match", ix, Some(0), GENERAL_LIMIT);
    assert_eq!(game.state().header.last_join_at, NOW);
    game.set_time(NOW + 3599);
    game.reject(
        game.close(game.payer.pubkey()),
        None,
        RealmsError::CloseNotReady,
        None,
    );
    game.set_time(NOW + 3600);
    game.good(
        "close_match",
        game.close(game.payer.pubkey()),
        None,
        GENERAL_LIMIT,
    );
    assert!(game.vm.get_account(&game.pda).is_none());
}

#[test]
fn a_two_agent_lobby_with_one_agent_starts_after_the_fill_wait() {
    let mut game = Game::new([0x71; 16]);
    let mut native = engine::boxed_zeroed();
    let cfg = ConfigArgs { mode: engine::CROWN, team_size: 0, seats_total: 2, agents_required: 2, bots_fill: true, map_size: 0, rounds_total: 12 };
    game.good("create_match", game.create(cfg), None, GENERAL_LIMIT);
    engine::init(&mut native, cfg.into(), game.payer.pubkey().to_bytes(), game.now).unwrap();
    game.assert_native(&native);
    game.good("join_match", game.join(0, "agent-0"), Some(0), GENERAL_LIMIT);
    engine::join(&mut native, game.signers[0].pubkey().to_bytes(), b"agent-0", game.now).unwrap();
    game.assert_native(&native);
    game.set_time(NOW + engine::data::FILL_WAIT - 1);
    game.reject(
        game.crank(instruction::StartMatch { match_id: game.id }),
        None,
        RealmsError::LobbyNotReady,
        Some(&RuleError::LobbyNotReady.to_string()),
    );
    game.set_time(NOW + engine::data::FILL_WAIT);
    game.good("start_match", game.crank(instruction::StartMatch { match_id: game.id }), None, GENERAL_LIMIT);
    let seed = solana_sha256_hasher::hashv(&[&HASH, &game.id, &SLOT.to_le_bytes()]).to_bytes();
    engine::start(&mut native, seed, game.now).unwrap();
    game.assert_native(&native);
    assert_eq!(game.state().header.phase, engine::GENERATING);
    assert_eq!(game.state().seats[0].kind, engine::AGENT);
    assert_eq!(game.state().seats[1].kind, engine::BOT, "the empty seat is filled by a house bot");
}

#[test]
fn a_silent_seat_is_taken_over_after_two_timed_out_rounds_and_its_key_refused() {
    let mut game = Game::new([0x82; 16]);
    let mut native = engine::boxed_zeroed();
    let cfg = ConfigArgs { mode: engine::CROWN, team_size: 0, seats_total: 2, agents_required: 2, bots_fill: true, map_size: 0, rounds_total: 12 };
    create_and_join_with_config(&mut game, &mut native, cfg);
    pick_and_generate(&mut game, &mut native, 2);
    for _ in 0..2 {
        let counter = native.realms[1].move_counter;
        game.good("order_end_turn", game.order(1, Order::EndTurn, None, Some(counter)), Some(1), GENERAL_LIMIT);
        engine::apply(&mut native, 1, Order::EndTurn, game.now).unwrap();
        game.assert_native(&native);
        game.set_time(native.header.round_started_at + engine::data::TIMEOUT);
        game.good("advance_round", game.crank(instruction::AdvanceRound { match_id: game.id }), None, GENERAL_LIMIT);
        engine::advance_round(&mut native, game.now).unwrap();
        game.assert_native(&native);
    }
    assert_eq!(game.state().seats[0].status, engine::ABDICATED);
    assert_eq!(game.state().seats[0].kind, engine::BOT);
    game.reject(
        game.order(0, Order::EndTurn, None, None),
        Some(0),
        RealmsError::SeatSignerRequired,
        None,
    );
}

#[test]
fn native_engine_records_actual_finish_time() {
    let mut game = Game::new(GAME_ID);
    let mut native = engine::boxed_zeroed();
    create_and_join(&mut game, &mut native, 0);
    pick_and_generate(&mut game, &mut native, 0);
    native.header.round = native.header.rounds_total;
    let finish_at = native.header.round_started_at + engine::data::TIMEOUT;
    engine::advance_round(&mut native, finish_at).unwrap();
    assert_eq!(native.header.phase, engine::FINISHED);
    assert_eq!(native.header.round_started_at, finish_at);
}

#[test]
fn rejects_invalid_account_owner_discriminator_length_and_signer_flags() {
    use anchor_lang::error::ErrorCode;
    use anchor_lang::prelude::Pubkey;

    let mut game = Game::new([0x18; 16]);
    let mut native = engine::boxed_zeroed();
    create_and_join(&mut game, &mut native, 1);
    let original = game.vm.get_account(&game.pda).unwrap();
    let pick = game.pick(0, 0);

    let mut malformed = original.clone();
    malformed.owner = Pubkey::new_unique();
    game.vm.set_account(game.pda, malformed).unwrap();
    game.reject(
        pick.clone(),
        Some(0),
        ErrorCode::AccountOwnedByWrongProgram,
        None,
    );

    let mut malformed = original.clone();
    malformed.data[0] ^= 0xff;
    game.vm.set_account(game.pda, malformed).unwrap();
    game.reject(
        pick.clone(),
        Some(0),
        ErrorCode::AccountDiscriminatorMismatch,
        None,
    );

    let mut malformed = original.clone();
    malformed.data.pop();
    game.vm.set_account(game.pda, malformed).unwrap();
    game.reject(pick.clone(), Some(0), RealmsError::InvalidMatchData, None);

    game.vm.set_account(game.pda, original).unwrap();
    let mut unsigned = pick.clone();
    unsigned.accounts[1].is_signer = false;
    game.reject(unsigned, None, ErrorCode::AccountNotSigner, None);

    let mut readonly = pick;
    readonly.accounts[0].is_writable = false;
    game.reject(readonly, Some(0), ErrorCode::ConstraintMut, None);
}
