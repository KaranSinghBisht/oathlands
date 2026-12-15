//! Chronicle events as sentences.
use engine::data::*;
use engine::event::*;
use engine::*;
use serde_json::{json, Value};

use crate::text::{realm_of, seat_or_null, tile, tile_or_null};

pub const KIND_IDS: [&str; 28] = [
    "moved",
    "explored",
    "battle_won",
    "battle_lost",
    "city_captured",
    "pillaged",
    "recruited",
    "built",
    "city_founded",
    "city_upgraded",
    "researched",
    "age_advanced",
    "treaty_offered",
    "treaty_signed",
    "treaty_refused",
    "war_declared",
    "oath_broken",
    "alliance_renounced",
    "tribute_sent",
    "traded",
    "ruin_taken",
    "first_contact",
    "realm_eliminated",
    "round_advanced",
    "match_won",
    "abdicated",
    "turn_ended",
    "silenced",
];

/// Events still in the ring, oldest first.
pub fn ring(state: &MatchState) -> Vec<Event> {
    let latest = state.header.event_seq;
    let oldest = latest.saturating_sub(CHRONICLE_LEN as u32);
    (oldest + 1..=latest)
        .map(|seq| state.chronicle[(seq as usize - 1) % CHRONICLE_LEN])
        .filter(|e| e.seq != 0)
        .collect()
}

/// Who an event names as `other`, from this viewer's side ("you" when it is the viewer).
struct Names<'a> {
    state: &'a MatchState,
    viewer: u8,
}

impl Names<'_> {
    fn of(&self, seat: u8) -> String {
        if seat == self.viewer {
            "you".into()
        } else {
            realm_of(self.state, seat).to_string()
        }
    }

    /// The possessive: "your" for the viewer, "Ashkar's" for anyone else.
    fn whose(&self, seat: u8) -> String {
        if seat == self.viewer {
            "your".into()
        } else {
            format!("{}'s", realm_of(self.state, seat))
        }
    }
}

fn treaty(kind: u16) -> &'static str {
    if kind == u16::from(ALLIANCE) {
        "an alliance"
    } else {
        "a truce"
    }
}

/// The indefinite article for a name: "an" before a vowel sound, "a" otherwise.
/// The names this precedes are plain nouns ("farm", "academy") or small numbers ("8-round"), so the first letter
/// decides, except that 8, 11 and 18 (and 80 to 89) are said with a vowel sound.
pub fn article(name: &str) -> &'static str {
    let number = name.split(|c: char| !c.is_ascii_digit()).next().unwrap_or("");
    let vowel = match name.chars().next() {
        Some('a' | 'e' | 'i' | 'o' | 'u' | 'A' | 'E' | 'I' | 'O' | 'U') => true,
        Some('8') => true,
        _ => matches!(number, "11" | "18"),
    };
    if vowel {
        "an"
    } else {
        "a"
    }
}

/// A unit count with its display name in the right number ("1 Spear", "3 Spears").
fn unit_count(state: &MatchState, seat: u8, unit: u8, count: u16) -> String {
    let realm = state.seats.get(usize::from(seat)).map_or(NONE, |s| s.realm);
    let unit = usize::from(unit.min(2));
    let name = if count == 1 { strings::unit_name_one(realm, unit) } else { strings::unit_name(realm, unit) };
    format!("{count} {name}")
}

/// Names joined for a sentence: "A", "A and B", "A, B and C".
fn listed(names: &[&str]) -> String {
    match names {
        [] => String::new(),
        [one] => (*one).to_string(),
        [rest @ .., last] => format!("{} and {last}", rest.join(", ")),
    }
}

fn city_at(state: &MatchState, t: u16) -> String {
    let slot = state.tiles.get(usize::from(t)).map_or(NONE, |x| x.city);
    if slot == NONE {
        tile(state, t)
    } else {
        format!("{} ({})", bots::names::city_name(state, slot), tile(state, t))
    }
}

fn resource(index: u16) -> &'static str {
    strings::get(&strings::RESOURCE_IDS, usize::from(index))
}

/// The sentence for an event; `viewer` is the seat reading it, or `NONE` for spectators.
pub fn sentence(state: &MatchState, e: &Event, viewer: u8) -> String {
    let names = Names { state, viewer };
    let who = realm_of(state, e.seat);
    let other = names.of(e.other);
    let at = tile(state, e.tile);
    let (lost, killed) = (e.a & 0xFF, e.a >> 8);
    match e.kind {
        MOVED => format!("{who} marched to {at}."),
        EXPLORED => format!("{who} explored {at}."),
        BATTLE_WON => format!("{who} defeated {other} at {at}, losing {lost} and killing {killed}."),
        BATTLE_LOST => format!("{who} was repulsed by {other} at {at}, losing {lost} and killing {killed}."),
        CITY_CAPTURED => format!("{who} captured {} from {other} (+{} Renown).", city_at(state, e.tile), e.a),
        PILLAGED => format!("{who} burned {} holding at {at} for {} gold.", names.whose(e.other), e.a),
        RECRUITED => format!("{who} raised {} at {}.", unit_count(state, e.seat, e.other, e.a), city_at(state, e.tile)),
        BUILT => built(state, e, who, &at),
        CITY_FOUNDED => format!("{who} founded {} at {at}.", bots::names::city_name(state, e.other)),
        CITY_UPGRADED => {
            let level = strings::get(&strings::CITY_LEVELS, usize::from(e.a.saturating_sub(1)));
            format!("{who} grew {} into {} {level}.", city_at(state, e.tile), article(level))
        }
        RESEARCHED => format!("{who} learned {}.", tech_name(e.other, e.a)),
        AGE_ADVANCED => format!(
            "{who} entered the {}.",
            strings::get(&strings::AGE_NAMES, usize::from(e.a.saturating_sub(1)))
        ),
        _ => diplomatic(state, e, &names, who, &other, &at),
    }
}

fn tech_name(track: u8, level: u16) -> &'static str {
    strings::TECH_NAMES
        .get(usize::from(track))
        .and_then(|t| t.get(usize::from(level.saturating_sub(1))))
        .copied()
        .unwrap_or("a technology")
}

fn built(state: &MatchState, e: &Event, who: &str, at: &str) -> String {
    match e.a {
        a if a == u16::from(WALLS) => format!("{who} raised walls around {}.", city_at(state, e.tile)),
        a if a == u16::from(WONDER) => {
            format!("{who} raised {} at {at}.", strings::get(&strings::WONDER_NAMES, usize::from(e.other)))
        }
        a => {
            let name = strings::get(&strings::IMPROVEMENT_NAMES, usize::from(a));
            format!("{who} built {} {name} at {at}.", article(name))
        }
    }
}

fn diplomatic(state: &MatchState, e: &Event, names: &Names, who: &str, other: &str, at: &str) -> String {
    match e.kind {
        TREATY_OFFERED => format!("{who} offered {other} {}.", treaty(e.a)),
        TREATY_SIGNED => format!("{who} and {other} swore {}.", treaty(e.a)),
        TREATY_REFUSED => format!("{who} refused {} offer of {}.", names.whose(e.other), treaty(e.a)),
        WAR_DECLARED => format!("{who} declared war on {other}."),
        OATH_BROKEN => format!("{who} broke its oath to {other} and declared war (-{} Renown).", e.a),
        ALLIANCE_RENOUNCED => {
            let rounds = format!("{}-round", e.a);
            format!("{who} renounced its alliance with {other}; {} {rounds} truce follows.", article(&rounds))
        }
        TRIBUTE_SENT => format!("{who} sent {} {} to {other} as tribute.", e.a, resource(e.tile)),
        TRADED => format!("{who} bought {} {} at market.", e.a, resource(u16::from(e.other))),
        RUIN_TAKEN if e.other == 5 => format!("{who} found {} in a ruin at {at}.", unit_count(state, e.seat, FOOT as u8, e.a)),
        RUIN_TAKEN => format!("{who} took {} {} from a ruin at {at}.", e.a, resource(u16::from(e.other))),
        FIRST_CONTACT => format!("{who} met {other} at {at}."),
        REALM_ELIMINATED => format!("{who} has fallen."),
        ROUND_ADVANCED => format!("Round {} began.", e.a),
        MATCH_WON => won(state, e, names),
        engine::event::ABDICATED => format!("{who} abdicated; a steward plays on."),
        TURN_ENDED => format!("{who} ended its turn."),
        SILENCED => format!("{who}'s ruler fell silent; a steward rules in their name."),
        _ => format!("{who} acted."),
    }
}

fn won(state: &MatchState, e: &Event, names: &Names) -> String {
    let how = strings::get(&strings::VICTORY_IDS, usize::from(e.a));
    if state.header.mode == BANNERS && e.other != NONE {
        let team: Vec<u8> = (0..state.seat_count() as u8).filter(|&s| state.seats[usize::from(s)].team == e.other).collect();
        let others: Vec<&str> = team.iter().filter(|&&s| s != names.viewer).map(|&s| realm_of(state, s)).collect();
        return match (team.contains(&names.viewer), others.is_empty()) {
            (true, true) => format!("Your banner won the crown by {how}."),
            (true, false) => format!("Your banner, with {}, won the crown by {how}.", listed(&others)),
            (false, _) => format!("The banner of {} won the crown by {how}.", listed(&others)),
        };
    }
    if e.seat == NONE {
        return "The match ended without a sovereign.".into();
    }
    format!("{} won the crown by {how}.", realm_of(state, e.seat))
}

pub fn world_json(state: &MatchState) -> Vec<Value> {
    ring(state)
        .iter()
        .filter(|e| e.kind != TURN_ENDED)
        .map(|e| {
            json!({
                "seq": e.seq,
                "round": e.round,
                "seat": seat_or_null(e.seat),
                "kind": strings::get(&KIND_IDS, usize::from(e.kind)),
                "tile": if e.kind == TRIBUTE_SENT { Value::Null } else { tile_or_null(state, e.tile) },
                "other": if other_is_seat(e.kind) { seat_or_null(e.other) } else { Value::Null },
                "text": sentence(state, e, NONE),
                "why": null,
                "signature": null,
            })
        })
        .collect()
}

/// Whether the event's `other` byte names a seat (for other kinds it is a unit, track, resource or slot).
pub fn other_is_seat(kind: u8) -> bool {
    matches!(
        kind,
        BATTLE_WON
            | BATTLE_LOST
            | CITY_CAPTURED
            | PILLAGED
            | TREATY_OFFERED
            | TREATY_SIGNED
            | TREATY_REFUSED
            | WAR_DECLARED
            | OATH_BROKEN
            | ALLIANCE_RENOUNCED
            | TRIBUTE_SENT
            | FIRST_CONTACT
    )
}
