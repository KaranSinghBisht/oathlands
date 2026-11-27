//! The replay log. Every relay transaction that changes a match carries one memo describing exactly what its
//! program instructions did, in order: `oath1:` followed by unpadded base64url of a small binary payload.
//!
//! Payload: `nonce: u32 LE`, then operations. Each operation is a tag byte and its fields:
//! `0` create (7 config bytes, creator 32), `1` join (authority 32, length, callsign), `2` pick (seat, realm),
//! `3` start, `4` generate (max steps, seed 32), `5` order (seat, flags, order, then length and `why` when flag 2 is
//! set), `6` advance, `7` stewarded orders (seat, count, orders), `8` create under a rules version (7 config bytes,
//! creator 32, version). A `0` create was recorded under rules version 1. Order flags: 1 steward, 2 why, 4 why dropped.
//! An order is its `OrderArgs` Borsh encoding: variant index, then the fields little-endian.
use engine::{Config, Order};
use serde_json::{json, Value};

use crate::orders;

pub const PREFIX: &str = "oath1:";
const MAX_WHY: usize = 140;
const STEWARD: u8 = 1;
const HAS_WHY: u8 = 2;
const WHY_DROPPED: u8 = 4;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Step {
    /// `rules` is the engine's `RULES_VERSION` the match was created under.
    Create { cfg: Config, creator: [u8; 32], rules: u8 },
    Join { authority: [u8; 32], callsign: Vec<u8> },
    Pick { seat: u8, realm: u8 },
    Start,
    Generate { max_steps: u8, seed: [u8; 32] },
    Order { seat: u8, steward: bool, order: Order, why: Option<String>, why_dropped: bool },
    Advance,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Memo {
    pub nonce: u32,
    pub steps: Vec<Step>,
}

// ---- base64url without padding ----

const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

fn base64_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = chunk.iter().enumerate().fold(0u32, |n, (i, &b)| n | u32::from(b) << (16 - 8 * i));
        for i in 0..=chunk.len() {
            out.push(char::from(ALPHABET[(n >> (18 - 6 * i) & 63) as usize]));
        }
    }
    out
}

fn base64_decode(text: &str) -> Result<Vec<u8>, String> {
    let digits = text
        .bytes()
        .map(|c| ALPHABET.iter().position(|&a| a == c).map(|i| i as u32))
        .collect::<Option<Vec<u32>>>()
        .ok_or("the memo is not base64url")?;
    if digits.len() % 4 == 1 {
        return Err("the memo has a truncated base64url group".into());
    }
    let mut out = Vec::with_capacity(digits.len() * 3 / 4);
    for group in digits.chunks(4) {
        let n = group.iter().enumerate().fold(0u32, |n, (i, &d)| n | d << (18 - 6 * i));
        let bytes = group.len() - 1;
        if n << (8 * bytes) & 0xFF_FFFF != 0 {
            return Err("the memo has stray base64url bits".into());
        }
        out.extend((0..bytes).map(|i| (n >> (16 - 8 * i)) as u8));
    }
    Ok(out)
}

// ---- binary ----

fn order_bytes(order: &Order, out: &mut Vec<u8>) {
    let (variant, fields): (u8, Vec<u8>) = match *order {
        Order::Move { army, to, half } => (0, [&[army][..], &to.to_le_bytes(), &[u8::from(half)]].concat()),
        Order::Recruit { city, unit, count } => (1, vec![city, unit, count]),
        Order::Build { tile, what } => (2, [&tile.to_le_bytes()[..], &[what]].concat()),
        Order::FoundCity { army } => (3, vec![army]),
        Order::UpgradeCity { city } => (4, vec![city]),
        Order::Research { track } => (5, vec![track]),
        Order::AdvanceAge => (6, vec![]),
        Order::ProposeTreaty { realm_seat, kind, rounds } => (7, vec![realm_seat, kind, rounds]),
        Order::AnswerTreaty { realm_seat, accept } => (8, vec![realm_seat, u8::from(accept)]),
        Order::DeclareWar { realm_seat } => (9, vec![realm_seat]),
        Order::RenounceAlliance { realm_seat } => (10, vec![realm_seat]),
        Order::SendTribute { realm_seat, resource, amount } => {
            (11, [&[realm_seat, resource][..], &amount.to_le_bytes()].concat())
        }
        Order::Trade { give, get, amount } => (12, [&[give, get][..], &amount.to_le_bytes()].concat()),
        Order::EndTurn => (13, vec![]),
        Order::Abdicate => (14, vec![]),
    };
    out.push(variant);
    out.extend(fields);
}

fn cfg_bytes(c: &Config) -> [u8; 7] {
    [c.mode, c.team_size, c.seats_total, c.agents_required, u8::from(c.bots_fill), c.map_size, c.rounds_total]
}

fn step_bytes(step: &Step, out: &mut Vec<u8>) {
    match step {
        Step::Create { cfg, creator, rules } => {
            out.push(if *rules == 1 { 0 } else { 8 });
            out.extend(cfg_bytes(cfg));
            out.extend(creator);
            if *rules != 1 {
                out.push(*rules);
            }
        }
        Step::Join { authority, callsign } => {
            out.push(1);
            out.extend(authority);
            out.push(callsign.len() as u8);
            out.extend(callsign);
        }
        Step::Pick { seat, realm } => out.extend([2, *seat, *realm]),
        Step::Start => out.push(3),
        Step::Generate { max_steps, seed } => {
            out.extend([4, *max_steps]);
            out.extend(seed);
        }
        Step::Order { seat, steward, order, why, why_dropped } => {
            let flag = |on: bool, bit: u8| if on { bit } else { 0 };
            let flags = flag(*steward, STEWARD) | flag(why.is_some(), HAS_WHY) | flag(*why_dropped, WHY_DROPPED);
            out.extend([5, *seat, flags]);
            order_bytes(order, out);
            if let Some(why) = why {
                out.push(why.len() as u8);
                out.extend(why.as_bytes());
            }
        }
        Step::Advance => out.push(6),
    }
}

/// A run of stewarded orders for one seat with no reason text, as consecutive steps.
fn steward_run(steps: &[Step]) -> Option<(u8, usize)> {
    let plain = |step: &Step| match step {
        Step::Order { seat, steward: true, why: None, why_dropped: false, .. } => Some(*seat),
        _ => None,
    };
    let seat = plain(steps.first()?)?;
    let len = steps.iter().take(255).take_while(|s| plain(s) == Some(seat)).count();
    (len > 1).then_some((seat, len))
}

fn validate(step: &Step) -> Result<(), String> {
    match step {
        Step::Join { callsign, .. } if callsign.len() > 255 => Err("a callsign in the memo is too long".into()),
        Step::Order { why: Some(why), .. } if why.len() > MAX_WHY => {
            Err(format!("a reason in the memo is longer than {MAX_WHY} bytes"))
        }
        _ => Ok(()),
    }
}

pub fn encode(memo: &Memo) -> Result<String, String> {
    let mut out = memo.nonce.to_le_bytes().to_vec();
    let mut rest = &memo.steps[..];
    while let Some(step) = rest.first() {
        validate(step)?;
        if let Some((seat, len)) = steward_run(rest) {
            out.extend([7, seat, len as u8]);
            for step in &rest[..len] {
                if let Step::Order { order, .. } = step {
                    order_bytes(order, &mut out);
                }
            }
            rest = &rest[len..];
        } else {
            step_bytes(step, &mut out);
            rest = &rest[1..];
        }
    }
    Ok(format!("{PREFIX}{}", base64_encode(&out)))
}

struct Reader<'a> {
    bytes: &'a [u8],
}

impl Reader<'_> {
    fn take(&mut self, n: usize) -> Result<&[u8], String> {
        if self.bytes.len() < n {
            return Err("the memo ends early".into());
        }
        let (head, tail) = self.bytes.split_at(n);
        self.bytes = tail;
        Ok(head)
    }

    fn u8(&mut self) -> Result<u8, String> {
        Ok(self.take(1)?[0])
    }

    fn u16(&mut self) -> Result<u16, String> {
        let b = self.take(2)?;
        Ok(u16::from_le_bytes([b[0], b[1]]))
    }

    fn flag(&mut self) -> Result<bool, String> {
        match self.u8()? {
            0 => Ok(false),
            1 => Ok(true),
            _ => Err("the memo has an invalid true/false byte".into()),
        }
    }

    fn key(&mut self) -> Result<[u8; 32], String> {
        let mut key = [0; 32];
        key.copy_from_slice(self.take(32)?);
        Ok(key)
    }

    fn order(&mut self) -> Result<Order, String> {
        Ok(match self.u8()? {
            0 => Order::Move { army: self.u8()?, to: self.u16()?, half: self.flag()? },
            1 => Order::Recruit { city: self.u8()?, unit: self.u8()?, count: self.u8()? },
            2 => Order::Build { tile: self.u16()?, what: self.u8()? },
            3 => Order::FoundCity { army: self.u8()? },
            4 => Order::UpgradeCity { city: self.u8()? },
            5 => Order::Research { track: self.u8()? },
            6 => Order::AdvanceAge,
            7 => Order::ProposeTreaty { realm_seat: self.u8()?, kind: self.u8()?, rounds: self.u8()? },
            8 => Order::AnswerTreaty { realm_seat: self.u8()?, accept: self.flag()? },
            9 => Order::DeclareWar { realm_seat: self.u8()? },
            10 => Order::RenounceAlliance { realm_seat: self.u8()? },
            11 => Order::SendTribute { realm_seat: self.u8()?, resource: self.u8()?, amount: self.u16()? },
            12 => Order::Trade { give: self.u8()?, get: self.u8()?, amount: self.u16()? },
            13 => Order::EndTurn,
            14 => Order::Abdicate,
            other => return Err(format!("the memo has an unknown order variant {other}")),
        })
    }

    fn cfg(&mut self) -> Result<Config, String> {
        let b = self.take(7)?;
        if b[4] > 1 {
            return Err("the memo has an invalid bots flag".into());
        }
        Ok(Config {
            mode: b[0],
            team_size: b[1],
            seats_total: b[2],
            agents_required: b[3],
            bots_fill: b[4] == 1,
            map_size: b[5],
            rounds_total: b[6],
        })
    }

    fn ordered(&mut self) -> Result<Step, String> {
        let seat = self.u8()?;
        let flags = self.u8()?;
        if flags & !(STEWARD | HAS_WHY | WHY_DROPPED) != 0 {
            return Err("the memo has unknown order flags".into());
        }
        let order = self.order()?;
        let why = if flags & HAS_WHY != 0 {
            let len = usize::from(self.u8()?);
            if len > MAX_WHY {
                return Err(format!("a reason in the memo is longer than {MAX_WHY} bytes"));
            }
            let text = std::str::from_utf8(self.take(len)?).map_err(|_| "a reason in the memo is not UTF-8")?;
            Some(text.to_string())
        } else {
            None
        };
        Ok(Step::Order { seat, steward: flags & STEWARD != 0, order, why, why_dropped: flags & WHY_DROPPED != 0 })
    }

    fn steps(&mut self, out: &mut Vec<Step>) -> Result<(), String> {
        match self.u8()? {
            0 => out.push(Step::Create { cfg: self.cfg()?, creator: self.key()?, rules: 1 }),
            8 => {
                let (cfg, creator) = (self.cfg()?, self.key()?);
                let rules = self.u8()?;
                if rules < 2 {
                    return Err("the memo has an invalid rules version".into());
                }
                out.push(Step::Create { cfg, creator, rules });
            }
            1 => {
                let authority = self.key()?;
                let len = usize::from(self.u8()?);
                out.push(Step::Join { authority, callsign: self.take(len)?.to_vec() });
            }
            2 => out.push(Step::Pick { seat: self.u8()?, realm: self.u8()? }),
            3 => out.push(Step::Start),
            4 => out.push(Step::Generate { max_steps: self.u8()?, seed: self.key()? }),
            5 => out.push(self.ordered()?),
            6 => out.push(Step::Advance),
            7 => {
                let seat = self.u8()?;
                for _ in 0..self.u8()? {
                    let order = self.order()?;
                    out.push(Step::Order { seat, steward: true, order, why: None, why_dropped: false });
                }
            }
            other => return Err(format!("the memo has an unknown operation {other}")),
        }
        Ok(())
    }
}

pub fn decode(text: &str) -> Result<Memo, String> {
    let body = text.strip_prefix(PREFIX).ok_or("the memo is not an Oathlands log entry")?;
    let bytes = base64_decode(body)?;
    let mut reader = Reader { bytes: &bytes };
    let nonce = u32::from_le_bytes(reader.take(4)?.try_into().map_err(|_| "the memo ends early")?);
    let mut steps = Vec::new();
    while !reader.bytes.is_empty() {
        reader.steps(&mut steps)?;
    }
    if steps.is_empty() {
        return Err("the memo describes no instruction".into());
    }
    Ok(Memo { nonce, steps })
}

// ---- JSON (the relay builds memos from this, and the page reads decoded memos in it) ----

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn unhex(value: Option<&Value>, name: &str) -> Result<[u8; 32], String> {
    let text = value.and_then(Value::as_str).ok_or_else(|| format!("'{name}' must be 64 hex digits"))?;
    if text.len() != 64 || !text.is_ascii() {
        return Err(format!("'{name}' must be 64 hex digits"));
    }
    let mut out = [0; 32];
    for (i, byte) in out.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&text[2 * i..2 * i + 2], 16).map_err(|_| format!("'{name}' must be hex"))?;
    }
    Ok(out)
}

fn small(value: &Value, name: &str) -> Result<u8, String> {
    let n = value.get(name).and_then(Value::as_u64).ok_or_else(|| format!("'{name}' must be a whole number"))?;
    u8::try_from(n).map_err(|_| format!("'{name}' is out of range"))
}

fn cfg_json(cfg: &Config) -> Value {
    json!({
        "mode": cfg.mode, "team_size": cfg.team_size, "seats_total": cfg.seats_total,
        "agents_required": cfg.agents_required, "bots_fill": cfg.bots_fill, "map_size": cfg.map_size,
        "rounds_total": cfg.rounds_total,
    })
}

fn cfg_from(v: &Value) -> Result<Config, String> {
    Ok(Config {
        mode: small(v, "mode")?,
        team_size: small(v, "team_size")?,
        seats_total: small(v, "seats_total")?,
        agents_required: small(v, "agents_required")?,
        bots_fill: v.get("bots_fill").and_then(Value::as_bool).ok_or("'bots_fill' must be true or false")?,
        map_size: small(v, "map_size")?,
        rounds_total: small(v, "rounds_total")?,
    })
}

pub fn step_json(step: &Step) -> Value {
    match step {
        Step::Create { cfg, creator, rules } => json!({
            "create": { "cfg": cfg_json(cfg), "creator": hex(creator), "rulesVersion": rules }
        }),
        Step::Join { authority, callsign } => json!({
            "join": { "authority": hex(authority), "callsign": String::from_utf8_lossy(callsign) }
        }),
        Step::Pick { seat, realm } => json!({ "pick": { "seat": seat, "realm": realm } }),
        Step::Start => json!({ "start": {} }),
        Step::Generate { max_steps, seed } => json!({ "generate": { "maxSteps": max_steps, "seed": hex(seed) } }),
        Step::Order { seat, steward, order, why, why_dropped } => json!({ "order": {
            "seat": seat, "steward": steward, "order": orders::to_json(order), "why": why, "whyDropped": why_dropped,
        } }),
        Step::Advance => json!({ "advance": {} }),
    }
}

fn step_from(value: &Value) -> Result<Step, String> {
    let object = value.as_object().filter(|o| o.len() == 1).ok_or("a step must have exactly one kind")?;
    let (name, v) = object.iter().next().ok_or("a step must name its kind")?;
    Ok(match name.as_str() {
        "create" => Step::Create {
            cfg: cfg_from(v.get("cfg").ok_or("'cfg' is missing")?)?,
            creator: unhex(v.get("creator"), "creator")?,
            rules: if v.get("rulesVersion").is_some() { small(v, "rulesVersion")?.max(1) } else { 1 },
        },
        "join" => Step::Join {
            authority: unhex(v.get("authority"), "authority")?,
            callsign: v.get("callsign").and_then(Value::as_str).ok_or("'callsign' must be text")?.into(),
        },
        "pick" => Step::Pick { seat: small(v, "seat")?, realm: small(v, "realm")? },
        "start" => Step::Start,
        "generate" => Step::Generate { max_steps: small(v, "maxSteps")?, seed: unhex(v.get("seed"), "seed")? },
        "order" => Step::Order {
            seat: small(v, "seat")?,
            steward: v.get("steward").and_then(Value::as_bool).unwrap_or(false),
            order: orders::from_json(v.get("order").ok_or("'order' is missing")?)?,
            why: v.get("why").and_then(Value::as_str).map(str::to_string),
            why_dropped: v.get("whyDropped").and_then(Value::as_bool).unwrap_or(false),
        },
        "advance" => Step::Advance,
        other => return Err(format!("unknown step '{other}'")),
    })
}

/// `{"nonce": n, "steps": [...]}` to a memo string.
pub fn encode_json(text: &str) -> Result<String, String> {
    let v: Value = serde_json::from_str(text).map_err(|e| format!("memo steps are not valid JSON: {e}"))?;
    let nonce = v.get("nonce").and_then(Value::as_u64).unwrap_or(0);
    let nonce = u32::try_from(nonce).map_err(|_| "the nonce is out of range")?;
    let steps = v.get("steps").and_then(Value::as_array).ok_or("'steps' must be a list")?;
    let steps = steps.iter().map(step_from).collect::<Result<Vec<_>, _>>()?;
    if steps.is_empty() {
        return Err("a memo needs at least one step".into());
    }
    encode(&Memo { nonce, steps })
}

/// A memo string to `{"nonce": n, "steps": [...]}`, or `{"error": "…"}`.
pub fn decode_json(text: &str) -> String {
    match decode(text) {
        Ok(memo) => json!({ "nonce": memo.nonce, "steps": memo.steps.iter().map(step_json).collect::<Vec<_>>() }),
        Err(message) => json!({ "error": message }),
    }
    .to_string()
}

#[cfg(test)]
#[path = "memo_tests.rs"]
mod tests;
