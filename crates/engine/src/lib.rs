#![no_std]
#![forbid(unsafe_code)]

#[cfg(feature = "alloc")]
extern crate alloc;

pub mod battle;
pub mod data;
pub mod diplomacy;
mod error;
pub mod event;
mod lobby;
pub mod map;
pub mod orders;
pub mod renown;
pub mod research;
pub mod round;
pub mod ruins;
pub mod sight;
pub mod state;
pub mod tiers;
pub mod victory;

pub use battle::{battle_preview, Preview};
pub use error::RuleError;
pub use event::Event;
pub use lobby::{can_start, init, join, pick_realm, start, valid_callsign};
pub use map::generate_map_step;
pub use orders::{apply, check, move_kind, signer_seat, MoveKind, Order};

/// Rises whenever a rule change makes an old move log replay differently. Logs without a version are version 1.
pub const RULES_VERSION: u8 = 3;
pub use renown::renown;
pub use round::{advance_round, income, round_ready};
pub use sight::{is_concealed, sight, TileSet};
pub use state::*;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Config {
    pub mode: u8,
    pub team_size: u8,
    pub seats_total: u8,
    pub agents_required: u8,
    pub bots_fill: bool,
    pub map_size: u8,
    pub rounds_total: u8,
}
