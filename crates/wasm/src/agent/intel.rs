//! Council options, what the seat can see, what it remembers, and its chronicle.
use engine::data::*;
use engine::event::{ROUND_ADVANCED, TURN_ENDED};
use engine::research::{next_age, research_cost};
use engine::sight::{knows_capital_bearings, last_seen_city, last_seen_feature, last_seen_improvement, terrain_known};
use engine::*;
use serde_json::{json, Value};

use crate::events;
use crate::text::{self, tile};

/// Chronicle lines in a view that fits the size budget (`budget::fit` asks for fewer when it does not).
pub const CHRONICLE_LINES: usize = 8;

/// Research and the next age with their costs. Once the Council action is spent they stay listed, not affordable
/// this round, with `usedThisRound` set, so the agent can plan next round's choice from the same numbers.
pub fn council(state: &MatchState, seat: u8, now: i64) -> Value {
    let realm = &state.realms[usize::from(seat)];
    let used = realm.council_used >= COUNCIL_ACTIONS;
    let note = if used {
        json!("You have used this round's Council action; research or advance an age next round.")
    } else {
        Value::Null
    };
    let research: Vec<Value> = (0..4u8)
        .filter_map(|track| {
            let cost = research_cost(state, seat, track)?;
            let level = usize::from(realm.techs[usize::from(track)]);
            let verdict = check(state, seat, &Order::Research { track }, now);
            let mut row = json!({
                "track": strings::TRACK_IDS[usize::from(track)],
                "tech": strings::TECH_IDS[usize::from(track)][level],
                "name": strings::TECH_NAMES[usize::from(track)][level],
                "cost": cost,
                "affordable": verdict.is_ok(),
                "gives": strings::TECH_EFFECTS[usize::from(track)][level],
            });
            explain(&mut row, realm.stock, &[0, 0, 0, 0, cost], verdict);
            Some(row)
        })
        .collect();
    json!({ "research": research, "nextAge": next_age_entry(state, seat, now), "note": note, "usedThisRound": used })
}

/// The next age: its tech requirement, cost, whether `advance_age` would be accepted, and the stock it lacks.
fn next_age_entry(state: &MatchState, seat: u8, now: i64) -> Value {
    let realm = &state.realms[usize::from(seat)];
    next_age(state, seat).map_or(Value::Null, |(needed, cost)| {
        let techs: u16 = realm.techs.iter().map(|&t| u16::from(t)).sum();
        let age = usize::from(realm.age);
        let verdict = check(state, seat, &Order::AdvanceAge, now);
        let mut entry = json!({
            "age": age + 1,
            "name": strings::get(&strings::AGE_NAMES, age),
            "needsTechs": format!("{} of {needed}", techs.min(u16::from(needed))),
            "cost": text::cost_text(&cost),
            "ready": verdict.is_ok(),
            "gives": strings::get(&strings::AGE_GIVES, age),
        });
        explain(&mut entry, realm.stock, &cost, verdict);
        entry
    })
}

/// Adds why a Council option cannot be taken now: `cannotAfford` for the stock it lacks ("need 3 more lore") and
/// `blocked` for anything else (the Council action used, the techs an age needs, the turn ended). An option that
/// is not available always carries at least one of them.
fn explain(entry: &mut Value, stock: [u32; 5], cost: &[u16; 5], verdict: Result<(), RuleError>) {
    let Err(err) = verdict else { return };
    if let Some(need) = text::shortfall(stock, cost) {
        entry["cannotAfford"] = json!(need);
    }
    if let Some(reason) = super::reasons::council_blocked(&err) {
        entry["blocked"] = json!(reason);
    }
}

pub fn sightings(state: &MatchState, seat: u8) -> Vec<Value> {
    let sight = engine::sight(state, seat);
    (0..MAX_ARMIES as u8)
        .filter_map(|i| {
            let a = &state.armies[usize::from(i)];
            let units: u16 = a.units.iter().map(|&u| u16::from(u)).sum();
            let visible = a.owner != seat
                && a.owner != NONE
                && units > 0
                && sight.contains(a.tile)
                && !engine::is_concealed(state, i, seat);
            visible.then(|| {
                json!({
                    "tile": tile(state, a.tile),
                    "what": format!("{} army", text::realm_of(state, a.owner)),
                    "units": units,
                    "mix": text::units_text(a.units),
                })
            })
        })
        .collect()
}

pub fn opportunities(state: &MatchState, seat: u8) -> Vec<Value> {
    let mut out = Vec::new();
    for t in 0..state.tile_count() as u16 {
        let Some(feature) = last_seen_feature(state, seat, t) else {
            continue;
        };
        if feature == RUIN {
            out.push(json!({ "tile": tile(state, t), "what": "ruin" }));
        } else if (FIRST_NODE..=RUNES).contains(&feature) && state.tiles[usize::from(t)].owner != seat {
            let name = strings::get(&strings::FEATURE_NAMES, usize::from(feature));
            let sight = engine::sight(state, seat);
            let owner = state.tiles[usize::from(t)].owner;
            let what = if !sight.contains(t) {
                format!("{name} (last seen)")
            } else if owner == NONE {
                format!("{name} (unclaimed)")
            } else {
                format!("{name} (held by {})", text::realm_of(state, owner))
            };
            out.push(json!({ "tile": tile(state, t), "what": what }));
        }
    }
    out
}

const TERRAIN_CHARS: [char; 6] = ['p', 'f', 'h', 'w', 'm', '~'];
const IMPROVEMENT_CHARS: [char; 9] = ['.', 'F', 'L', 'M', 'T', 'K', 'A', 'B', 'W'];

/// The explored map as row strings: terrain, current owners in sight, last-seen improvements, known cities.
pub fn map(state: &MatchState, seat: u8) -> Value {
    let sight = engine::sight(state, seat);
    let cols = usize::from(state.header.cols);
    let (mut terrain, mut owners, mut works) = (Vec::new(), Vec::new(), Vec::new());
    for row in 0..usize::from(state.header.rows) {
        let (mut a, mut b, mut c) = (String::new(), String::new(), String::new());
        for col in 0..cols {
            let t = (row * cols + col) as u16;
            let entry = &state.tiles[usize::from(t)];
            let known = terrain_known(state, seat, t);
            a.push(if known { TERRAIN_CHARS[usize::from(entry.terrain.min(5))] } else { '.' });
            b.push(match (sight.contains(t), entry.owner) {
                (false, _) => '?',
                (true, NONE) => '-',
                (true, o) => char::from(b'0' + o.min(9)),
            });
            let seen = last_seen_improvement(state, seat, t).unwrap_or(0);
            c.push(IMPROVEMENT_CHARS[usize::from(seen.min(8))]);
        }
        terrain.push(a);
        owners.push(b);
        works.push(c);
    }
    json!({
        "legend": "p plains f forest h hills w wastes m mountain ~ water . unexplored | owners: seat, - none, ? unseen | F farm L lumber M mine T fort K market A academy B barracks W wonder",
        "terrain": terrain,
        "owners": owners,
        "improvements": works,
        "knownCities": known_cities(state, seat),
    })
}

fn known_cities(state: &MatchState, seat: u8) -> Vec<Value> {
    (0..MAX_CITIES as u8)
        .filter(|&c| state.cities[usize::from(c)].owner != seat)
        .filter_map(|c| {
            let seen = last_seen_city(state, seat, c)?;
            Some(json!({
                "tile": tile(state, state.cities[usize::from(c)].tile),
                "name": bots::names::city_name(state, c),
                "realm": text::realm_of(state, seen.owner),
                "level": seen.level,
                "walls": seen.walls,
            }))
        })
        .collect()
}

/// Morrowveil's knowledge of the direction and distance of every starting capital.
pub fn capital_bearings(state: &MatchState, seat: u8) -> Option<Value> {
    if state.header.phase < PLAYING || !knows_capital_bearings(state, seat) {
        return None;
    }
    let home = state.header.gen_capitals[usize::from(seat)];
    let cols = state.header.cols;
    let list: Vec<Value> = (0..state.seat_count())
        .filter(|&s| s != usize::from(seat) && state.header.gen_capitals[s] != NO_TILE)
        .map(|s| {
            let there = state.header.gen_capitals[s];
            json!({
                "realm": text::realm_of(state, s as u8),
                "direction": bearing(cols, home, there),
                "distance": engine::map::hex::distance(cols, home, there),
            })
        })
        .collect();
    Some(json!(list))
}

fn bearing(cols: u8, from: u16, to: u16) -> &'static str {
    let w = i32::from(cols.max(1));
    let (fx, fy) = (i32::from(from) % w, i32::from(from) / w);
    let (tx, ty) = (i32::from(to) % w, i32::from(to) / w);
    let (dx, dy) = (tx - fx, ty - fy);
    let ns = if dy * 2 < -dx.abs() { "north" } else if dy * 2 > dx.abs() { "south" } else { "" };
    let ew = if dx * 2 > dy.abs() { "east" } else if dx * 2 < -dy.abs() { "west" } else { "" };
    match (ns, ew) {
        ("north", "east") => "north-east",
        ("north", "west") => "north-west",
        ("south", "east") => "south-east",
        ("south", "west") => "south-west",
        ("north", _) => "north",
        ("south", _) => "south",
        (_, "east") => "east",
        _ => "west",
    }
}

/// Whether another realm's march to `tile` is something the seat could see: an army hidden in a forest leaves no
/// line in its chronicle. When the army has moved on, a march into terrain that could have hidden it is left out.
fn march_seen(state: &MatchState, seat: u8, mover: u8, tile: u16) -> bool {
    let here = (0..MAX_ARMIES as u8).find(|&a| {
        let army = &state.armies[usize::from(a)];
        army.owner == mover && army.tile == tile && army.units.iter().any(|&u| u > 0)
    });
    match here {
        Some(army) => !engine::is_concealed(state, army, seat),
        None => !(tiers::FOREST_CONCEALMENT
            && state.stances[usize::from(seat)][usize::from(mover)].kind != ALLIANCE
            && state.seats[usize::from(mover)].realm == REALM_2
            && state.tiles[usize::from(tile)].terrain == FOREST),
    }
}

fn in_sight(state: &MatchState, seat: u8, sight: &TileSet, e: &Event) -> bool {
    use engine::event::{EXPLORED, MOVED, TRIBUTE_SENT};
    if usize::from(e.tile) >= state.tile_count() || e.kind == TRIBUTE_SENT || !sight.contains(e.tile) {
        return false;
    }
    !matches!(e.kind, MOVED | EXPLORED) || usize::from(e.seat) >= MAX_SEATS || march_seen(state, seat, e.seat, e.tile)
}

/// Whether the event tells the seat something it did not do itself: another realm acting on it, a first contact,
/// a realm falling or the match ending.
fn addressed(seat: u8, e: &Event) -> bool {
    use engine::event::{FIRST_CONTACT, MATCH_WON, REALM_ELIMINATED};
    (events::other_is_seat(e.kind) && e.other == seat)
        || (e.kind == FIRST_CONTACT && e.seat == seat)
        || matches!(e.kind, REALM_ELIMINATED | MATCH_WON)
}

/// Recent events that involve the seat or happened inside its sight, as sentences, oldest first. Lines addressed
/// to the seat from this round or the last are kept before the newest others: one busy round of marches and
/// builds would otherwise push a first contact or a declaration of war out of the list before the agent reads it.
pub fn chronicle(state: &MatchState, seat: u8, lines: usize) -> Vec<String> {
    let sight = engine::sight(state, seat);
    let mut picked: Vec<Event> = events::ring(state)
        .into_iter()
        .filter(|e| e.kind != TURN_ENDED && e.kind != ROUND_ADVANCED)
        .filter(|e| e.seat == seat || addressed(seat, e) || in_sight(state, seat, &sight, e))
        .collect();
    let recent = |e: &Event| e.round.saturating_add(1) >= state.header.round;
    picked.sort_by_key(|e| (!(recent(e) && addressed(seat, e)), core::cmp::Reverse(e.seq)));
    picked.truncate(lines);
    picked.sort_by_key(|e| e.seq);
    picked.iter().map(|e| format!("Round {}: {}", e.round, events::sentence(state, e, seat))).collect()
}
