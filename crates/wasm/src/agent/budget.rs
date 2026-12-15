//! Keeps the agent view small enough for an agent to read. Byte cuts responses at 64 KB, but the agent's attention
//! is the real limit, so a view over `VIEW_BUDGET` bytes has its option lists shortened, least relevant last
//! entries first, until it fits. The plan in `counsel` and every list the fog rules depend on stay whole.
use serde_json::Value;

/// The largest agent view, in bytes, before lists are shortened. Leaves room under 16 KB for the relay.
pub const VIEW_BUDGET: usize = 15_000;

/// One way to shorten the view.
enum Cut {
    /// A list inside every entry of a top-level list, cut to its first entries (they are the most relevant).
    Inner(&'static str, &'static str, usize),
    /// A top-level list cut to its first entries.
    Top(&'static str, usize),
    /// The chronicle chosen again with fewer lines: it is oldest first, so cutting its tail would drop the newest
    /// lines, and its head may hold the lines addressed to the seat that its selection keeps on purpose.
    Chronicle(usize),
}

/// The first cut is small: a view a few hundred bytes over loses only each army's two least relevant moves.
const STEPS: [Cut; 7] = [
    Cut::Inner("armies", "moves", 10),
    Cut::Inner("armies", "moves", 8),
    Cut::Inner("cities", "canBuild", 4),
    Cut::Chronicle(5),
    Cut::Top("opportunities", 6),
    Cut::Inner("armies", "moves", 5),
    Cut::Inner("cities", "canBuild", 2),
];

/// Shortens the view until it fits. `chronicle` builds the chronicle with at most the given number of lines.
pub fn fit(view: &mut Value, chronicle: impl Fn(usize) -> Value) {
    for step in STEPS {
        if view.to_string().len() <= VIEW_BUDGET {
            return;
        }
        match step {
            Cut::Inner(list, field, cap) => {
                for item in view[list].as_array_mut().into_iter().flatten() {
                    shorten(&mut item[field], cap);
                }
            }
            Cut::Top(list, cap) => shorten(&mut view[list], cap),
            Cut::Chronicle(lines) => {
                if view["chronicle"].as_array().is_some_and(|l| l.len() > lines) {
                    view["chronicle"] = chronicle(lines);
                }
            }
        }
    }
}

fn shorten(list: &mut Value, cap: usize) {
    if let Some(items) = list.as_array_mut() {
        items.truncate(cap);
    }
}
