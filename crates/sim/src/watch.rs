//! Watchability: how much happens in a match that a spectator would see.
use std::fmt::Write;

use serde::Serialize;

use crate::report::{median, pct, share};
use crate::runner::MatchResult;
use crate::tracker::MID_GAME;

#[derive(Clone, Debug, Default, Serialize)]
pub struct Watch {
    pub median_first_war: Option<f64>,
    pub median_first_capture: Option<f64>,
    pub median_battles: f64,
    pub with_capture: f64,
    pub with_capital_fall: f64,
    pub with_elimination: f64,
    pub mean_eliminations: f64,
    pub with_oath_broken: f64,
    pub mean_wars: f64,
    pub mean_pillages: f64,
    pub mean_treaties: f64,
    pub median_alliances: f64,
    pub mean_alliances: f64,
    pub median_truces: f64,
    pub median_war_pairs: f64,
    pub median_most_alliances: f64,
    pub median_length: f64,
    /// Living realms at war in at least 3 mid-game rounds, and the same among realms not last at the end.
    pub rival_share: f64,
    pub rival_share_contenders: f64,
    pub betrayal_chances: f64,
    pub betrayals_when_chance: f64,
    pub betrayer_won: f64,
}

fn per_round(results: &[MatchResult], get: impl Fn(&MatchResult) -> &Vec<u8>) -> Vec<f64> {
    results.iter().flat_map(|r| get(r).iter().map(|&v| f64::from(v))).collect()
}

fn values(results: &[MatchResult], get: impl Fn(&MatchResult) -> u32) -> Vec<f64> {
    results.iter().map(|r| f64::from(get(r))).collect()
}

fn mean(v: &[f64]) -> f64 {
    v.iter().sum::<f64>() / v.len().max(1) as f64
}

/// Share of living mid-game realms that spent 3+ mid-game rounds at war; `contenders` skips the last-placed.
fn rivals(results: &[MatchResult], contenders: bool) -> f64 {
    let mid_end = *MID_GAME.end();
    let (mut yes, mut all) = (0u32, 0u32);
    for r in results {
        let last = r.seats.iter().min_by_key(|s| s.renown).map(|s| s.seat);
        for s in &r.seats {
            let alive_mid = s.eliminated.is_none_or(|e| e > mid_end);
            if !alive_mid || (contenders && Some(s.seat) == last) {
                continue;
            }
            all += 1;
            yes += u32::from(s.war_rounds >= 3);
        }
    }
    f64::from(yes) / f64::from(all.max(1))
}

pub fn build(results: &[MatchResult]) -> Watch {
    let chances: Vec<&MatchResult> = results.iter().filter(|r| r.betrayal_chance).collect();
    let betrayed: Vec<&MatchResult> = results.iter().filter(|r| r.betrayals > 0).collect();
    let won = betrayed
        .iter()
        .filter(|r| r.betrayer.is_some_and(|b| r.seats.get(usize::from(b)).is_some_and(|s| s.won)))
        .count();
    Watch {
        median_first_war: median(results.iter().filter_map(|r| r.first_war.map(f64::from)).collect()),
        median_first_capture: median(results.iter().filter_map(|r| r.first_capture.map(f64::from)).collect()),
        median_battles: median(values(results, |r| r.battles)).unwrap_or(0.0),
        with_capture: share(results, |r| r.captures > 0),
        with_capital_fall: share(results, |r| r.capital_falls > 0),
        with_elimination: share(results, |r| r.eliminations > 0),
        mean_eliminations: mean(&values(results, |r| r.eliminations)),
        with_oath_broken: share(results, |r| r.oaths_broken > 0),
        mean_wars: mean(&values(results, |r| r.wars)),
        mean_pillages: mean(&values(results, |r| r.pillages)),
        mean_treaties: mean(&values(results, |r| r.treaties)),
        median_alliances: median(per_round(results, |r| &r.alliances)).unwrap_or(0.0),
        mean_alliances: mean(&per_round(results, |r| &r.alliances)),
        median_truces: median(per_round(results, |r| &r.truces)).unwrap_or(0.0),
        median_war_pairs: median(per_round(results, |r| &r.war_pairs)).unwrap_or(0.0),
        median_most_alliances: median(values(results, |r| u32::from(r.most_alliances))).unwrap_or(0.0),
        median_length: median(values(results, |r| u32::from(r.final_round))).unwrap_or(0.0),
        rival_share: rivals(results, false),
        rival_share_contenders: rivals(results, true),
        betrayal_chances: chances.len() as f64 / results.len().max(1) as f64,
        betrayals_when_chance: chances.iter().filter(|r| r.betrayals > 0).count() as f64 / chances.len().max(1) as f64,
        betrayer_won: won as f64 / betrayed.len().max(1) as f64,
    }
}

pub fn markdown(out: &mut String, w: &Watch) {
    let rows = [
        ("Median round of the first war (matches with one)", w.median_first_war.map_or("never".into(), |v| format!("{v:.1}"))),
        ("Median round of the first capture (matches with one)", w.median_first_capture.map_or("never".into(), |v| format!("{v:.1}"))),
        ("Median battles per match", format!("{:.1}", w.median_battles)),
        ("Matches with a city captured", pct(w.with_capture)),
        ("Matches with a capital captured", pct(w.with_capital_fall)),
        ("Matches with a realm eliminated", pct(w.with_elimination)),
        ("Mean realms eliminated", format!("{:.2}", w.mean_eliminations)),
        ("Matches with an oath broken", pct(w.with_oath_broken)),
        ("Mean wars declared (incl. oath breaks)", format!("{:.1}", w.mean_wars)),
        ("Mean pillages", format!("{:.1}", w.mean_pillages)),
        ("Mean treaties signed", format!("{:.1}", w.mean_treaties)),
        ("Alliances alive per round, median / mean", format!("{:.1} / {:.2}", w.median_alliances, w.mean_alliances)),
        ("Truces alive per round, median", format!("{:.1}", w.median_truces)),
        ("Warring pairs per round, median", format!("{:.1}", w.median_war_pairs)),
        ("Most alliances one realm held, median", format!("{:.1}", w.median_most_alliances)),
        ("Median match length (rounds)", format!("{:.1}", w.median_length)),
        ("Realms at war 3+ of rounds 5–14 (all / not last)", format!("{} / {}", pct(w.rival_share), pct(w.rival_share_contenders))),
        ("Late-betrayal chances (share of matches)", pct(w.betrayal_chances)),
        ("Betrayal fired when it had a chance", pct(w.betrayals_when_chance)),
        ("Betrayer went on to win", pct(w.betrayer_won)),
    ];
    let _ = writeln!(out, "\n| Watchability | Value |\n|---|---:|");
    for (k, v) in rows {
        let _ = writeln!(out, "| {k} | {v} |");
    }
}
