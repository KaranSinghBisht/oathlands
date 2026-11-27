//! `Order` to and from `OrderArgs` JSON in Anchor's camelCase enum form, e.g. `{"move":{"army":1,"to":97,"half":false}}`.
use engine::Order;
use serde_json::{json, Map, Value};

pub fn to_json(order: &Order) -> Value {
    match *order {
        Order::Move { army, to, half } => json!({ "move": { "army": army, "to": to, "half": half } }),
        Order::Recruit { city, unit, count } => {
            json!({ "recruit": { "city": city, "unit": unit, "count": count } })
        }
        Order::Build { tile, what } => json!({ "build": { "tile": tile, "what": what } }),
        Order::FoundCity { army } => json!({ "foundCity": { "army": army } }),
        Order::UpgradeCity { city } => json!({ "upgradeCity": { "city": city } }),
        Order::Research { track } => json!({ "research": { "track": track } }),
        Order::AdvanceAge => json!({ "advanceAge": {} }),
        Order::ProposeTreaty { realm_seat, kind, rounds } => {
            json!({ "proposeTreaty": { "realmSeat": realm_seat, "kind": kind, "rounds": rounds } })
        }
        Order::AnswerTreaty { realm_seat, accept } => {
            json!({ "answerTreaty": { "realmSeat": realm_seat, "accept": accept } })
        }
        Order::DeclareWar { realm_seat } => json!({ "declareWar": { "realmSeat": realm_seat } }),
        Order::RenounceAlliance { realm_seat } => {
            json!({ "renounceAlliance": { "realmSeat": realm_seat } })
        }
        Order::SendTribute { realm_seat, resource, amount } => json!({
            "sendTribute": { "realmSeat": realm_seat, "resource": resource, "amount": amount }
        }),
        Order::Trade { give, get, amount } => {
            json!({ "trade": { "give": give, "get": get, "amount": amount } })
        }
        Order::EndTurn => json!({ "endTurn": {} }),
        Order::Abdicate => json!({ "abdicate": {} }),
    }
}

fn field<T: TryFrom<u64>>(args: &Map<String, Value>, name: &str) -> Result<T, String> {
    let value = args.get(name).ok_or_else(|| format!("missing field '{name}'"))?;
    let n = value.as_u64().ok_or_else(|| format!("field '{name}' must be a whole number"))?;
    T::try_from(n).map_err(|_| format!("field '{name}' is out of range"))
}

fn flag(args: &Map<String, Value>, name: &str) -> Result<bool, String> {
    args.get(name)
        .and_then(Value::as_bool)
        .ok_or_else(|| format!("field '{name}' must be true or false"))
}

/// Parses an `OrderArgs` JSON value.
pub fn from_json(value: &Value) -> Result<Order, String> {
    let object = value.as_object().ok_or("an order must be a JSON object")?;
    let (name, args) = object.iter().next().ok_or("an order must name its variant")?;
    if object.len() != 1 {
        return Err("an order must have exactly one variant".into());
    }
    let empty = Map::new();
    let args = args.as_object().unwrap_or(&empty);
    let realm_seat = || field::<u8>(args, "realmSeat");
    Ok(match name.as_str() {
        "move" => Order::Move { army: field(args, "army")?, to: field(args, "to")?, half: flag(args, "half")? },
        "recruit" => Order::Recruit {
            city: field(args, "city")?,
            unit: field(args, "unit")?,
            count: field(args, "count")?,
        },
        "build" => Order::Build { tile: field(args, "tile")?, what: field(args, "what")? },
        "foundCity" => Order::FoundCity { army: field(args, "army")? },
        "upgradeCity" => Order::UpgradeCity { city: field(args, "city")? },
        "research" => Order::Research { track: field(args, "track")? },
        "advanceAge" => Order::AdvanceAge,
        "proposeTreaty" => Order::ProposeTreaty {
            realm_seat: realm_seat()?,
            kind: field(args, "kind")?,
            rounds: field(args, "rounds")?,
        },
        "answerTreaty" => Order::AnswerTreaty { realm_seat: realm_seat()?, accept: flag(args, "accept")? },
        "declareWar" => Order::DeclareWar { realm_seat: realm_seat()? },
        "renounceAlliance" => Order::RenounceAlliance { realm_seat: realm_seat()? },
        "sendTribute" => Order::SendTribute {
            realm_seat: realm_seat()?,
            resource: field(args, "resource")?,
            amount: field(args, "amount")?,
        },
        "trade" => Order::Trade { give: field(args, "give")?, get: field(args, "get")?, amount: field(args, "amount")? },
        "endTurn" => Order::EndTurn,
        "abdicate" => Order::Abdicate,
        other => return Err(format!("unknown order '{other}'")),
    })
}

pub fn parse(text: &str) -> Result<Order, String> {
    let value: Value = serde_json::from_str(text).map_err(|e| format!("order is not valid JSON: {e}"))?;
    from_json(&value)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub fn every_order() -> Vec<Order> {
        vec![
            Order::Move { army: 1, to: 97, half: true },
            Order::Recruit { city: 2, unit: 1, count: 3 },
            Order::Build { tile: 40, what: 9 },
            Order::FoundCity { army: 3 },
            Order::UpgradeCity { city: 0 },
            Order::Research { track: 3 },
            Order::AdvanceAge,
            Order::ProposeTreaty { realm_seat: 4, kind: 3, rounds: 5 },
            Order::AnswerTreaty { realm_seat: 4, accept: false },
            Order::DeclareWar { realm_seat: 1 },
            Order::RenounceAlliance { realm_seat: 2 },
            Order::SendTribute { realm_seat: 2, resource: 3, amount: 12 },
            Order::Trade { give: 1, get: 0, amount: 4 },
            Order::EndTurn,
            Order::Abdicate,
        ]
    }

    #[test]
    fn orders_round_trip() {
        for order in every_order() {
            let text = to_json(&order).to_string();
            assert_eq!(parse(&text), Ok(order), "{text}");
        }
        assert_eq!(to_json(&Order::Move { army: 1, to: 97, half: false }).to_string(), r#"{"move":{"army":1,"to":97,"half":false}}"#);
    }

    #[test]
    fn bad_orders_are_errors() {
        for text in ["", "[]", "{}", r#"{"move":{}}"#, r#"{"move":{"army":-1,"to":2,"half":false}}"#, r#"{"recruit":{"city":1,"unit":1,"count":900}}"#, r#"{"x":{}}"#] {
            assert!(parse(text).is_err(), "{text}");
        }
    }
}
