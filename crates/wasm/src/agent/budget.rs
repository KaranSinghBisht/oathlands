//! Keeps the agent view small enough for an agent to read. Byte cuts responses at 64 KB, but the agent's attention
//! is the real limit, so a view over `VIEW_BUDGET` bytes has its option lists shortened, least relevant last
//! entries first, until it fits. The plan in `counsel` and every list the fog rules depend on stay whole.
use serde_json::Value;

/// The largest agent view, in bytes, before lists are shortened. Leaves room under 16 KB for the relay.
pub const VIEW_BUDGET: usize = 15_000;

/// Each step names a list inside every entry of a top-level list (or the top-level list itself) and its new cap.
const STEPS: [(&str, Option<&str>, usize); 6] = [
    ("armies", Some("moves"), 8),
    ("cities", Some("canBuild"), 4),
    ("chronicle", None, 5),
    ("opportunities", None, 6),
    ("armies", Some("moves"), 5),
    ("cities", Some("canBuild"), 2),
];

pub fn fit(view: &mut Value) {
    for (list, inner, cap) in STEPS {
        if view.to_string().len() <= VIEW_BUDGET {
            return;
        }
        match inner {
            Some(field) => {
                for item in view[list].as_array_mut().into_iter().flatten() {
                    shorten(&mut item[field], cap);
                }
            }
            None => shorten(&mut view[list], cap),
        }
    }
}

fn shorten(list: &mut Value, cap: usize) {
    if let Some(items) = list.as_array_mut() {
        items.truncate(cap);
    }
}
