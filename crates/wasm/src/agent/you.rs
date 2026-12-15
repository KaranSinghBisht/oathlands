//! `you`, `realms`, `offers` and `treaties` of the agent view.
use engine::data::*;
use engine::orders::{army_cap, army_size_cap, city_cap};
use engine::round::upkeep_cost;
use engine::sight::{sees_all_treaties, sees_met_stock};
use engine::*;
use serde_json::{json, Value};

use crate::text;
use crate::world::live_offer;

fn stance(state: &MatchState, a: u8, b: u8) -> u8 {
    state.stances[usize::from(a)][usize::from(b)].kind
}

fn realm_name_or_null(state: &MatchState, seat: u8) -> Value {
    let realm = state.seats[usize::from(seat)].realm;
    if usize::from(realm) < 8 {
        json!(strings::realm_name(realm))
    } else {
        Value::Null
    }
}

fn armies_of(state: &MatchState, seat: u8) -> usize {
    state.armies.iter().filter(|a| a.owner == seat && a.units.iter().any(|&u| u > 0)).count()
}

fn units_of(state: &MatchState, seat: u8) -> u32 {
    state
        .armies
        .iter()
        .filter(|a| a.owner == seat)
        .map(|a| a.units.iter().map(|&u| u32::from(u)).sum::<u32>())
        .sum()
}

pub fn you(state: &MatchState, seat: u8) -> Value {
    let i = usize::from(seat);
    let realm = &state.realms[i];
    let (status, outcome) = super::status(state, seat);
    let ranks = text::ranks(state);
    let income = engine::income(state, seat);
    let upkeep = upkeep_cost(state, seat);
    let net: [i32; 5] = core::array::from_fn(|r| income[r] - upkeep[r] as i32);
    let realm_id = state.seats[i].realm;
    let powers: Vec<&str> = strings::REALM_POWERS.get(usize::from(realm_id)).map_or(Vec::new(), |p| p.to_vec());
    json!({
        "seat": seat,
        "callsign": text::callsign(state, seat),
        "realm": realm_name_or_null(state, seat),
        "status": status,
        "outcome": outcome,
        "age": realm.age,
        "ordersLeft": realm.orders_left,
        "councilLeft": COUNCIL_ACTIONS.saturating_sub(realm.council_used),
        "councilUsed": realm.council_used != 0,
        "diplomacyLeft": realm.diplomacy_left,
        "turnEnded": text::turn_ended(state, seat),
        "stock": text::stock(realm.stock),
        "income": text::signed(net),
        "renown": engine::renown(state, seat),
        "rank": ranks[i],
        "oathsBroken": realm.oaths_broken,
        "shakenRounds": realm.shaken_until.saturating_sub(state.header.round),
        "caps": {
            "cities": format!("{} of {}", text::city_count(state, seat), city_cap(state, seat)),
            "armies": format!("{} of {}", armies_of(state, seat), army_cap(state, seat)),
            "armySize": army_size_cap(state, seat),
        },
        "powers": powers,
    })
}

pub fn realms(state: &MatchState, seat: u8) -> Vec<Value> {
    let ranks = text::ranks(state);
    (0..state.seat_count() as u8)
        .filter(|&s| state.seats[usize::from(s)].kind != EMPTY)
        .map(|s| realm_row(state, seat, s, &ranks))
        .collect()
}

fn realm_row(state: &MatchState, viewer: u8, s: u8, ranks: &[u8; MAX_SEATS]) -> Value {
    let me = s == viewer;
    let entry = &state.stances[usize::from(viewer)][usize::from(s)];
    let met = me || entry.kind != UNMET;
    let mut row = json!({
        "seat": s,
        "callsign": text::callsign(state, s),
        "realm": realm_name_or_null(state, s),
        "isYou": me,
        "met": met,
        "stance": if me { Value::Null } else { json!(text::stance_id(entry.kind)) },
        "treatyEndsRound": if me || entry.ends_round == 0 { Value::Null } else { json!(entry.ends_round) },
        "renown": engine::renown(state, s),
        "rank": ranks[usize::from(s)],
        "age": state.realms[usize::from(s)].age,
        "cities": text::city_count(state, s),
        "oathsBroken": state.realms[usize::from(s)].oaths_broken,
        // The match is over, not this seat: Byte settles a roster row once it reads `finished`.
        "finished": state.header.phase == FINISHED,
        "turnEnded": text::turn_ended(state, s),
        "team": text::seat_or_null(state.seats[usize::from(s)].team),
        "steward": text::stewarded(state, s),
    });
    if !me && sees_met_stock(state, viewer, s) {
        row["stock"] = text::stock(state.realms[usize::from(s)].stock);
        row["armyUnits"] = json!(units_of(state, s));
    }
    row
}

pub fn offers(state: &MatchState, seat: u8) -> Vec<Value> {
    let all = sees_all_treaties(state, seat);
    let n = state.seat_count();
    let mut out = Vec::new();
    for from in 0..n {
        for to in 0..n {
            let mine = from == usize::from(seat) || to == usize::from(seat);
            let Some(s) = live_offer(state, from, to).filter(|_| mine || all) else {
                continue;
            };
            out.push(json!({
                "from": text::realm_of(state, from as u8),
                "to": text::realm_of(state, to as u8),
                "kind": text::stance_id(s.offer_kind),
                "rounds": s.offer_rounds,
                "expiresRound": s.offer_expires_round,
            }));
        }
    }
    out
}

/// Sworn treaties and wars among realms the seat has met (all of them for Morrowveil or the Library).
pub fn treaties(state: &MatchState, seat: u8) -> Vec<Value> {
    let all = sees_all_treaties(state, seat);
    let known = |s: u8| s == seat || stance(state, seat, s) != UNMET;
    let n = state.seat_count() as u8;
    let mut out = Vec::new();
    for a in 0..n {
        for b in a + 1..n {
            let entry = &state.stances[usize::from(a)][usize::from(b)];
            let visible = all || (known(a) && known(b));
            if visible && matches!(entry.kind, AT_WAR | TRUCE | ALLIANCE) {
                let ends = if entry.ends_round == 0 { Value::Null } else { json!(entry.ends_round) };
                out.push(json!({
                    "a": text::realm_of(state, a),
                    "b": text::realm_of(state, b),
                    "stance": text::stance_id(entry.kind),
                    "endsRound": ends,
                }));
            }
        }
    }
    out
}

pub fn free_realms(state: &MatchState) -> Vec<&'static str> {
    (0..8u8)
        .filter(|&r| !state.seats[..state.seat_count()].iter().any(|s| s.realm == r))
        .map(strings::realm_name)
        .collect()
}
