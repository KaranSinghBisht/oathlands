//! The pass/fail table of `docs/RULES.md` §15.
use std::fmt::Write;

use serde::Serialize;

use crate::report::Report;

#[derive(Clone, Debug, Serialize)]
pub struct Gate {
    pub name: String,
    pub pass: bool,
    pub detail: String,
}

fn gate(name: &str, pass: bool, detail: String) -> Gate {
    Gate { name: name.to_string(), pass, detail }
}

/// Allowed realm win-rate band for the seat count: the RULES table for 8 and 4, otherwise scaled.
fn realm_band(seats: u8) -> (f64, f64) {
    match seats {
        8 => (0.08, 0.17),
        4 => (0.18, 0.32),
        n => {
            let even = 1.0 / f64::from(n.max(1));
            (even * 0.64, even * 1.36)
        }
    }
}

/// The §15 table over the two standard runs: realm bands and seat spread per run, the rest over both.
pub fn evaluate_balance(eight: &Report, four: &Report, both: &Report) -> Vec<Gate> {
    let per_run = |name: &str, i: usize| {
        let (a, b) = (&evaluate(eight)[i], &evaluate(four)[i]);
        gate(name, a.pass && b.pass, format!("8 realms: {}; 4 realms: {}", a.detail, b.detail))
    };
    let mut gates = vec![per_run("Each realm's win rate", 0), per_run("Each seat position within 4 points of even", 1)];
    for (i, g) in evaluate(both).into_iter().enumerate().skip(2) {
        let (a, b) = (&evaluate(eight)[i], &evaluate(four)[i]);
        let detail = format!("{} over both (8 realms {}, 4 realms {})", g.detail, a.detail, b.detail);
        gates.push(Gate { detail, ..g });
    }
    gates
}

pub fn evaluate(report: &Report) -> Vec<Gate> {
    let (low, high) = realm_band(report.seats);
    let realms: Vec<_> = report.realms.iter().filter(|r| r.matches > 0).collect();
    let worst_realm = realms
        .iter()
        .filter(|r| r.rate < low || r.rate > high)
        .map(|r| format!("{} {:.1}%", r.label, r.rate * 100.0))
        .collect::<Vec<_>>();
    let even = 1.0 / f64::from(report.seats.max(1));
    let seats_off = report
        .positions
        .iter()
        .filter(|r| r.matches > 0 && (r.rate - even).abs() > 0.04)
        .map(|r| format!("{} {:.1}%", r.label, r.rate * 100.0))
        .collect::<Vec<_>>();
    let battle = report.median_first_battle.unwrap_or(f64::INFINITY);
    vec![
        gate(
            "Each realm's win rate",
            worst_realm.is_empty(),
            format!("band {:.0}%–{:.0}%; outside: {}", low * 100.0, high * 100.0, list(&worst_realm)),
        ),
        gate("Each seat position within 4 points of even", seats_off.is_empty(), format!("outside: {}", list(&seats_off))),
        gate(
            "Decided before the final round 15%–45%",
            (0.15..=0.45).contains(&report.decided_early),
            format!("{:.1}%", report.decided_early * 100.0),
        ),
        gate("Median first battle round 5–8", (5.0..=8.0).contains(&battle), format!("{battle:.1}")),
        gate(
            "Median lead changes at least 2",
            report.median_lead_changes >= 2.0,
            format!("{:.1}", report.median_lead_changes),
        ),
        gate(
            "Elimination before round 6 under 5%",
            report.early_elimination < 0.05,
            format!("{:.2}%", report.early_elimination * 100.0),
        ),
        gate("No rule violation, panic or stuck match", report.violations == 0, format!("{}", report.violations)),
    ]
}

fn list(items: &[String]) -> String {
    if items.is_empty() {
        "none".into()
    } else {
        items.join(", ")
    }
}

pub fn markdown(gates: &[Gate]) -> String {
    let mut out = String::from("\n| Gate | Result | Detail |\n|---|---|---|\n");
    for g in gates {
        let _ = writeln!(out, "| {} | {} | {} |", g.name, if g.pass { "pass" } else { "FAIL" }, g.detail);
    }
    out
}
