use anchor_lang::prelude::*;

use crate::{MatchAccount, MATCH_ACCOUNT_SIZE};

pub(crate) mod close;
pub(crate) mod lobby;
pub(crate) mod play;

#[derive(Accounts)]
#[instruction(match_id: [u8; 16])]
pub struct CreateMatch<'info> {
    #[account(init, payer = payer, space = MATCH_ACCOUNT_SIZE, seeds = [b"match".as_ref(), match_id.as_ref()], bump)]
    pub match_account: AccountLoader<'info, MatchAccount>,
    #[account(mut)]
    pub payer: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(match_id: [u8; 16])]
pub struct SeatMatch<'info> {
    #[account(mut, seeds = [b"match".as_ref(), match_id.as_ref()], bump)]
    pub match_account: AccountLoader<'info, MatchAccount>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(match_id: [u8; 16])]
pub struct CrankMatch<'info> {
    #[account(mut, seeds = [b"match".as_ref(), match_id.as_ref()], bump)]
    pub match_account: AccountLoader<'info, MatchAccount>,
}

#[derive(Accounts)]
#[instruction(match_id: [u8; 16])]
pub struct CloseMatch<'info> {
    #[account(mut, seeds = [b"match".as_ref(), match_id.as_ref()], bump, close = creator)]
    pub match_account: AccountLoader<'info, MatchAccount>,
    #[account(mut)]
    pub creator: Signer<'info>,
}
