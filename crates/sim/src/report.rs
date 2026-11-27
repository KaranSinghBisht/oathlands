//! Aggregates match results into the balance report (markdown and JSON).
use std::fmt::Write;

use engine::victory::{CONQUEST, DOMINION, RENOWN};
use serde::Serialize;

use crate::runner::MatchResult;
use crate::watch::Watch;

#[derive(Clone, Debug, Default, Serialize)]
pub struct Rate {
    pub label: String,
    pub matches: u32,
    pub wins: u32,
    pub rate: f64,
    pub mean_renown: f64,
    pub mean_techs: f64,
    pub mean_age: f64,
    pub mean_tiles: f64,
    pub mean_cities: f64,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Report {
    pub matches: u32,
    pub seats: u8,
    pub mode: String,
    pub rounds: u8,
    pub realms: Vec<Rate>,
    pub positions: Vec<Rate>,
    pub temperaments: Vec<Rate>,
    pub decided_early: f64,
    pub conquest: f64,
    pub dominion: f64,
    pub renown: f64,
    pub median_first_battle: Option<f64>,
    pub median_first_contact: Option<f64>,
    pub median_second_city: Option<f64>,
    pub median_age2: Option<f64>,
    pub median_age3: Option<f64>,
    pub median_lead_changes: f64,
    pub early_elimination: f64,
    pub mean_battles: f64,
    pub mean_captures: f64,
    pub mean_wars: f64,
    /// Share of matches whose land leader reached 25/30/35/40/45% before the final round.
    pub dominion_reach: Vec<(u8, f64)>,
    pub watch: Watch,
    pub rejected_orders: u32,
    pub panics: u32,
    pub unfinished: u32,
    pub violations: u32,
}

pub fn median(mut values: Vec<f64>) -> Option<f64> {
    if values.is_empty() {
        return None;
    }
    values.sort_by(|a, b| a.total_cmp(b));
    let mid = values.len() / 2;
    Some(if values.len() % 2 == 0 { (values[mid - 1] + values[mid]) / 2.0 } else { values[mid] })
}

fn mean(results: &[MatchResult], get: impl Fn(&MatchResult) -> u32) -> f64 {
    results.iter().map(|r| f64::from(get(r))).sum::<f64>() / results.len().max(1) as f64
}

pub fn share(results: &[MatchResult], test: impl Fn(&MatchResult) -> bool) -> f64 {
    let n = results.len().max(1) as f64;
    results.iter().filter(|r| test(r)).count() as f64 / n
}

fn rates<K: Fn(&crate::runner::SeatResult) -> usize>(
    results: &[MatchResult],
    labels: &[String],
    key: K,
) -> Vec<Rate> {
    let mut out: Vec<Rate> = labels.iter().map(|l| Rate { label: l.clone(), ..Default::default() }).collect();
    let mut renown = vec![0f64; labels.len()];
    let mut parts = vec![[0f64; 4]; labels.len()];
    for seat in results.iter().flat_map(|r| r.seats.iter()) {
        let Some(rate) = out.get_mut(key(seat)) else { continue };
        rate.matches += 1;
        rate.wins += u32::from(seat.won);
        renown[key(seat)] += f64::from(seat.renown);
        let p = &mut parts[key(seat)];
        p[0] += f64::from(seat.techs);
        p[1] += f64::from(seat.age);
        p[2] += f64::from(seat.tiles);
        p[3] += f64::from(seat.cities);
    }
    for ((rate, total), p) in out.iter_mut().zip(renown).zip(parts) {
        let n = f64::from(rate.matches.max(1));
        rate.rate = f64::from(rate.wins) / n;
        rate.mean_renown = total / n;
        rate.mean_techs = p[0] / n;
        rate.mean_age = p[1] / n;
        rate.mean_tiles = p[2] / n;
        rate.mean_cities = p[3] / n;
    }
    out
}

fn seat_medians(results: &[MatchResult], get: impl Fn(&crate::runner::SeatResult) -> Option<u8>) -> Option<f64> {
    median(results.iter().flat_map(|r| r.seats.iter()).filter_map(|s| get(s).map(f64::from)).collect())
}

pub fn build(results: &[MatchResult], seats: u8, mode: &str, rounds: u8) -> Report {
    let realm_labels: Vec<String> = strings::REALM_NAMES.iter().map(|s| s.to_string()).collect();
    let seat_labels: Vec<String> = (0..seats).map(|s| format!("seat {s}")).collect();
    let temper_labels: Vec<String> = strings::TEMPERAMENT_IDS.iter().map(|s| s.to_string()).collect();
    let rejected: u32 = results.iter().map(|r| r.rejected).sum();
    let panics = results.iter().filter(|r| r.panicked).count() as u32;
    let unfinished = results.iter().filter(|r| r.unfinished).count() as u32;
    Report {
        matches: results.len() as u32,
        seats,
        mode: mode.to_string(),
        rounds,
        realms: rates(results, &realm_labels, |s| usize::from(s.realm)),
        positions: rates(results, &seat_labels, |s| usize::from(s.seat)),
        temperaments: rates(results, &temper_labels, |s| usize::from(s.temper)),
        decided_early: share(results, MatchResult::decided_early),
        conquest: share(results, |r| r.victory_kind == CONQUEST),
        dominion: share(results, |r| r.victory_kind == DOMINION),
        renown: share(results, |r| r.victory_kind == RENOWN),
        median_first_battle: median(results.iter().filter_map(|r| r.first_battle.map(f64::from)).collect()),
        median_first_contact: median(results.iter().filter_map(|r| r.first_contact.map(f64::from)).collect()),
        median_second_city: seat_medians(results, |s| s.second_city),
        median_age2: seat_medians(results, |s| s.age2),
        median_age3: seat_medians(results, |s| s.age3),
        median_lead_changes: median(results.iter().map(|r| f64::from(r.lead_changes)).collect()).unwrap_or(0.0),
        early_elimination: share(results, MatchResult::early_elimination),
        mean_battles: mean(results, |r| r.battles),
        mean_captures: mean(results, |r| r.captures),
        mean_wars: mean(results, |r| r.wars),
        watch: crate::watch::build(results),
        dominion_reach: [25u8, 30, 35, 40, 45]
            .iter()
            .map(|&t| (t, share(results, |r| r.land_peaks.iter().take(usize::from(r.rounds_total.saturating_sub(1))).any(|&p| p >= t))))
            .collect(),
        rejected_orders: rejected,
        panics,
        unfinished,
        violations: rejected + panics + unfinished,
    }
}

pub fn pct(x: f64) -> String {
    format!("{:.1}%", x * 100.0)
}

fn opt(x: Option<f64>) -> String {
    x.map_or("never".into(), |v| format!("{v:.1}"))
}

fn table(out: &mut String, title: &str, rows: &[Rate]) {
    let _ = writeln!(
        out,
        "\n| {title} | Matches | Wins | Win rate | Mean final Renown | Techs | Age | Tiles | Cities |\n|---|---:|---:|---:|---:|---:|---:|---:|---:|"
    );
    for r in rows.iter().filter(|r| r.matches > 0) {
        let _ = writeln!(
            out,
            "| {} | {} | {} | {} | {:.1} | {:.1} | {:.2} | {:.1} | {:.1} |",
            r.label, r.matches, r.wins, pct(r.rate), r.mean_renown, r.mean_techs, r.mean_age, r.mean_tiles, r.mean_cities
        );
    }
}

pub fn markdown(report: &Report) -> String {
    let mut out = String::new();
    let _ = writeln!(
        out,
        "## Balance run: {} matches, {} seats, {}, {} rounds",
        report.matches, report.seats, report.mode, report.rounds
    );
    table(&mut out, "Realm", &report.realms);
    table(&mut out, "Seat", &report.positions);
    table(&mut out, "Temperament", &report.temperaments);
    let rows = [
        ("Decided before the final round", pct(report.decided_early)),
        ("Won by conquest", pct(report.conquest)),
        ("Won by dominion", pct(report.dominion)),
        ("Won on Renown", pct(report.renown)),
        ("Median round of first battle", opt(report.median_first_battle)),
        ("Median round of first contact", opt(report.median_first_contact)),
        ("Median round of second city", opt(report.median_second_city)),
        ("Median round of Age II", opt(report.median_age2)),
        ("Median round of Age III", opt(report.median_age3)),
        ("Median lead changes", format!("{:.1}", report.median_lead_changes)),
        ("Matches with an elimination before round 6", pct(report.early_elimination)),
        ("Mean battles per match", format!("{:.1}", report.mean_battles)),
        ("Mean cities captured per match", format!("{:.2}", report.mean_captures)),
        ("Mean war declarations per match", format!("{:.1}", report.mean_wars)),
        ("Land leader reaches 25/30/35/40/45% before the last round", report.dominion_reach.iter().map(|(_, s)| pct(*s)).collect::<Vec<_>>().join(" / ")),
        ("Rejected orders", report.rejected_orders.to_string()),
        ("Panics", report.panics.to_string()),
        ("Unfinished matches", report.unfinished.to_string()),
    ];
    let _ = writeln!(out, "\n| Measure | Value |\n|---|---:|");
    for (k, v) in rows {
        let _ = writeln!(out, "| {k} | {v} |");
    }
    crate::watch::markdown(&mut out, &report.watch);
    out
}
