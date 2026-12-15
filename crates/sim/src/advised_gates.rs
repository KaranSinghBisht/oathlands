//! `sim --adviser --gates`: per-realm floors for the adviser-led seat. The worst realm must pass, not the mean.
use std::fmt::Write;

use crate::advised::Row;
use crate::advised_log::SeatLog;

/// Floors, per realm as seat 0.
const ONE_CITY_MAX: f64 = 5.0;
const IDLE_MEAN_MAX: f64 = 0.5;
const IDLE_TAIL_SHARE_MAX: f64 = 3.0;
/// Rounds with no map-visible order that no match may reach: "standing still for seven rounds".
const IDLE_NEVER: u8 = 7;

pub struct Gate {
    pub name: String,
    pub pass: bool,
    pub detail: String,
}

fn per_realm(rows: &[Row], realm: u32) -> (Vec<&SeatLog>, Vec<&SeatLog>) {
    let pick: Vec<&Row> = rows.iter().filter(|r| r.index % 8 == realm).collect();
    (pick.iter().map(|r| &r.advised).collect(), pick.iter().map(|r| &r.house).collect())
}

fn mean(logs: &[&SeatLog], f: impl Fn(&SeatLog) -> f64) -> f64 {
    logs.iter().map(|l| f(l)).sum::<f64>() / logs.len().max(1) as f64
}

fn worst(rows: &[Row], name: &str, limit: f64, value: impl Fn(&[&SeatLog], &[&SeatLog]) -> f64) -> Gate {
    let (realm, v) = (0..8u32)
        .map(|r| {
            let (a, h) = per_realm(rows, r);
            (r, value(&a, &h))
        })
        .max_by(|x, y| x.1.total_cmp(&y.1))
        .unwrap_or((0, 0.0));
    let realm = strings::realm_name(realm as u8);
    Gate { name: name.into(), pass: v <= limit, detail: format!("worst {realm} {v:.2} (limit {limit})") }
}

pub fn evaluate(rows: &[Row]) -> Vec<Gate> {
    let share = |logs: &[&SeatLog], f: &dyn Fn(&SeatLog) -> bool| 100.0 * logs.iter().filter(|l| f(l)).count() as f64 / logs.len().max(1) as f64;
    let longest = rows.iter().map(|r| r.advised.idle_rounds).max().unwrap_or(0);
    vec![
        worst(rows, "Ends with one city, % per realm", ONE_CITY_MAX, |a, _| share(a, &|l| l.cities <= 1)),
        worst(rows, "Rounds with no map-visible order, mean per realm", IDLE_MEAN_MAX, |a, _| mean(a, |l| f64::from(l.idle_rounds))),
        worst(rows, "Matches with 3+ such rounds, % per realm", IDLE_TAIL_SHARE_MAX, |a, _| share(a, &|l| l.idle_rounds >= 3)),
        worst(rows, "Rank minus a house bot's in the same realm", 0.0, |a, h| mean(a, |l| f64::from(l.rank)) - mean(h, |l| f64::from(l.rank))),
        Gate {
            name: format!("No match with {IDLE_NEVER}+ rounds with no map-visible order"),
            pass: longest < IDLE_NEVER,
            detail: format!("longest {longest}"),
        },
    ]
}

pub fn markdown(gates: &[Gate]) -> String {
    let mut out = String::from("\n| Adviser gate | Result | Detail |\n|---|---|---|\n");
    for g in gates {
        let _ = writeln!(out, "| {} | {} | {} |", g.name, if g.pass { "pass" } else { "FAIL" }, g.detail);
    }
    out
}
