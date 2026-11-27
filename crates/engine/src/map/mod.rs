mod gen;
pub mod hex;

pub use gen::generate_map_step;
pub(crate) use gen::seeded;

pub(crate) fn is_land(terrain: u8) -> bool {
    terrain <= crate::data::WASTES
}
