//! `parseAction`: agent-facing action names and string parameters to an `OrderArgs` JSON.
use engine::data::*;
use engine::*;
use serde_json::{json, Map, Value};

use crate::orders;

pub const ACTIONS: [&str; 17] = [
    "pick_realm",
    "move",
    "recruit",
    "build",
    "found_city",
    "upgrade_city",
    "research",
    "advance_age",
    "propose_treaty",
    "answer_treaty",
    "declare_war",
    "renounce_alliance",
    "send_tribute",
    "trade",
    "end_turn",
    "wait",
    "abdicate",
];

struct Params<'a> {
    map: &'a Map<String, Value>,
}

impl Params<'_> {
    /// A parameter as trimmed text; numbers and booleans are accepted too.
    fn text(&self, name: &str) -> Option<String> {
        match self.map.get(name)? {
            Value::String(s) => Some(s.trim().to_string()),
            Value::Number(n) => Some(n.to_string()),
            Value::Bool(b) => Some(b.to_string()),
            _ => None,
        }
    }

    fn required(&self, name: &str) -> Result<String, String> {
        self.text(name)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| format!("missing parameter '{name}'"))
    }
}

fn number(name: &str, text: &str, max: u32) -> Result<u32, String> {
    match text.parse::<u32>() {
        Ok(n) if n <= max => Ok(n),
        _ => Err(format!("'{text}' is not a valid {name}")),
    }
}

/// Returns `{"order": …}`, `{"pickRealm": n}`, `{"wait": true}` or `{"error": "…"}`. Never panics.
pub fn parse_action(state: &MatchState, seat: u8, action: &str, params: &str) -> Value {
    match parse(state, seat, action, params) {
        Ok(value) => value,
        Err(message) => json!({ "error": message }),
    }
}

fn parse(state: &MatchState, seat: u8, action: &str, params: &str) -> Result<Value, String> {
    let empty = Map::new();
    let parsed: Value = if params.trim().is_empty() {
        Value::Object(Map::new())
    } else {
        serde_json::from_str(params).map_err(|_| "parameters must be a JSON object".to_string())?
    };
    let map = match &parsed {
        Value::Object(m) => m,
        Value::Null => &empty,
        _ => return Err("parameters must be a JSON object".into()),
    };
    let p = Params { map };
    let action = action.trim().to_ascii_lowercase().replace('-', "_");
    match action.as_str() {
        "pick_realm" => Ok(json!({ "pickRealm": realm_index(&p.required("realm")?)? })),
        "wait" => Ok(json!({ "wait": true })),
        _ => {
            let order = order(state, seat, &action, &p)?;
            Ok(json!({ "order": orders::to_json(&order) }))
        }
    }
}

fn order(state: &MatchState, seat: u8, action: &str, p: &Params) -> Result<Order, String> {
    Ok(match action {
        "move" => Order::Move {
            army: army(state, seat, &p.required("army")?)?,
            to: tile(state, &p.required("to")?)?,
            half: share(p.text("share").as_deref())?,
        },
        "recruit" => Order::Recruit {
            city: city(state, seat, &p.required("city")?)?,
            unit: unit(state, seat, &p.required("unit")?)?,
            count: number("count", &p.required("count")?, 5)? as u8,
        },
        "build" => build(state, seat, p)?,
        "found_city" => Order::FoundCity { army: army(state, seat, &p.required("army")?)? },
        "upgrade_city" => Order::UpgradeCity { city: city(state, seat, &p.required("city")?)? },
        "research" => Order::Research { track: track(p)? },
        "advance_age" => Order::AdvanceAge,
        "end_turn" => Order::EndTurn,
        "abdicate" => Order::Abdicate,
        _ => return diplomacy(state, seat, action, p),
    })
}

fn diplomacy(state: &MatchState, seat: u8, action: &str, p: &Params) -> Result<Order, String> {
    let other = || realm_seat(state, seat, &p.required("realm")?);
    Ok(match action {
        "propose_treaty" => {
            let kind = p.required("kind")?.to_ascii_lowercase();
            let (kind, rounds) = match kind.as_str() {
                "truce" => (TRUCE, truce_rounds(p.text("rounds").as_deref())?),
                "alliance" => (ALLIANCE, 0),
                _ => return Err(format!("unknown treaty kind '{kind}'; use truce or alliance")),
            };
            Order::ProposeTreaty { realm_seat: other()?, kind, rounds }
        }
        "answer_treaty" => {
            let answer = p.required("answer")?.to_ascii_lowercase();
            let accept = match answer.as_str() {
                "accept" | "yes" | "true" => true,
                "refuse" | "reject" | "no" | "false" => false,
                _ => return Err(format!("unknown answer '{answer}'; use accept or refuse")),
            };
            Order::AnswerTreaty { realm_seat: other()?, accept }
        }
        "declare_war" => Order::DeclareWar { realm_seat: other()? },
        "renounce_alliance" => Order::RenounceAlliance { realm_seat: other()? },
        "send_tribute" => Order::SendTribute {
            realm_seat: other()?,
            resource: resource(&p.required("resource")?)?,
            amount: number("amount", &p.required("amount")?, u32::from(u16::MAX))? as u16,
        },
        "trade" => Order::Trade {
            give: resource(&p.required("give")?)?,
            get: resource(&p.required("get")?)?,
            amount: number("amount", &p.required("amount")?, u32::from(u16::MAX))? as u16,
        },
        _ => return Err(format!("unknown action '{action}'; use one of {}", ACTIONS.join(", "))),
    })
}

fn tile(state: &MatchState, text: &str) -> Result<u16, String> {
    bots::names::parse_tile(state, text).ok_or_else(|| format!("unknown tile '{text}'"))
}

fn army(state: &MatchState, seat: u8, text: &str) -> Result<u8, String> {
    let id = text.trim_start_matches('#');
    let n = id.parse::<u8>().map_err(|_| format!("'{text}' is not an army number"))?;
    let owned = state
        .armies
        .get(usize::from(n))
        .is_some_and(|a| a.owner == seat && a.units.iter().any(|&u| u > 0));
    if owned {
        Ok(n)
    } else {
        Err(format!("you have no army {n}"))
    }
}

fn city(state: &MatchState, seat: u8, text: &str) -> Result<u8, String> {
    let owned = |c: u8| state.cities.get(usize::from(c)).is_some_and(|x| x.owner == seat && x.level != 0);
    if let Ok(n) = text.trim_start_matches('#').parse::<u8>() {
        return if owned(n) { Ok(n) } else { Err(format!("you have no city {n}")) };
    }
    let by_tile = bots::names::parse_tile(state, text).map(|t| state.tiles[usize::from(t)].city);
    (0..MAX_CITIES as u8)
        .find(|&c| owned(c) && (bots::names::city_name(state, c).eq_ignore_ascii_case(text) || by_tile == Some(c)))
        .ok_or_else(|| format!("you have no city '{text}'"))
}

fn unit(state: &MatchState, seat: u8, text: &str) -> Result<u8, String> {
    let lower = text.to_ascii_lowercase();
    let realm = state.seats[usize::from(seat)].realm;
    let index = match lower.as_str() {
        "spears" | "spear" | "foot" => 0,
        "archers" | "archer" | "bow" => 1,
        "riders" | "rider" | "horse" => 2,
        _ => (0..3)
            .find(|&u| strings::unit_name(realm, u).eq_ignore_ascii_case(text))
            .ok_or_else(|| format!("unknown unit '{text}'; use spears, archers or riders"))?,
    };
    Ok(index as u8)
}

fn build(state: &MatchState, seat: u8, p: &Params) -> Result<Order, String> {
    let what_text = p.required("what")?.to_ascii_lowercase().replace(' ', "_");
    let what = strings::IMPROVEMENT_IDS
        .iter()
        .position(|&id| id == what_text || (id == "lumber_camp" && what_text == "lumber"))
        .filter(|&i| i != 0)
        .ok_or_else(|| format!("unknown improvement '{what_text}'"))? as u8;
    let tile = match p.text("tile").filter(|s| !s.is_empty()) {
        Some(t) => tile(state, &t)?,
        None if what == WALLS => {
            let c = city(state, seat, &p.required("city")?)?;
            state.cities[usize::from(c)].tile
        }
        None => return Err("missing parameter 'tile'".into()),
    };
    Ok(Order::Build { tile, what })
}

fn share(text: Option<&str>) -> Result<bool, String> {
    match text.map(str::to_ascii_lowercase).as_deref() {
        None | Some("") | Some("all") | Some("whole") | Some("full") => Ok(false),
        Some("half") => Ok(true),
        Some(other) => Err(format!("unknown share '{other}'; use all or half")),
    }
}

fn truce_rounds(text: Option<&str>) -> Result<u8, String> {
    match text.unwrap_or("5") {
        "" => Ok(5),
        t => match t.parse::<u8>() {
            Ok(n) if TRUCE_LENGTHS.contains(&n) => Ok(n),
            _ => Err(format!("a truce lasts 3, 5 or 8 rounds, not '{t}'")),
        },
    }
}

fn track(p: &Params) -> Result<u8, String> {
    let text = p.text("track").or_else(|| p.text("tech")).filter(|s| !s.is_empty());
    let text = text.ok_or("missing parameter 'track'")?.to_ascii_lowercase().replace(' ', "_");
    if let Some(i) = strings::TRACK_IDS.iter().position(|&t| t == text) {
        return Ok(i as u8);
    }
    strings::TECH_IDS
        .iter()
        .position(|row| row.contains(&text.as_str()))
        .map(|i| i as u8)
        .ok_or_else(|| format!("unknown track '{text}'; use war, crown, coin or lore"))
}

fn resource(text: &str) -> Result<u8, String> {
    let lower = text.to_ascii_lowercase();
    strings::RESOURCE_IDS[..4]
        .iter()
        .position(|&r| r == lower)
        .map(|i| i as u8)
        .ok_or_else(|| format!("unknown resource '{text}'; use grain, timber, iron or gold"))
}

fn realm_index(text: &str) -> Result<u8, String> {
    if let Ok(n) = text.parse::<u8>() {
        if n < 8 {
            return Ok(n);
        }
    }
    strings::REALM_NAMES
        .iter()
        .position(|r| r.eq_ignore_ascii_case(text))
        .map(|i| i as u8)
        .ok_or_else(|| format!("unknown realm '{text}'"))
}

/// A realm in this match by its realm name, then its seat number, then a callsign held by exactly one seat. A
/// realm name or a number never falls through to a callsign that happens to read the same.
fn realm_seat(state: &MatchState, seat: u8, text: &str) -> Result<u8, String> {
    let seats: Vec<u8> = (0..state.seat_count() as u8).filter(|&s| state.seats[usize::from(s)].kind != EMPTY).collect();
    let found = if strings::REALM_NAMES.iter().any(|r| r.eq_ignore_ascii_case(text)) {
        seats.iter().copied().find(|&s| crate::text::realm_of(state, s).eq_ignore_ascii_case(text))
    } else if let Ok(n) = text.parse::<u8>() {
        seats.contains(&n).then_some(n)
    } else {
        let named: Vec<u8> = seats.iter().copied().filter(|&s| crate::text::callsign(state, s).eq_ignore_ascii_case(text)).collect();
        if named.len() > 1 {
            return Err(format!("more than one realm is called '{text}'; use the realm name or seat number"));
        }
        named.first().copied()
    };
    match found {
        Some(s) if s == seat => Err("that realm is you".into()),
        Some(s) => Ok(s),
        None => Err(format!("no realm '{text}' in this match")),
    }
}
