//! Offline check of the advisers' plan. Seat 0 is played only by copying `counsel.plan[0]` from its agent view
//! through `parse_action`, one call per view, while house bots play the other seats; it never takes one of
//! `counsel.decisions` (war, treaties, tribute), which are the agent's own call. The same seeds are then played with
//! a house bot in seat 0, for comparison. Every realm is tried as seat 0's pick.
//!
//! `cargo run --release -p wasm --example counsel_check -- [four-seat] [eight-seat] [eight-seat Large] matches`
//! `TRACE=1` prints each call seat 0 makes; `LARGEST=<path>` writes the largest view seen to a file.
use std::sync::atomic::{AtomicUsize, Ordering};

use engine::*;
use serde_json::Value;

/// Calls seat 0 may make in one turn before the check calls it a loop.
const STEP_LIMIT: usize = 40;

#[derive(Clone, Copy, Default)]
struct Outcome {
    won: bool,
    rank: u8,
    renown: i32,
    cities: u8,
    refused: u32,
    over_budget: u32,
    loops: u32,
    /// Plans that said `wait` while the turn was open.
    waits: u32,
    steps: u32,
    /// Entries seen in `counsel.decisions`, and any decision found in `counsel.plan` (there must be none).
    decisions: u32,
    leaked: u32,
    largest_plan: usize,
    largest_view: usize,
}

struct Kind {
    seats: u8,
    rounds: u8,
    map: u8,
    label: &'static str,
}

fn seed_bytes(base: u64, index: u32) -> [u8; 32] {
    let mut x = base ^ (u64::from(index) << 32) ^ 0x9E37_79B9_7F4A_7C15;
    let mut out = [0u8; 32];
    for chunk in out.chunks_mut(8) {
        x = x.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = x;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        chunk.copy_from_slice(&(z ^ (z >> 31)).to_le_bytes());
    }
    out
}

fn setup(kind: &Kind, index: u32) -> Box<MatchState> {
    let mut state = engine::boxed_zeroed();
    let cfg = Config { mode: CROWN, team_size: 0, seats_total: kind.seats, agents_required: 1, bots_fill: true, map_size: kind.map, rounds_total: kind.rounds };
    let now = 1_000;
    init(&mut state, cfg, [9; 32], now).expect("init");
    join(&mut state, [7; 32], b"counsel-check", now).expect("join");
    pick_realm(&mut state, 0, (index % 8) as u8).expect("pick");
    start(&mut state, seed_bytes(u64::from(kind.seats) * 7_919, index), now).expect("start");
    while !generate_map_step(&mut state, now).expect("generate") {}
    state
}

fn bot_turn(state: &mut MatchState, seat: u8, now: i64) {
    let mut orders = [Order::EndTurn; bots::MAX_ORDERS];
    let n = bots::plan_turn(state, seat, now, &mut orders);
    for order in &orders[..n] {
        let _ = apply(state, seat, *order, now);
    }
}

/// Plan entries by budget: Orders, Council, diplomatic actions that cost one.
fn spend(plan: &[Value], view: &Value) -> [u64; 3] {
    let mut used = [0u64; 3];
    for entry in plan {
        let action = entry["action"].as_str().unwrap_or("");
        let realm = entry["params"]["realm"].as_str();
        let sworn = realm.is_some_and(|r| {
            view["realms"].as_array().into_iter().flatten().any(|x| x["realm"] == r && matches!(x["stance"].as_str(), Some("truce" | "alliance")))
        });
        match action {
            "move" | "recruit" | "build" | "found_city" | "upgrade_city" => used[0] += 1,
            "research" | "advance_age" => used[1] += 1,
            "propose_treaty" | "answer_treaty" | "renounce_alliance" | "send_tribute" => used[2] += 1,
            "declare_war" if sworn => used[2] += 1,
            _ => {}
        }
    }
    used
}

fn is_decision(action: &str) -> bool {
    matches!(action, "declare_war" | "propose_treaty" | "answer_treaty" | "send_tribute" | "renounce_alliance")
}

fn within_budget(plan: &[Value], view: &Value) -> bool {
    let used = spend(plan, view);
    let you = &view["you"];
    let left = [&you["ordersLeft"], &you["councilLeft"], &you["diplomacyLeft"]].map(|v| v.as_u64().unwrap_or(0));
    used.iter().zip(left).all(|(&u, l)| u <= l)
}

/// One step: read the view, copy `plan[0]`. Returns false when the turn is over for seat 0.
fn agent_step(state: &mut Box<MatchState>, now: i64, out: &mut Outcome) -> bool {
    let text = wasm::agent_view_json(engine::bytes(state), 0, now, "EnSDfD3Q1WdReX6btwDzEL");
    if text.len() > out.largest_view {
        if let Ok(path) = std::env::var("LARGEST") {
            if text.len() > std::fs::metadata(&path).map_or(0, |m| m.len() as usize) {
                let _ = std::fs::write(&path, &text);
            }
        }
    }
    out.largest_view = out.largest_view.max(text.len());
    let view: Value = serde_json::from_str(&text).expect("view is JSON");
    let plan = view["counsel"]["plan"].as_array().cloned().unwrap_or_default();
    out.largest_plan = out.largest_plan.max(plan.len());
    out.over_budget += u32::from(!within_budget(&plan, &view));
    out.decisions += view["counsel"]["decisions"].as_array().map_or(0, Vec::len) as u32;
    out.leaked += plan.iter().filter(|e| is_decision(e["action"].as_str().unwrap_or(""))).count() as u32;
    let Some(first) = plan.first() else { return false };
    let action = first["action"].as_str().expect("action");
    if action == "wait" {
        out.waits += u32::from(view["you"]["turnEnded"] == false);
        return false;
    }
    out.steps += 1;
    if std::env::var("TRACE").is_ok() {
        eprintln!("r{} {} {} | {}", state.header.round, action, first["params"], first["because"]);
    }
    let parsed = wasm::actions::parse_action(state, 0, action, &first["params"].to_string());
    let order = match wasm::orders::from_json(&parsed["order"]) {
        Ok(order) => order,
        Err(_) => {
            out.refused += 1;
            return false;
        }
    };
    if apply(state, 0, order, now).is_err() {
        out.refused += 1;
        return false;
    }
    action != "end_turn"
}

fn agent_turn(state: &mut Box<MatchState>, now: i64, out: &mut Outcome) {
    let round = state.header.round;
    for _ in 0..STEP_LIMIT {
        if !agent_step(state, now, out) {
            return;
        }
    }
    if state.header.phase == PLAYING && state.header.round == round && state.realms[0].ended == 0 {
        out.loops += 1;
        let _ = apply(state, 0, Order::EndTurn, now);
    }
}

fn play(kind: &Kind, index: u32, advised: bool) -> Outcome {
    let mut state = setup(kind, index);
    let mut out = Outcome::default();
    let n = state.seat_count() as u8;
    for _ in 0..usize::from(state.header.rounds_total) + 2 {
        if state.header.phase != PLAYING {
            break;
        }
        let now = state.header.round_started_at + 10;
        let first = state.header.round % n;
        for k in 0..n {
            let seat = (first + k) % n;
            if state.header.phase != PLAYING || !state.is_living(seat) || state.realms[usize::from(seat)].ended != 0 {
                continue;
            }
            if seat == 0 && advised {
                agent_turn(&mut state, now, &mut out);
            } else {
                bot_turn(&mut state, seat, now);
            }
        }
        if state.header.phase == PLAYING && round_ready(&state, now) {
            let _ = advance_round(&mut state, now);
        }
    }
    out.won = wasm::text::won(&state, 0);
    out.rank = wasm::text::ranks(&state)[0];
    out.renown = renown(&state, 0);
    out.cities = state.cities.iter().filter(|c| c.owner == 0).count() as u8;
    out
}

fn run(kind: &Kind, matches: u32, advised: bool) -> Vec<(u32, Outcome)> {
    let next = AtomicUsize::new(0);
    let threads = std::thread::available_parallelism().map_or(4, |n| n.get());
    let mut results: Vec<(u32, Outcome)> = std::thread::scope(|scope| {
        let handles: Vec<_> = (0..threads)
            .map(|_| {
                scope.spawn(|| {
                    let mut mine = Vec::new();
                    loop {
                        let i = next.fetch_add(1, Ordering::Relaxed) as u32;
                        if i >= matches {
                            return mine;
                        }
                        mine.push((i, play(kind, i, advised)));
                    }
                })
            })
            .collect();
        handles.into_iter().flat_map(|h| h.join().expect("worker")).collect()
    });
    results.sort_by_key(|&(i, _)| i);
    results
}

fn summary(label: &str, results: &[(u32, Outcome)]) {
    let n = results.len().max(1) as f64;
    let sum = |f: fn(&Outcome) -> f64| results.iter().map(|(_, o)| f(o)).sum::<f64>();
    let max = |f: fn(&Outcome) -> usize| results.iter().map(|(_, o)| f(o)).max().unwrap_or(0);
    println!(
        "{label}: wins {:.1}%  mean rank {:.2}  mean renown {:.1}  mean cities {:.2}  refused {}  over budget {}  loops {}  open-turn waits {}  steps {}  decisions seen {}  decisions in plan {}  largest plan {}  largest view {} B",
        100.0 * sum(|o| f64::from(u8::from(o.won))) / n,
        sum(|o| f64::from(o.rank)) / n,
        sum(|o| f64::from(o.renown)) / n,
        sum(|o| f64::from(o.cities)) / n,
        sum(|o| f64::from(o.refused)),
        sum(|o| f64::from(o.over_budget)),
        sum(|o| f64::from(o.loops)),
        sum(|o| f64::from(o.waits)),
        sum(|o| f64::from(o.steps)),
        sum(|o| f64::from(o.decisions)),
        sum(|o| f64::from(o.leaked)),
        max(|o| o.largest_plan),
        max(|o| o.largest_view),
    );
}

fn by_realm(results: &[(u32, Outcome)], base: &[(u32, Outcome)]) {
    for realm in 0..8u32 {
        let pick = |r: &[(u32, Outcome)]| -> (f64, f64) {
            let rows: Vec<&Outcome> = r.iter().filter(|(i, _)| i % 8 == realm).map(|(_, o)| o).collect();
            let n = rows.len().max(1) as f64;
            (100.0 * rows.iter().filter(|o| o.won).count() as f64 / n, rows.iter().map(|o| f64::from(o.rank)).sum::<f64>() / n)
        };
        let (aw, ar) = pick(results);
        let (bw, br) = pick(base);
        println!("  {:<12} advised wins {aw:5.1}% rank {ar:.2} | house bot wins {bw:5.1}% rank {br:.2}", strings::realm_name(realm as u8));
    }
}

fn main() {
    let args: Vec<u32> = std::env::args().skip(1).filter_map(|a| a.parse().ok()).collect();
    let kinds = [
        (Kind { seats: 4, rounds: 12, map: NONE, label: "4 seats, Skirmish" }, args.first().copied().unwrap_or(200)),
        (Kind { seats: 8, rounds: 18, map: NONE, label: "8 seats, Standard" }, args.get(1).copied().unwrap_or(100)),
        (Kind { seats: 8, rounds: 18, map: 2, label: "8 seats, Standard, Large map" }, args.get(2).copied().unwrap_or(50)),
    ];
    for (kind, matches) in &kinds {
        let started = std::time::Instant::now();
        let advised = run(kind, *matches, true);
        let base = run(kind, *matches, false);
        println!("== {} ({} matches, {:.0} s)", kind.label, matches, started.elapsed().as_secs_f64());
        summary("seat 0 advised ", &advised);
        summary("seat 0 house bot", &base);
        by_realm(&advised, &base);
    }
}
