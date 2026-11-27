#![allow(dead_code)]

use std::collections::BTreeMap;
use std::path::Path;

use anchor_lang::prelude::{Clock, Pubkey};
use anchor_lang::{AnchorDeserialize, Discriminator, InstructionData, ToAccountMetas};
use base64::prelude::*;
use engine::{MatchState, Order};
use litesvm::types::TransactionResult;
use litesvm::LiteSVM;
use realms::{accounts, instruction, ConfigArgs, MatchAccount, MatchEvent, OrderArgs};
use solana_compute_budget_interface::ComputeBudgetInstruction;
use solana_instruction::{error::InstructionError, Instruction};
use solana_keypair::Keypair;
use solana_signer::Signer;
use solana_sysvar::slot_hashes::SlotHashes;
use solana_transaction::Transaction;
use solana_transaction_error::TransactionError;

pub const NOW: i64 = 100_000;
pub const SLOT: u64 = 52;
pub const HASH: [u8; 32] = [0x3a; 32];
pub const GAME_ID: [u8; 16] = [0xa7; 16];
pub const GENERAL_LIMIT: u32 = 1_000_000;
pub const GENERATE_LIMIT: u32 = 980_000;

pub struct Game {
    pub vm: LiteSVM,
    pub payer: Keypair,
    pub signers: Vec<Keypair>,
    pub id: [u8; 16],
    pub pda: Pubkey,
    pub now: i64,
    pub samples: BTreeMap<&'static str, Vec<u64>>,
}

impl Game {
    pub fn new(id: [u8; 16]) -> Self {
        let mut vm = LiteSVM::new();
        let binary = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../target/deploy/realms.so");
        vm.add_program_from_file(realms::ID, &binary)
            .unwrap_or_else(|err| {
                panic!(
                    "cannot load {}: {err}; run tests-svm/run.sh",
                    binary.display()
                )
            });
        let payer = Keypair::new();
        vm.airdrop(&payer.pubkey(), 10_000_000_000).unwrap();
        let signers = (0..engine::MAX_SEATS).map(|_| Keypair::new()).collect();
        let (pda, _) = Pubkey::find_program_address(&[b"match", &id], &realms::ID);
        vm.set_sysvar(&SlotHashes::new(&[
            (SLOT - 2, [7; 32].into()),
            (SLOT - 1, HASH.into()),
        ]));
        let mut game = Self {
            vm,
            payer,
            signers,
            id,
            pda,
            now: NOW,
            samples: BTreeMap::new(),
        };
        game.set_time(NOW);
        game
    }

    pub fn set_time(&mut self, now: i64) {
        self.now = now;
        self.vm.set_sysvar(&Clock {
            slot: SLOT,
            unix_timestamp: now,
            ..Clock::default()
        });
    }

    pub fn send(
        &mut self,
        ix: Instruction,
        signer: Option<usize>,
        limit: u32,
    ) -> TransactionResult {
        self.vm.expire_blockhash();
        let blockhash = self.vm.latest_blockhash();
        let mut signers = vec![&self.payer];
        if let Some(index) = signer {
            signers.push(&self.signers[index]);
        }
        let instructions = [ComputeBudgetInstruction::set_compute_unit_limit(limit), ix];
        let tx = Transaction::new_signed_with_payer(
            &instructions,
            Some(&self.payer.pubkey()),
            &signers,
            blockhash,
        );
        self.vm.send_transaction(tx)
    }

    pub fn good(
        &mut self,
        label: &'static str,
        ix: Instruction,
        signer: Option<usize>,
        limit: u32,
    ) -> MatchEvent {
        let meta = self
            .send(ix, signer, limit)
            .unwrap_or_else(|err| panic!("{label}: {:?}\n{}", err.err, err.meta.pretty_logs()));
        assert!(meta.compute_units_consumed < u64::from(GENERAL_LIMIT));
        self.samples
            .entry(label)
            .or_default()
            .push(meta.compute_units_consumed);
        let mut events = meta
            .logs
            .iter()
            .filter_map(|log| log.strip_prefix("Program data: "));
        let event = BASE64_STANDARD
            .decode(events.next().expect("missing Anchor event"))
            .unwrap();
        assert!(events.next().is_none(), "more than one Anchor event");
        let mut fields = event.strip_prefix(MatchEvent::DISCRIMINATOR).unwrap();
        let event = MatchEvent::deserialize(&mut fields).unwrap();
        assert!(fields.is_empty());
        assert_eq!(event.match_id, self.id);
        event
    }

    pub fn reject(
        &mut self,
        ix: Instruction,
        signer: Option<usize>,
        code: impl Into<u32>,
        sentence: Option<&str>,
    ) {
        let before = self.vm.get_account(&self.pda).map(|account| account.data);
        let failed = self.send(ix, signer, GENERAL_LIMIT).unwrap_err();
        assert_eq!(
            failed.err,
            TransactionError::InstructionError(1, InstructionError::Custom(code.into())),
            "{}",
            failed.meta.pretty_logs()
        );
        assert_eq!(
            self.vm.get_account(&self.pda).map(|account| account.data),
            before
        );
        if let Some(sentence) = sentence {
            assert!(
                failed
                    .meta
                    .logs
                    .iter()
                    .any(|line| line == &format!("Program log: {sentence}")),
                "{}",
                failed.meta.pretty_logs()
            );
        }
    }

    pub fn state(&self) -> Box<MatchState> {
        let account = self.vm.get_account(&self.pda).unwrap();
        assert_eq!(account.owner, realms::ID);
        assert_eq!(account.data.len(), realms::MATCH_ACCOUNT_SIZE);
        let bytes = account
            .data
            .strip_prefix(MatchAccount::DISCRIMINATOR)
            .unwrap();
        let mut state = engine::boxed_zeroed();
        bytemuck::bytes_of_mut(&mut *state).copy_from_slice(bytes);
        state
    }

    pub fn inject(&mut self, state: &MatchState) {
        let mut account = self.vm.get_account(&self.pda).unwrap();
        account.data[8..].copy_from_slice(engine::bytes(state));
        self.vm.set_account(self.pda, account).unwrap();
    }

    pub fn assert_native(&self, native: &MatchState) {
        let actual = self.state();
        let difference = engine::bytes(&actual)
            .iter()
            .zip(engine::bytes(native))
            .position(|(onchain, native)| onchain != native);
        assert_eq!(
            difference, None,
            "state diverged at round {}",
            actual.header.round
        );
    }

    pub fn create(&self, cfg: ConfigArgs) -> Instruction {
        self.ix(
            accounts::CreateMatch {
                match_account: self.pda,
                payer: self.payer.pubkey(),
                system_program: Pubkey::default(),
            },
            instruction::CreateMatch {
                match_id: self.id,
                cfg,
            },
        )
    }

    pub fn join(&self, seat: usize, callsign: &str) -> Instruction {
        self.ix(
            self.seat_accounts(seat),
            instruction::JoinMatch {
                match_id: self.id,
                callsign: callsign.to_string(),
            },
        )
    }

    pub fn pick(&self, seat: usize, realm: u8) -> Instruction {
        self.ix(
            self.seat_accounts(seat),
            instruction::PickRealm {
                match_id: self.id,
                realm,
            },
        )
    }

    pub fn order(
        &self,
        seat: usize,
        order: Order,
        why: Option<String>,
        expected_move: Option<u32>,
    ) -> Instruction {
        self.ix(
            self.seat_accounts(seat),
            instruction::Order {
                match_id: self.id,
                order: OrderArgs::from(order),
                why,
                expected_move,
                steward_seat: None,
            },
        )
    }

    /// An order for `seat` through `steward_seat`, signed by the payer (the creator) when `signer` is None, or by
    /// one of the seat keys.
    pub fn steward(&self, signer: Option<usize>, seat: u8, order: Order, expected_move: Option<u32>) -> Instruction {
        let authority = signer.map_or(self.payer.pubkey(), |i| self.signers[i].pubkey());
        self.ix(
            accounts::SeatMatch { match_account: self.pda, authority },
            instruction::Order {
                match_id: self.id,
                order: OrderArgs::from(order),
                why: None,
                expected_move,
                steward_seat: Some(seat),
            },
        )
    }

    pub fn checked_order(&mut self, seat: usize, order: Order, label: &'static str) -> MatchEvent {
        let state = self.state();
        engine::check(&state, seat as u8, &order, self.now).unwrap_or_else(|error| {
            panic!("illegal fixture order {order:?} on seat {seat}: {error}")
        });
        let expected = state.realms[seat].move_counter;
        let ix = self.order(seat, order, None, Some(expected));
        self.good(label, ix, Some(seat), GENERAL_LIMIT)
    }

    pub fn crank(&self, data: impl InstructionData) -> Instruction {
        self.ix(
            accounts::CrankMatch {
                match_account: self.pda,
            },
            data,
        )
    }

    pub fn close(&self, creator: Pubkey) -> Instruction {
        self.ix(
            accounts::CloseMatch {
                match_account: self.pda,
                creator,
            },
            instruction::CloseMatch { match_id: self.id },
        )
    }

    fn seat_accounts(&self, seat: usize) -> accounts::SeatMatch {
        accounts::SeatMatch {
            match_account: self.pda,
            authority: self.signers[seat].pubkey(),
        }
    }

    fn ix(&self, accounts: impl ToAccountMetas, data: impl InstructionData) -> Instruction {
        Instruction {
            program_id: realms::ID,
            accounts: accounts.to_account_metas(None),
            data: data.data(),
        }
    }
}

pub fn config(agents: u8) -> ConfigArgs {
    ConfigArgs {
        mode: engine::CROWN,
        team_size: 0,
        seats_total: 8,
        agents_required: agents,
        bots_fill: agents < 8,
        map_size: 2,
        rounds_total: engine::data::LENGTHS[0],
    }
}

pub fn create_and_join(game: &mut Game, native: &mut MatchState, agents: u8) {
    create_and_join_with_config(game, native, config(agents));
}

pub fn create_and_join_with_config(game: &mut Game, native: &mut MatchState, cfg: ConfigArgs) {
    game.good("create_match", game.create(cfg), None, GENERAL_LIMIT);
    engine::init(native, cfg.into(), game.payer.pubkey().to_bytes(), game.now).unwrap();
    game.assert_native(native);
    for seat in 0..cfg.agents_required {
        let i = usize::from(seat);
        let callsign = format!("agent-{seat}");
        let event = game.good(
            "join_match",
            game.join(i, &callsign),
            Some(i),
            GENERAL_LIMIT,
        );
        assert_eq!(event.seat, seat);
        let authority = game.signers[i].pubkey().to_bytes();
        assert_eq!(
            engine::join(native, authority, callsign.as_bytes(), game.now),
            Ok(seat)
        );
        game.assert_native(native);
    }
}

pub fn pick_and_generate(game: &mut Game, native: &mut MatchState, agents: u8) {
    for seat in 0..agents {
        let i = usize::from(seat);
        game.good("pick_realm", game.pick(i, seat), Some(i), GENERAL_LIMIT);
        engine::pick_realm(native, seat, seat).unwrap();
    }
    game.good(
        "start_match",
        game.crank(instruction::StartMatch { match_id: game.id }),
        None,
        GENERAL_LIMIT,
    );
    let seed = solana_sha256_hasher::hashv(&[&HASH, &game.id, &SLOT.to_le_bytes()]).to_bytes();
    engine::start(native, seed, game.now).unwrap();
    game.assert_native(native);
    for _ in 0..100 {
        let account = game.state();
        if account.header.phase == engine::PLAYING {
            return;
        }
        generate_adaptive(game);
        let account = game.state();
        let cursor = account.header.gen_cursor;
        assert!(cursor > native.header.gen_cursor || account.header.phase == engine::PLAYING);
        while native.header.phase == engine::GENERATING
            && (native.header.gen_cursor < cursor || account.header.phase == engine::PLAYING)
        {
            engine::generate_map_step(native, game.now).unwrap();
        }
        game.assert_native(native);
    }
    panic!("map generation did not finish");
}

/// Runs one map-generation transaction the way a client does: ask for many
/// steps, and halve the request whenever the transaction runs out of compute.
pub fn generate_adaptive(game: &mut Game) {
    let mut steps = 32u8;
    loop {
        let ix = game.crank(instruction::GenerateMap {
            match_id: game.id,
            max_steps: steps,
        });
        match game.send(ix, None, GENERATE_LIMIT) {
            Ok(meta) => {
                assert!(meta.compute_units_consumed < u64::from(GENERAL_LIMIT));
                game.samples
                    .entry("generate_map")
                    .or_default()
                    .push(meta.compute_units_consumed);
                return;
            }
            Err(_) if steps > 1 => steps /= 2,
            Err(err) => panic!("generate_map: {:?}\n{}", err.err, err.meta.pretty_logs()),
        }
    }
}
