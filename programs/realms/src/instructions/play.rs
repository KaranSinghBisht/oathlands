use anchor_lang::prelude::*;

use super::{CrankMatch, SeatMatch};
use crate::errors::rule;
use crate::events::{latest_after, lifecycle, publish, MAP_GENERATED};
use crate::{state, OrderArgs, RealmsError};

/// Map generation is split into engine steps. The caller chooses how many steps
/// to run in this transaction; a transaction that runs out of compute changes
/// nothing, so the caller retries with fewer. The heavy final step always runs
/// alone.
pub fn generate(ctx: Context<CrankMatch>, match_id: [u8; 16], max_steps: u8) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let event = state::edit(&ctx.accounts.match_account, |state| {
        if !matches!(state.header.phase, engine::GENERATING | engine::PLAYING) {
            return rule(Err(engine::RuleError::NotGenerating));
        }
        let seq = state.header.event_seq;
        for done in 0..max_steps.max(1) {
            if state.header.phase != engine::GENERATING {
                break;
            }
            if done > 0 && is_final_step(state) {
                break;
            }
            if rule(engine::generate_map_step(state, now))? {
                break;
            }
        }
        Ok(latest_after(state, seq).unwrap_or_else(|| {
            lifecycle(state, MAP_GENERATED, engine::NONE, state.header.gen_cursor)
        }))
    })?;
    publish(match_id, event, None);
    Ok(())
}

fn is_final_step(state: &engine::MatchState) -> bool {
    use engine::data::{EXTRA_NODES, RUINS_PER_SEAT};
    use engine::{tiers, MAX_ROWS, MAX_SEATS};

    // This cursor follows engine::map's capital, two terrain, connection and
    // feature passes. The final step places every start and refreshes sight.
    let seats = state.seat_count();
    let nodes = if tiers::RARE_NODES {
        seats + usize::from(EXTRA_NODES)
    } else {
        0
    };
    let ruins = if tiers::RUINS {
        seats * usize::from(RUINS_PER_SEAT)
    } else {
        0
    };
    let finish = 3 * MAX_SEATS + 2 * MAX_ROWS + 1 + nodes + ruins;
    usize::from(state.header.gen_cursor) >= finish
}

pub fn order(
    ctx: Context<SeatMatch>,
    match_id: [u8; 16],
    order: OrderArgs,
    why: Option<String>,
    expected_move: Option<u32>,
    steward_seat: Option<u8>,
) -> Result<()> {
    require!(
        why.as_ref().is_none_or(|text| text.len() <= 140),
        RealmsError::WhyTooLong
    );
    let now = Clock::get()?.unix_timestamp;
    let event = state::edit(&ctx.accounts.match_account, |state| {
        let signer = ctx.accounts.authority.key();
        let seat = match steward_seat {
            Some(seat) => state::steward_seat(state, seat, signer)?,
            None => state::seat_for(state, signer)?,
        };
        let realm = state
            .realms
            .get(usize::from(seat))
            .ok_or_else(|| error!(RealmsError::InvalidMatchData))?;
        require!(
            expected_move.is_none_or(|expected| expected == realm.move_counter),
            RealmsError::StaleMove
        );
        let event = rule(engine::apply(state, seat, order.into(), now))?;
        state::record_finished_at(state, now);
        Ok(event)
    })?;
    publish(match_id, event, why);
    Ok(())
}

pub fn advance(ctx: Context<CrankMatch>, match_id: [u8; 16]) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let event = state::edit(&ctx.accounts.match_account, |state| {
        let seq = state.header.event_seq;
        // The engine checks round_ready and distinguishes phase from timer errors.
        rule(engine::advance_round(state, now))?;
        state::record_finished_at(state, now);
        latest_after(state, seq).ok_or_else(|| error!(RealmsError::MissingRoundEvent))
    })?;
    publish(match_id, event, None);
    Ok(())
}
