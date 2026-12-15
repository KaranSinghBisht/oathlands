//! `sim`: plays bot-only Oathlands matches natively, in parallel, and prints the balance report.
use std::process::ExitCode;

use rayon::prelude::*;
use serde::Serialize;

mod advised;
mod advised_checks;
mod advised_gates;
mod advised_left;
mod advised_log;
mod advised_report;
mod advised_trace;
mod replayed;
mod cli;
mod gates;
mod report;
mod runner;
mod story;
mod trace;
mod tracker;
mod watch;

#[derive(Serialize)]
struct Output<'a> {
    report: &'a report::Report,
    gates: Option<&'a [gates::Gate]>,
}

fn run_all(options: &cli::Options) -> Vec<runner::MatchResult> {
    (0..options.matches)
        .into_par_iter()
        .map(|i| {
            std::panic::catch_unwind(|| runner::run(options, i)).unwrap_or_else(|_| runner::MatchResult {
                panicked: true,
                seeds: options.seed + u64::from(i),
                ..Default::default()
            })
        })
        .collect()
}

fn write_json(path: &str, output: &Output) -> Result<(), String> {
    let text = serde_json::to_string_pretty(output).map_err(|e| format!("could not encode the report: {e}"))?;
    std::fs::write(path, text).map_err(|e| format!("could not write {path}: {e}"))
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let options = match cli::parse(&args) {
        Ok(options) => options,
        Err(message) => {
            eprintln!("{message}");
            return ExitCode::from(2);
        }
    };
    if let Some(index) = options.trace {
        let result = runner::run(&options, index);
        println!("{}", serde_json::to_string(&result).unwrap_or_default());
        return ExitCode::SUCCESS;
    }
    if let Some(index) = options.story {
        runner::run(&options, index);
        return ExitCode::SUCCESS;
    }
    if options.balance {
        return balance(&options);
    }
    if let (Some(path), true) = (&options.replay, options.adviser) {
        return match replayed::opening(path) {
            Ok(state) => {
                let log = advised::play_from(state, &options, advised::Lead::Advisers, true);
                println!("{}", serde_json::to_string(&log).unwrap_or_default());
                ExitCode::SUCCESS
            }
            Err(message) => {
                eprintln!("{message}");
                ExitCode::from(1)
            }
        };
    }
    if let Some(path) = &options.replay {
        return match replayed::run(path, 0) {
            Ok(()) => ExitCode::SUCCESS,
            Err(message) => {
                eprintln!("{message}");
                ExitCode::from(1)
            }
        };
    }
    if let Some(index) = options.adviser_trace {
        let log = advised::play(&options, index, advised::Lead::Advisers, true);
        println!("{}", serde_json::to_string(&log).unwrap_or_default());
        return ExitCode::SUCCESS;
    }
    if options.adviser {
        return adviser(&options);
    }
    let started = std::time::Instant::now();
    let results = run_all(&options);
    let elapsed = started.elapsed().as_secs_f64();
    let mode = if options.mode == engine::BANNERS {
        format!("banners (teams of {})", options.team_size)
    } else {
        "crown".to_string()
    };
    let report = report::build(&results, options.seats, &mode, options.length);
    print!("{}", report::markdown(&report));
    println!("\n{} matches in {elapsed:.1}s", results.len());
    let evaluated = options.gates.then(|| gates::evaluate(&report));
    if let Some(list) = &evaluated {
        print!("{}", gates::markdown(list));
    }
    if let Some(path) = &options.json {
        let output = Output { report: &report, gates: evaluated.as_deref() };
        if let Err(message) = write_json(path, &output) {
            eprintln!("{message}");
            return ExitCode::from(1);
        }
    }
    match evaluated {
        Some(list) if list.iter().any(|g| !g.pass) => ExitCode::from(1),
        _ => ExitCode::SUCCESS,
    }
}

/// `--adviser`: seat 0 led by its advisers against the same seeds with a house bot in seat 0.
fn adviser(options: &cli::Options) -> ExitCode {
    let started = std::time::Instant::now();
    let rows = advised::run_all(options);
    print!("{}", advised_report::markdown(&rows, options.seats));
    println!("\n{} matches, each played three ways, in {:.1}s", rows.len(), started.elapsed().as_secs_f64());
    let gates = options.gates.then(|| advised_gates::evaluate(&rows));
    if let Some(list) = &gates {
        print!("{}", advised_gates::markdown(list));
    }
    if let Some(path) = &options.json {
        let written = serde_json::to_string(&rows)
            .map_err(|e| e.to_string())
            .and_then(|text| std::fs::write(path, text).map_err(|e| e.to_string()));
        if let Err(message) = written {
            eprintln!("could not write {path}: {message}");
            return ExitCode::from(1);
        }
    }
    match gates {
        Some(list) if list.iter().any(|g| !g.pass) => ExitCode::from(1),
        _ => ExitCode::SUCCESS,
    }
}

/// `--balance`: the §15 run, Standard length, 8-seat and 4-seat Crown, gates evaluated over both.
fn balance(options: &cli::Options) -> ExitCode {
    let started = std::time::Instant::now();
    let mut reports = Vec::new();
    let mut all = Vec::new();
    for seats in [8u8, 4] {
        let run = cli::Options { seats, mode: engine::CROWN, team_size: 0, map: engine::NONE, ..options.clone() };
        let results = run_all(&run);
        let report = report::build(&results, seats, "crown", run.length);
        print!("{}", report::markdown(&report));
        all.extend(results);
        reports.push(report);
    }
    let both = report::build(&all, 8, "crown (both runs)", options.length);
    let list = gates::evaluate_balance(&reports[0], &reports[1], &both);
    println!("\n{} matches in {:.1}s", all.len(), started.elapsed().as_secs_f64());
    print!("{}", gates::markdown(&list));
    if let Some(path) = &options.json {
        let output = serde_json::json!({ "eight": reports[0], "four": reports[1], "gates": list });
        let written = serde_json::to_string_pretty(&output)
            .map_err(|e| e.to_string())
            .and_then(|text| std::fs::write(path, text).map_err(|e| e.to_string()));
        if let Err(message) = written {
            eprintln!("could not write {path}: {message}");
            return ExitCode::from(1);
        }
    }
    if list.iter().any(|g| !g.pass) {
        ExitCode::from(1)
    } else {
        ExitCode::SUCCESS
    }
}
