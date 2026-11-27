use anchor_lang::prelude::*;
use engine::{MatchState, ABDICATED, BOT, EMPTY, FINISHED, MATCH_STATE_SIZE};

use crate::RealmsError;

/// Opaque engine bytes. The full slice is borrowed and cast with the engine's
/// checked decoder, so this type is never loaded or copied onto the stack.
#[account(zero_copy)]
pub struct MatchAccount {
    pub engine_bytes: [u8; MATCH_STATE_SIZE],
}

pub const MATCH_ACCOUNT_SIZE: usize = MatchAccount::DISCRIMINATOR.len() + MATCH_STATE_SIZE;
const _: () = assert!(MatchAccount::DISCRIMINATOR.len() == 8);

pub fn edit<T>(
    account: &AccountLoader<'_, MatchAccount>,
    run: impl FnOnce(&mut MatchState) -> Result<T>,
) -> Result<T> {
    let mut data = account.as_ref().try_borrow_mut_data()?;
    require_eq!(
        data.len(),
        MATCH_ACCOUNT_SIZE,
        RealmsError::InvalidMatchData
    );
    let state = engine::from_bytes_mut(&mut data[MatchAccount::DISCRIMINATOR.len()..])
        .map_err(|_| error!(RealmsError::InvalidMatchData))?;
    run(state)
}

pub fn seat_for(state: &MatchState, signer: Pubkey) -> Result<u8> {
    let authority = signer.to_bytes();
    require!(authority != [0; 32], RealmsError::SeatSignerRequired);
    let seat = state.seats[..state.seat_count()]
        .iter()
        .position(|seat| seat.kind != EMPTY && seat.authority == authority)
        .ok_or_else(|| error!(RealmsError::SeatSignerRequired))?;
    Ok(seat as u8)
}

/// House bots have no key of their own. The match creator may act for a seat
/// that the engine filled with a bot, or that its agent abdicated.
pub fn steward_seat(state: &MatchState, seat: u8, signer: Pubkey) -> Result<u8> {
    require!(
        signer.to_bytes() == state.header.creator,
        RealmsError::CreatorRequired
    );
    let slot = state.seats[..state.seat_count()]
        .get(usize::from(seat))
        .ok_or_else(|| error!(RealmsError::InvalidSeat))?;
    require!(
        slot.kind == BOT || slot.status == ABDICATED,
        RealmsError::SeatSignerRequired
    );
    Ok(seat)
}

/// The engine leaves the final round's start time in the header. After the
/// phase changes, that field instead tracks when the close delay begins.
pub fn record_finished_at(state: &mut MatchState, now: i64) {
    if state.header.phase == FINISHED {
        state.header.round_started_at = now.max(state.header.round_started_at);
    }
}
