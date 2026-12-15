//! The `--adviser` report: seat 0 led by its advisers against the same seeds with a house bot in seat 0.
use std::fmt::Write;

use crate::advised::Row;
use crate::advised_log::SeatLog;

fn mean(logs: &[&SeatLog], f: impl Fn(&SeatLog) -> f64) -> f64 {
    logs.iter().map(|l| f(l)).sum::<f64>() / logs.len().max(1) as f64
}

fn share(logs: &[&SeatLog], f: impl Fn(&SeatLog) -> bool) -> f64 {
    100.0 * logs.iter().filter(|l| f(l)).count() as f64 / logs.len().max(1) as f64
}

fn by_five(l: &SeatLog) -> bool {
    l.second_city.is_some_and(|r| r <= 5)
}

fn headline(out: &mut String, label: &str, logs: &[&SeatLog]) {
    let moves: u32 = logs.iter().map(|l| l.moves).sum();
    let returns: u32 = logs.iter().map(|l| l.returns).sum();
    let away: u32 = logs.iter().map(|l| l.returns - l.returns_home).sum();
    let pct = |n: u32| 100.0 * f64::from(n) / f64::from(moves.max(1));
    let _ = writeln!(
        out,
        "| {label} | {:.1}% | {:.2} | {:.1} | {:.1} | {:.2} | {:.0}% | {:.0}% | {:.2} | {:.2} | {:.1}% ({:.1}%) | {} | {} |",
        share(logs, |l| l.won),
        mean(logs, |l| f64::from(l.rank)),
        mean(logs, |l| f64::from(l.renown)),
        mean(logs, |l| l.rivals_renown),
        mean(logs, |l| f64::from(l.cities)),
        share(logs, by_five),
        share(logs, |l| l.second_city.is_some()),
        mean(logs, |l| l.unspent.iter().map(|&u| f64::from(u)).sum()),
        mean(logs, |l| f64::from(l.idle_rounds)),
        pct(returns),
        pct(away),
        logs.iter().map(|l| l.refused).sum::<u32>(),
        logs.iter().map(|l| l.loops).sum::<u32>(),
    );
}

fn unspent_by_round(out: &mut String, sets: &[(&str, Vec<&SeatLog>)]) {
    let rounds = sets.iter().flat_map(|(_, logs)| logs.iter()).map(|l| l.unspent.len()).max().unwrap_or(0);
    let at = |logs: &[&SeatLog], r: usize| mean(logs, |l| f64::from(l.unspent.get(r).copied().unwrap_or(0)));
    let header: Vec<String> = (1..=rounds).map(|r| r.to_string()).collect();
    let _ = writeln!(out, "\nOrders left unspent at the end of seat 0's turn, mean by round\n");
    let _ = writeln!(out, "| Seat 0 | {} |", header.join(" | "));
    let _ = writeln!(out, "|---|{}", "---:|".repeat(rounds));
    for (label, logs) in sets {
        let cells: Vec<String> = (0..rounds).map(|r| format!("{:.2}", at(logs, r))).collect();
        let _ = writeln!(out, "| {label} | {} |", cells.join(" | "));
    }
}

fn left_by_kind(out: &mut String, sets: &[(&str, Vec<&SeatLog>)]) {
    use crate::advised_left::KINDS;
    let _ = writeln!(out, "\nOrders left unspent per match, by the most useful kind of order that was still legal\n");
    let _ = writeln!(out, "| Seat 0 | {} |\n|---|{}", KINDS.join(" | "), "---:|".repeat(KINDS.len()));
    for (label, logs) in sets {
        let cells: Vec<String> = (0..KINDS.len()).map(|k| format!("{:.2}", mean(logs, |l| f64::from(l.left_by_kind[k])))).collect();
        let _ = writeln!(out, "| {label} | {} |", cells.join(" | "));
    }
}

fn play_checks(out: &mut String, sets: &[(&str, Vec<&SeatLog>)]) {
    let _ = writeln!(out, "\nPlay-test checks, per match unless marked\n");
    let _ = writeln!(out, "| Seat 0 | site notes | refused, seen | refused, any | army beside a ruin | empty capital r1-3 | capital lost | 2nd city by r5 | 2nd city round | Renown left, last round | last turn: Renown gained, other spending | routine unfit |");
    let _ = writeln!(out, "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
    for (label, logs) in sets {
        let founded: Vec<f64> = logs.iter().filter_map(|l| l.second_city.map(f64::from)).collect();
        let _ = writeln!(
            out,
            "| {label} | {:.2} | {:.2} | {:.2} | {:.2} | {:.2} | {:.1}% | {:.0}% | {:.2} | {:.2} | {:.2}, {:.2} | {} |",
            mean(logs, |l| f64::from(l.note_views)),
            mean(logs, |l| f64::from(l.note_refused_seen)),
            mean(logs, |l| f64::from(l.note_refused_any)),
            mean(logs, |l| f64::from(l.ruin_idle)),
            mean(logs, |l| f64::from(l.empty_capital)),
            share(logs, |l| l.capital_lost.is_some()),
            share(logs, by_five),
            founded.iter().sum::<f64>() / founded.len().max(1) as f64,
            mean(logs, |l| f64::from(l.renown_left_last)),
            mean(logs, |l| f64::from(l.last_turn_renown)),
            mean(logs, |l| f64::from(l.last_turn_other)),
            logs.iter().map(|l| l.routine_unfit).sum::<u32>(),
        );
    }
}

fn banked(out: &mut String, sets: &[(&str, Vec<&SeatLog>)]) {
    let _ = writeln!(out, "\nStock at the end, mean (grain, timber, iron, gold, lore)\n");
    let _ = writeln!(out, "| Who | grain | timber | iron | gold | lore |\n|---|---:|---:|---:|---:|---:|");
    let row = |out: &mut String, label: &str, f: &dyn Fn(&SeatLog, usize) -> f64, logs: &[&SeatLog]| {
        let cells: Vec<String> = (0..5).map(|r| format!("{:.1}", mean(logs, |l| f(l, r)))).collect();
        let _ = writeln!(out, "| {label} | {} |", cells.join(" | "));
    };
    for (label, logs) in sets {
        row(out, &format!("seat 0, {label}"), &|l, r| f64::from(l.banked[r]), logs);
    }
    row(out, "other seats (advised run)", &|l, r| l.rivals_banked[r], &sets[0].1);
}

fn by_realm(out: &mut String, rows: &[Row]) {
    let _ = writeln!(out, "\nBy seat 0's realm, advisers (house bot in brackets)\n");
    let _ = writeln!(
        out,
        "| Realm | rank | Renown | ends with one city | ends with ≤10 tiles | rounds with no map order | matches |\n|---|---:|---:|---:|---:|---:|---:|"
    );
    for realm in 0..8u32 {
        let pick: Vec<&Row> = rows.iter().filter(|r| r.index % 8 == realm).collect();
        let a: Vec<&SeatLog> = pick.iter().map(|r| &r.advised).collect();
        let h: Vec<&SeatLog> = pick.iter().map(|r| &r.house).collect();
        let _ = writeln!(
            out,
            "| {} | {:.2} ({:.2}) | {:.1} ({:.1}) | {:.1}% ({:.1}%) | {:.1}% ({:.1}%) | {:.2} ({:.2}) | {} |",
            strings::realm_name(realm as u8),
            mean(&a, |l| f64::from(l.rank)),
            mean(&h, |l| f64::from(l.rank)),
            mean(&a, |l| f64::from(l.renown)),
            mean(&h, |l| f64::from(l.renown)),
            share(&a, |l| l.cities <= 1),
            share(&h, |l| l.cities <= 1),
            share(&a, |l| l.tiles <= 10),
            share(&h, |l| l.tiles <= 10),
            mean(&a, |l| f64::from(l.idle_rounds)),
            mean(&h, |l| f64::from(l.idle_rounds)),
            pick.len()
        );
    }
}

pub fn markdown(rows: &[Row], seats: u8) -> String {
    let sets = [
        ("advisers", rows.iter().map(|r| &r.advised).collect::<Vec<_>>()),
        ("house bot", rows.iter().map(|r| &r.house).collect()),
        ("house bot, adviser temperament", rows.iter().map(|r| &r.tempered).collect()),
    ];
    let mut out = String::new();
    let _ = writeln!(out, "## Adviser-led seat 0, {} matches, {seats} seats\n", rows.len());
    let _ = writeln!(
        out,
        "| Seat 0 | wins | rank | Renown | rivals' Renown | cities | 2nd city by r5 | 2nd city by end | Orders unspent / match | idle rounds | returns (away from cities) | refused | loops |"
    );
    let _ = writeln!(out, "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
    for (label, logs) in &sets {
        headline(&mut out, label, logs);
    }
    unspent_by_round(&mut out, &sets);
    left_by_kind(&mut out, &sets);
    play_checks(&mut out, &sets);
    banked(&mut out, &sets);
    by_realm(&mut out, rows);
    out
}
