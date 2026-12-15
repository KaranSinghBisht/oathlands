//! What the advisers say: Council notes and recruit reasons, read on every seat at the start of its turn for the first
//! eight rounds of eight 4-realm Skirmish matches.
mod common;

use std::sync::OnceLock;

use common::{house_turn, new_match};
use engine::data::*;
use engine::*;

/// The number right after `marker` in `text`.
fn number_after(text: &str, marker: &str) -> Option<u16> {
    let rest = &text[text.find(marker)? + marker.len()..];
    rest.split(|c: char| !c.is_ascii_digit()).next()?.parse().ok()
}

/// Every recruit entry names the batch it raises, and a garrison count equal to the units on the city's tile at that
/// point of the plan.
fn recruit_reasons_match(state: &MatchState, seat: u8, now: i64) -> (u32, Vec<String>) {
    let mut copy = engine::boxed_zeroed();
    *copy = *state;
    let (mut checked, mut wrong) = (0, Vec::new());
    for advice in bots::advise(state, seat, now) {
        if let Order::Recruit { city, count, .. } = advice.order {
            let tile = copy.cities[usize::from(city)].tile;
            let here: u16 = copy.armies.iter().filter(|a| a.owner == seat && a.tile == tile).map(|a| a.units.iter().map(|&u| u16::from(u)).sum::<u16>()).sum();
            let batch = number_after(&advice.because, "raise ") == Some(u16::from(count));
            let held = !advice.because.contains(" holds ") || number_after(&advice.because, " holds ") == Some(here);
            checked += 1;
            if !(batch && held) {
                wrong.push(format!("garrison {here}, count {count}: {}", advice.because));
            }
        }
        let _ = apply(&mut copy, seat, advice.order, now);
    }
    (checked, wrong)
}

fn says_now(state: &MatchState, seat: u8) -> Option<String> {
    let mut notes = Vec::new();
    bots::counsel(state, seat, &mut notes);
    notes.into_iter().find(|n| n.starts_with("You can enter") || n.starts_with("You can research"))
}

/// What the Council notes and recruit reasons said, checked on every seat at the start of its turn.
#[derive(Default)]
struct Text {
    spent_checks: u32,
    stale_now: Vec<String>,
    /// Age notes read, and those the plan or the Council's own test contradicts.
    age_notes: u32,
    age_disagree: Vec<String>,
    recruits: u32,
    wrong_recruits: Vec<String>,
}

/// The first eight rounds of a match. Before a seat's bot turn its notes are read, the Council action is used if one
/// is legal, and the notes are read again.
fn read_text(index: u32, text: &mut Text) {
    let mut state = new_match(index);
    for _ in 0..8 {
        let now = state.header.round_started_at;
        for seat in 0..4u8 {
            let (checked, bad) = recruit_reasons_match(&state, seat, now);
            text.recruits += checked;
            text.wrong_recruits.extend(bad);
            check_age_note(&state, seat, now, text);
            let council = [Order::AdvanceAge, Order::Research { track: 0 }, Order::Research { track: 1 }, Order::Research { track: 2 }, Order::Research { track: 3 }]
                .into_iter()
                .find(|order| check(&state, seat, order, now).is_ok());
            if let Some(note) = says_now(&state, seat).filter(|_| council.is_none()) {
                text.stale_now.push(format!("round {} seat {seat}: \"{note}\" with no legal Council action", state.header.round));
            }
            if let Some(order) = council {
                apply(&mut state, seat, order, now).expect("council action");
                text.spent_checks += 1;
                if let Some(note) = says_now(&state, seat) {
                    text.stale_now.push(format!("round {} seat {seat}: \"{note}\" after the Council action was used", state.header.round));
                }
                check_age_note(&state, seat, now, text);
            }
            house_turn(&mut state, seat, now);
        }
        if round_ready(&state, now) {
            advance_round(&mut state, now).expect("advance");
        }
    }
}

/// The age note agrees with the plan: "now" means the plan enters the age; "next round" means the Council's own test
/// passes (grain for the age and a round of upkeep, gold for the age); "research first" means it does not.
fn check_age_note(state: &MatchState, seat: u8, now: i64, text: &mut Text) {
    let mut notes = Vec::new();
    bots::counsel(state, seat, &mut notes);
    let Some(note) = notes.into_iter().find(|n| n.contains("enter the Age") || n.contains("enter it")) else {
        return;
    };
    let Some((_, cost)) = engine::research::next_age(state, seat) else {
        return;
    };
    text.age_notes += 1;
    let stock = state.realms[usize::from(seat)].stock;
    let upkeep = engine::round::upkeep_cost(state, seat)[GRAIN];
    let ready = stock[GRAIN] >= u32::from(cost[GRAIN]) + upkeep && stock[GOLD] >= u32::from(cost[GOLD]);
    let plan_enters = bots::advise(state, seat, now).iter().any(|a| a.order == Order::AdvanceAge);
    let wrong = (note.contains(" now for ") && !plan_enters)
        || (note.ends_with("the Council can enter it next round.") && !ready)
        || (note.contains("research first") && (ready || plan_enters));
    if wrong {
        text.age_disagree.push(format!("round {} seat {seat}: \"{note}\" (ready {ready}, plan enters {plan_enters})", state.header.round));
    }
}

/// Eight matches of notes and reasons, read once for both tests.
fn text() -> &'static Text {
    static TEXT: OnceLock<Text> = OnceLock::new();
    TEXT.get_or_init(|| {
        let mut text = Text::default();
        for index in 0..8 {
            read_text(index, &mut text);
        }
        text
    })
}

#[test]
fn counsel_notes_say_now_only_while_the_council_can_act() {
    let text = text();
    assert!(text.spent_checks > 0, "no Council action was ever legal, so the test proves nothing");
    assert!(text.stale_now.is_empty(), "{:#?}", text.stale_now);
}

#[test]
fn the_age_note_says_what_the_plan_and_the_council_will_do() {
    let text = text();
    assert!(text.age_notes > 0, "no age note was read, so the test proves nothing");
    assert!(text.age_disagree.is_empty(), "{} of {}: {:#?}", text.age_disagree.len(), text.age_notes, text.age_disagree);
}

#[test]
fn recruit_reasons_quote_the_garrison_and_the_batch_the_planner_used() {
    let text = text();
    assert!(text.recruits > 0, "no plan held a recruit, so the test proves nothing");
    assert!(text.wrong_recruits.is_empty(), "{:#?}", text.wrong_recruits);
}
