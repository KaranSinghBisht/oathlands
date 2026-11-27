use anchor_lang::prelude::*;

use super::CloseMatch;
use crate::events::{lifecycle, publish, CLOSED};
use crate::{state, RealmsError};

pub fn close(ctx: Context<CloseMatch>, match_id: [u8; 16]) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let event = state::edit(&ctx.accounts.match_account, |state| {
        let header = &state.header;
        require!(
            header.creator == ctx.accounts.creator.key().to_bytes(),
            RealmsError::CreatorRequired
        );
        let ready = match header.phase {
            engine::LOBBY => now.saturating_sub(header.last_join_at) >= 3_600,
            engine::FINISHED => now.saturating_sub(header.round_started_at) >= 86_400,
            // An abandoned match: no round has turned for two hours.
            engine::PLAYING => now.saturating_sub(header.round_started_at) >= 7_200,
            // Start and every generation step refresh round_started_at.
            engine::GENERATING => now.saturating_sub(header.round_started_at) >= 7_200,
            _ => false,
        };
        require!(ready, RealmsError::CloseNotReady);
        Ok(lifecycle(state, CLOSED, engine::NONE, 0))
    })?;
    publish(match_id, event, None);
    Ok(())
}
