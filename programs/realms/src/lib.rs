use anchor_lang::prelude::*;

mod args;
mod errors;
mod events;
mod instructions;
mod state;

pub use args::{ConfigArgs, OrderArgs};
pub use errors::RealmsError;
pub use events::MatchEvent;
pub use instructions::*;
pub use state::{MatchAccount, MATCH_ACCOUNT_SIZE};

declare_id!("Hv4RYJm87qQbCvKkXm4CeJMbCwzfnoL6ebF6MmJ9nu3Z");

#[program]
pub mod realms {
    use super::*;

    pub fn create_match(
        ctx: Context<CreateMatch>,
        match_id: [u8; 16],
        cfg: ConfigArgs,
    ) -> Result<()> {
        instructions::lobby::create(ctx, match_id, cfg)
    }

    pub fn join_match(ctx: Context<SeatMatch>, match_id: [u8; 16], callsign: String) -> Result<()> {
        instructions::lobby::join(ctx, match_id, callsign)
    }

    pub fn pick_realm(ctx: Context<SeatMatch>, match_id: [u8; 16], realm: u8) -> Result<()> {
        instructions::lobby::pick(ctx, match_id, realm)
    }

    pub fn start_match(ctx: Context<CrankMatch>, match_id: [u8; 16]) -> Result<()> {
        instructions::lobby::start(ctx, match_id)
    }

    pub fn generate_map(
        ctx: Context<CrankMatch>,
        match_id: [u8; 16],
        max_steps: u8,
    ) -> Result<()> {
        instructions::play::generate(ctx, match_id, max_steps)
    }

    pub fn order(
        ctx: Context<SeatMatch>,
        match_id: [u8; 16],
        order: OrderArgs,
        why: Option<String>,
        expected_move: Option<u32>,
        steward_seat: Option<u8>,
    ) -> Result<()> {
        instructions::play::order(ctx, match_id, order, why, expected_move, steward_seat)
    }

    pub fn advance_round(ctx: Context<CrankMatch>, match_id: [u8; 16]) -> Result<()> {
        instructions::play::advance(ctx, match_id)
    }

    pub fn close_match(ctx: Context<CloseMatch>, match_id: [u8; 16]) -> Result<()> {
        instructions::close::close(ctx, match_id)
    }
}
