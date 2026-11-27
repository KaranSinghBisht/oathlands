use anchor_lang::prelude::*;

use super::{CrankMatch, CreateMatch, SeatMatch};
use crate::errors::rule;
use crate::events::{lifecycle, publish, CREATED, JOINED, REALM_PICKED, STARTED};
use crate::{state, ConfigArgs, RealmsError};

pub fn create(ctx: Context<CreateMatch>, match_id: [u8; 16], cfg: ConfigArgs) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let payer = ctx.accounts.payer.key().to_bytes();
    let event = state::edit(&ctx.accounts.match_account, |state| {
        rule(engine::init(state, cfg.into(), payer, now))?;
        Ok(lifecycle(state, CREATED, engine::NONE, 0))
    })?;
    publish(match_id, event, None);
    Ok(())
}

pub fn join(ctx: Context<SeatMatch>, match_id: [u8; 16], callsign: String) -> Result<()> {
    let callsign = callsign.as_bytes();
    if !(1..=24).contains(&callsign.len()) || !callsign.iter().all(|b| (b' '..=b'~').contains(b)) {
        return rule(Err(engine::RuleError::InvalidCallsign));
    }
    let now = Clock::get()?.unix_timestamp;
    let authority = ctx.accounts.authority.key().to_bytes();
    let event = state::edit(&ctx.accounts.match_account, |state| {
        let seat = rule(engine::join(state, authority, callsign, now))?;
        Ok(lifecycle(state, JOINED, seat, 0))
    })?;
    publish(match_id, event, None);
    Ok(())
}

pub fn pick(ctx: Context<SeatMatch>, match_id: [u8; 16], realm: u8) -> Result<()> {
    let event = state::edit(&ctx.accounts.match_account, |state| {
        let seat = state::seat_for(state, ctx.accounts.authority.key())?;
        rule(engine::pick_realm(state, seat, realm))?;
        Ok(lifecycle(state, REALM_PICKED, seat, u16::from(realm)))
    })?;
    publish(match_id, event, None);
    Ok(())
}

pub fn start(ctx: Context<CrankMatch>, match_id: [u8; 16]) -> Result<()> {
    let clock = Clock::get()?;
    let now = clock.unix_timestamp;
    let event = state::edit(&ctx.accounts.match_account, |state| {
        if state.header.phase != engine::LOBBY {
            return rule(Err(engine::RuleError::NotLobby));
        }
        if !engine::can_start(state, now) {
            return rule(Err(engine::RuleError::LobbyNotReady));
        }
        rule(engine::start(state, seed(match_id, clock.slot)?, now))?;
        Ok(lifecycle(state, STARTED, engine::NONE, 0))
    })?;
    publish(match_id, event, None);
    Ok(())
}

fn seed(match_id: [u8; 16], slot: u64) -> Result<[u8; 32]> {
    // SlotHashes begins with the u64 entry count, then descending
    // (u64 slot, 32-byte hash) pairs. Read only the first entry via the sysvar syscall.
    let mut entry = [0; 48];
    let len = entry.len() as u64;
    solana_sysvar::get_sysvar(&mut entry, &solana_sysvar::slot_hashes::ID, 0, len)
        .map_err(|_| error!(RealmsError::SlotHashesUnavailable))?;
    let (count, latest) = entry.split_at(8);
    require!(
        count.iter().any(|&b| b != 0),
        RealmsError::SlotHashesUnavailable
    );
    Ok(solana_sha256_hasher::hashv(&[&latest[8..], &match_id, &slot.to_le_bytes()]).to_bytes())
}
