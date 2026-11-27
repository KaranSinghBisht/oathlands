use anchor_lang::prelude::*;

use super::{CrankMatch, SeatMatch};
use crate::errors::rule;
use crate::events::{latest_after, lifecycle, publish, MAP_GENERATED};
use crate::{state, OrderArgs, RealmsError};

const STEP_RESERVE: u64 = 360_000;
const FINAL_STEP_RESERVE: u64 = 865_000;
const MAP_WORK_BUDGET: u64 = 960_000;

pub fn generate(ctx: Context<CrankMatch>, match_id: [u8; 16]) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let event = state::edit(&ctx.accounts.match_account, |state| {
        if !matches!(state.header.phase, engine::GENERATING | engine::PLAYING) {
            return rule(Err(engine::RuleError::NotGenerating));
        }
        let seq = state.header.event_seq;
        let start = remaining_units();
        while state.header.phase == engine::GENERATING {
            let remaining = remaining_units();
            let used = start.saturating_sub(remaining);
            let available = remaining.min(MAP_WORK_BUDGET.saturating_sub(used));
            if available < generation_reserve(state) {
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

fn generation_reserve(state: &engine::MatchState) -> u64 {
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
    if usize::from(state.header.gen_cursor) >= finish {
        FINAL_STEP_RESERVE
    } else {
        STEP_RESERVE
    }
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

#[inline]
fn remaining_units() -> u64 {
    #[cfg(target_os = "solana")]
    // SAFETY: This syscall reads the current compute meter and takes no arguments.
    unsafe {
        solana_define_syscall::definitions::sol_remaining_compute_units()
    }
    #[cfg(not(target_os = "solana"))]
    {
        u64::MAX
    }
}
