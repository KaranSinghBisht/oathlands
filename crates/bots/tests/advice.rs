//! The advisers' plan as the relay's `follow_counsel` carries it out: the first entry that is not grave, one call at a
//! time, the plan read again after every step. Seat 0 is led that way against house bots in 4-realm Skirmish matches,
//! two per realm.
mod common;

use std::sync::OnceLock;

use common::{house_turn, new_match};
use engine::data::*;
use engine::map::hex;
use engine::orders::city_cap;
use engine::*;

const STEP_LIMIT: usize = 40;
const MATCHES: u32 = 16;

/// What the adviser-led seat did in one match.
#[derive(Default)]
struct Seen {
    refused: u32,
    grave_plans: u32,
    stranded: u32,
    second_city: Option<u8>,
    wasted: Vec<String>,
    /// The longest run of turns an army stood still outside the seat's cities, not on a city site, at peace, while
    /// the turn ended with Orders unspent.
    longest_idle: u8,
    idle: Vec<(u8, u16, u8)>,
    /// Plans whose first entry marches to a city site while a note names a site, and those naming different sites.
    site_pairs: u32,
    site_mismatch: Vec<String>,
    /// Grave plans re-read with a truce offer from the realm they would fight, and plans that refused it.
    offers: u32,
    offers_refused: Vec<String>,
    /// Notes naming a city site, and those naming one the engine refuses for spacing or ground.
    site_notes: u32,
    bad_sites: Vec<String>,
    /// Plans with a decision, and plans listing a routine entry before a decision.
    decision_plans: u32,
    misordered: Vec<String>,
    /// Turn ends with Orders left while a field army could step onto an untaken ruin it knows.
    ruins_left: Vec<String>,
    /// Plan entries that empty a city at war, and offers to a realm that refused that kind in the last 3 rounds.
    emptied_at_war: Vec<String>,
    re_offers: Vec<String>,
    /// Turn ends with Orders left and an army out of supply, or a ruin in the notes and no step toward a ruin.
    parked: Vec<String>,
    ruin_unfollowed: Vec<String>,
}

/// Every plan entry applies in order, and so do the entries that are not grave, as `follow_counsel` takes them. The
/// notes name the city site the plan marches to, and a plan that would go to war never refuses that realm's offer.
fn check_plan(state: &MatchState, seat: u8, now: i64, seen: &mut Seen) {
    let plan = bots::advise(state, seat, now);
    seen.grave_plans += u32::from(plan.iter().any(|a| a.grave));
    for skip in [|_: &bots::Advice| false, |a: &bots::Advice| a.grave, |a: &bots::Advice| bots::is_decision(&a.order)] {
        let mut copy = engine::boxed_zeroed();
        *copy = *state;
        let fits = plan.iter().filter(|a| !skip(a)).all(|a| apply(&mut copy, seat, a.order, now).is_ok());
        seen.stranded += u32::from(!fits);
    }
    if plan.iter().any(|a| bots::is_decision(&a.order)) {
        seen.decision_plans += 1;
        let first_routine = plan.iter().position(|a| !bots::is_decision(&a.order)).unwrap_or(plan.len());
        if plan[first_routine..].iter().any(|a| bots::is_decision(&a.order)) {
            seen.misordered.push(format!("round {} seat {seat}: a decision after a routine entry", state.header.round));
        }
    }
    check_site(state, seat, &plan, seen);
    check_cities_and_offers(state, seat, now, &plan, seen);
    check_note_site(state, seat, seen);
    for advice in plan.iter().filter(|a| a.grave) {
        if let Order::DeclareWar { realm_seat } = advice.order {
            check_offer(state, seat, realm_seat, now, seen);
        }
    }
}

/// At war when the plan is read, no routine entry (what `follow_counsel` carries out) empties a city; no offer goes to a
/// realm that refused that kind from the seat in the last 3 rounds.
fn check_cities_and_offers(state: &MatchState, seat: u8, now: i64, plan: &[bots::Advice], seen: &mut Seen) {
    let mut copy = engine::boxed_zeroed();
    *copy = *state;
    let war = (0..state.seat_count()).any(|o| state.stances[usize::from(seat)][o].kind == AT_WAR);
    for advice in plan.iter().filter(|a| !bots::is_decision(&a.order)) {
        if let (true, Order::Move { army, half, .. }) = (war, advice.order) {
            let a = copy.armies[usize::from(army)];
            let city = copy.cities.iter().any(|c| c.owner == seat && c.tile == a.tile);
            let units = |x: &Army| x.units.iter().map(|&u| u16::from(u)).sum::<u16>();
            let here: u16 = copy.armies.iter().filter(|x| x.owner == seat && x.tile == a.tile).map(units).sum();
            let after = here - units(&a) + if half { units(&a) / 2 } else { 0 };
            if city && after == 0 {
                seen.emptied_at_war.push(format!("round {} seat {seat}: {:?} | {}", state.header.round, advice.order, advice.because));
            }
        }
        let _ = apply(&mut copy, seat, advice.order, now);
    }
    for advice in plan {
        if let Order::ProposeTreaty { realm_seat, kind, .. } = advice.order {
            let refused = state.chronicle.iter().any(|e| {
                e.seq != 0 && e.kind == engine::event::TREATY_REFUSED && e.seat == realm_seat && e.other == seat
                    && e.a == u16::from(kind) && e.round + 3 > state.header.round
            });
            if refused {
                seen.re_offers.push(format!("round {} seat {seat}: {:?}", state.header.round, advice.order));
            }
        }
    }
}

/// The city site a settle step's reason names.
fn plan_site(because: &str) -> Option<&str> {
    if let Some(site) = because.strip_prefix("march toward the city site at ") {
        return Some(site);
    }
    because.strip_prefix("reach ")?.split_once(", a good site for your next city").map(|(site, _)| site)
}

fn check_site(state: &MatchState, seat: u8, plan: &[bots::Advice], seen: &mut Seen) {
    let Some(marched) = plan.first().and_then(|a| plan_site(&a.because)) else {
        return;
    };
    let mut notes = Vec::new();
    bots::counsel(state, seat, &mut notes);
    let Some(noted) = notes.iter().find_map(|n| n.strip_suffix(" is a good site for your next city.")) else {
        return;
    };
    seen.site_pairs += 1;

    if noted != marched {
        seen.site_mismatch.push(format!("round {} seat {seat}: note {noted}, plan {marched}", state.header.round));
    }
}

/// A note's city site must be one the engine would take (cost and Orders aside).
fn check_note_site(state: &MatchState, seat: u8, seen: &mut Seen) {
    let mut notes = Vec::new();
    bots::counsel(state, seat, &mut notes);
    let Some(noted) = notes.iter().find_map(|n| n.strip_suffix(" is a good site for your next city.")) else {
        return;
    };
    seen.site_notes += 1;
    let Some(tile) = bots::names::parse_tile(state, noted) else {
        seen.bad_sites.push(format!("round {} seat {seat}: {noted} is not a tile", state.header.round));
        return;
    };
    let entry = &state.tiles[usize::from(tile)];
    let spaced = state.cities.iter().all(|c| c.owner == NONE || hex::distance(state.header.cols, c.tile, tile) >= CITY_DISTANCE);
    let ground = entry.terrain <= WASTES && (entry.owner == NONE || entry.owner == seat);
    if !(spaced && ground) {
        seen.bad_sites.push(format!("round {} seat {seat}: {noted} (spaced {spaced}, ground {ground})", state.header.round));
    }
}

/// Re-reads the plan with a truce offer from `target` waiting; the war entry stays the agent's call, so the rest of the
/// plan must not refuse the offer.
fn check_offer(state: &MatchState, seat: u8, target: u8, now: i64, seen: &mut Seen) {
    let (s, t) = (usize::from(seat), usize::from(target));
    if state.stances[s][t].kind != PEACE || state.realms[s].diplomacy_left == 0 {
        return;
    }
    let mut copy = engine::boxed_zeroed();
    *copy = *state;
    let offer = &mut copy.stances[t][s];
    offer.offer_kind = TRUCE;
    offer.offer_rounds = TRUCE_LENGTHS[0];
    offer.offer_expires_round = state.header.round + 2;
    let plan = bots::advise(&copy, seat, now);
    if !plan.iter().any(|a| a.order == Order::DeclareWar { realm_seat: target }) {
        return;
    }
    seen.offers += 1;
    if plan.iter().any(|a| a.order == Order::AnswerTreaty { realm_seat: target, accept: false }) {
        seen.offers_refused.push(format!("round {} seat {seat} refuses the offer of {target}", state.header.round));
    }
}

/// A clearly useful order still legal: a resource improvement, a district or wonder, or a city upgrade. Two holds are
/// by design: the last round spends Orders on Renown only, and while an army waits on a city site nothing may eat the
/// founding cost (`hold.rs`).
fn useful_left(state: &MatchState, now: i64) -> Option<String> {
    if state.header.round >= state.header.rounds_total {
        return None;
    }
    let held = founding_hold(state);
    let legal = |order: Order| {
        let cost = match order {
            Order::Build { what, .. } => engine::orders::build_cost(state, 0, what).unwrap_or([0; 5]),
            _ => [0; 5],
        };
        let eats = (0..5).any(|r| held[r] > 0 && cost[r] > 0 && state.realms[0].stock[r] < held[r] + u32::from(cost[r]));
        !eats && check(state, 0, &order, now).is_ok()
    };
    for tile in 0..state.tile_count() as u16 {
        for what in [FARM, LUMBER, MINE, MARKET, ACADEMY, BARRACKS, WONDER] {
            if legal(Order::Build { tile, what }) {
                return Some(format!("round {}: build {what} at {tile}", state.header.round));
            }
        }
    }
    (0..MAX_CITIES as u8)
        .find(|&city| state.cities[usize::from(city)].owner == 0 && held == [0; 5] && legal(Order::UpgradeCity { city }))
        .map(|city| format!("round {}: upgrade city {city}", state.header.round))
}

/// The founding cost, while a field army of seat 0 stands on a tile a city could take.
fn founding_hold(state: &MatchState) -> [u32; 5] {
    let waiting = state.armies.iter().any(|a| a.owner == 0 && a.units.iter().any(|&u| u > 0) && state.tiles[usize::from(a.tile)].city == NONE && site(state, a.tile));
    if !waiting {
        return [0; 5];
    }
    let cost = if state.realms[0].techs[CROWN_TRACK] >= 1 { CHARTER_FOUND_COST } else { FOUND_COST };
    cost.map(u32::from)
}

/// A field army of seat 0 that could step onto an untaken ruin it knows, while Orders are left.
fn ruin_left(state: &MatchState, now: i64) -> Option<String> {
    if state.realms[0].orders_left == 0 {
        return None;
    }
    let ruins: Vec<u16> = state.header.ruin_tiles.iter().copied()
        .filter(|&t| t != NO_TILE && state.tiles[usize::from(t)].feature == RUIN && engine::sight::feature_known(state, 0, t))
        .collect();
    (0..MAX_ARMIES as u8).find_map(|army| {
        let a = &state.armies[usize::from(army)];
        let field = a.owner == 0 && a.units.iter().any(|&u| u > 0) && state.tiles[usize::from(a.tile)].city == NONE;
        let to = ruins.iter().copied().find(|&to| check(state, 0, &Order::Move { army, to, half: false }, now).is_ok())?;
        field.then(|| format!("round {}: army {army} at {} beside the ruin at {to}", state.header.round, a.tile))
    })
}

/// Whether a city could stand on the tile, cost aside.
fn site(state: &MatchState, tile: u16) -> bool {
    let entry = &state.tiles[usize::from(tile)];
    let cities = state.cities.iter().filter(|c| c.owner == 0).count();
    let room = state.cities.iter().all(|c| c.owner == NONE || hex::distance(state.header.cols, c.tile, tile) >= CITY_DISTANCE);
    entry.terrain <= WASTES && (entry.owner == NONE || entry.owner == 0) && room && cities < usize::from(city_cap(state, 0))
}

fn track_idle(state: &MatchState, seen: &mut Seen) {
    let war = (1..state.seat_count()).any(|o| state.stances[0][o].kind == AT_WAR);
    if state.realms[0].orders_left == 0 || war {
        seen.idle.clear();
        return;
    }
    let mut next = Vec::new();
    for (slot, army) in state.armies.iter().enumerate() {
        let out = army.owner == 0 && army.units.iter().any(|&u| u > 0) && state.tiles[usize::from(army.tile)].city == NONE;
        if !out || site(state, army.tile) {
            continue;
        }
        let run = seen.idle.iter().find(|&&(a, t, _)| usize::from(a) == slot && t == army.tile).map_or(1, |&(_, _, n)| n + 1);
        seen.longest_idle = seen.longest_idle.max(run);
        next.push((slot as u8, army.tile, run));
    }
    seen.idle = next;
}

/// At a turn's end with Orders left: no army out of supply that had a legal step back into it, and no ruin in the notes
/// (they name one only while an army has a step toward it, so one left means a step was passed over).
fn check_turn_end(state: &MatchState, seen: &mut Seen) {
    if state.realms[0].orders_left == 0 {
        return;
    }
    let cols = state.header.cols;
    let supplied_at = |to: u16| (0..state.tile_count() as u16).any(|x| state.tiles[usize::from(x)].owner == 0 && engine::map::hex::distance(cols, x, to) <= SUPPLY_RANGE);
    let way_back = |a: u8| (0..state.tile_count() as u16).any(|to| supplied_at(to) && check(state, 0, &Order::Move { army: a, to, half: false }, state.header.round_started_at).is_ok());
    let out = (0..MAX_ARMIES as u8).find(|&a| {
        let army = &state.armies[usize::from(a)];
        army.owner == 0 && army.units.iter().any(|&u| u > 0) && !engine::round::supplied(state, a) && way_back(a)
    });
    if let Some(army) = out {
        seen.parked.push(format!("round {}: army {army} out of supply", state.header.round));
    }
    let mut notes = Vec::new();
    bots::counsel(state, 0, &mut notes);
    if let Some(note) = notes.iter().find(|n| n.starts_with("A ruin lies at")) {
        seen.ruin_unfollowed.push(format!("round {}: \"{note}\" with Orders left", state.header.round));
    }
}

fn advised_turn(state: &mut MatchState, now: i64, seen: &mut Seen) {
    let round = state.header.round;
    for _ in 0..STEP_LIMIT {
        if state.header.phase != PLAYING || state.realms[0].ended != 0 || state.header.round != round {
            return;
        }
        check_plan(state, 0, now, seen);
        let plan = bots::advise(state, 0, now);
        let order = plan.iter().find(|a| !a.grave && a.order != Order::EndTurn).map_or(Order::EndTurn, |a| a.order);
        if order == Order::EndTurn {
            seen.wasted.extend(useful_left(state, now));
            track_idle(state, seen);
            seen.ruins_left.extend(ruin_left(state, now));
            check_turn_end(state, seen);
        }
        if apply(state, 0, order, now).is_err() {
            seen.refused += 1;
            let _ = apply(state, 0, Order::EndTurn, now);
        }
        if order == Order::EndTurn {
            return;
        }
    }
    panic!("seat 0 took {STEP_LIMIT} steps in round {round}");
}

fn bot_turn(state: &mut MatchState, seat: u8, now: i64, seen: &mut Seen) {
    check_plan(state, seat, now, seen);
    house_turn(state, seat, now);
}

fn play(index: u32) -> Seen {
    let mut state = new_match(index);
    let mut seen = Seen::default();
    let n = state.seat_count() as u8;
    for _ in 0..usize::from(state.header.rounds_total) + 2 {
        if state.header.phase != PLAYING {
            break;
        }
        let (round, now) = (state.header.round, state.header.round_started_at);
        for k in 0..n {
            let seat = (round % n + k) % n;
            if state.header.phase != PLAYING || !state.is_living(seat) || state.realms[usize::from(seat)].ended != 0 {
                continue;
            }
            if seat == 0 {
                advised_turn(&mut state, now, &mut seen);
            } else {
                bot_turn(&mut state, seat, now, &mut seen);
            }
        }
        if seen.second_city.is_none() && state.cities.iter().filter(|c| c.owner == 0).count() >= 2 {
            seen.second_city = Some(round);
        }
        if state.header.phase == PLAYING && round_ready(&state, now) {
            advance_round(&mut state, now).expect("advance");
        }
    }
    assert_eq!(state.header.phase, FINISHED, "match {index} did not finish");
    seen
}

/// The matches, played once for every test.
fn all() -> &'static [Seen] {
    static RUNS: OnceLock<Vec<Seen>> = OnceLock::new();
    RUNS.get_or_init(|| (0..MATCHES).map(play).collect())
}

#[test]
fn following_counsel_is_never_refused_even_past_a_grave_entry() {
    let runs = all();
    let grave: u32 = runs.iter().map(|s| s.grave_plans).sum();
    assert!(grave > 0, "no plan in {MATCHES} matches held a grave entry, so the test proves nothing");
    assert_eq!(runs.iter().map(|s| s.stranded).sum::<u32>(), 0, "a plan stopped fitting with or without its grave entries");
    assert_eq!(runs.iter().map(|s| s.refused).sum::<u32>(), 0);
}

#[test]
fn turns_end_with_orders_left_only_when_no_build_or_upgrade_is_legal() {
    let wasted: Vec<&String> = all().iter().flat_map(|s| &s.wasted).collect();
    assert!(wasted.is_empty(), "{wasted:?}");
}

/// Guards against settling breaking down for adviser-led seats. It passes with the house bots' site floors too; the
/// advisers' lower floors and detour are pinned by `sites::tests`.
#[test]
fn adviser_led_seats_still_found_a_second_city_in_most_matches() {
    let runs = all();
    let by_five = runs.iter().filter(|s| s.second_city.is_some_and(|r| r <= 5)).count();
    let by_end = runs.iter().filter(|s| s.second_city.is_some()).count();
    assert!(by_five >= 12, "second city by round 5 in {by_five} of {MATCHES}");
    assert!(by_end >= 15, "second city by the end in {by_end} of {MATCHES}");
}

#[test]
fn the_notes_name_the_city_site_the_plan_marches_to() {
    let runs = all();
    let pairs: u32 = runs.iter().map(|s| s.site_pairs).sum();
    let wrong: Vec<&String> = runs.iter().flat_map(|s| &s.site_mismatch).collect();
    assert!(pairs > 0, "no plan marched to a site while a note named one, so the test proves nothing");
    assert!(wrong.is_empty(), "{} of {pairs}: {wrong:#?}", wrong.len());
}

#[test]
fn notes_never_name_a_city_site_the_engine_would_refuse() {
    let runs = all();
    let notes: u32 = runs.iter().map(|s| s.site_notes).sum();
    let bad: Vec<&String> = runs.iter().flat_map(|s| &s.bad_sites).collect();
    assert!(notes > 0, "no note named a site, so the test proves nothing");
    assert!(bad.is_empty(), "{} of {notes}: {bad:#?}", bad.len());
}

#[test]
fn decisions_come_first_and_routine_entries_fit_without_them() {
    let runs = all();
    let plans: u32 = runs.iter().map(|s| s.decision_plans).sum();
    let wrong: Vec<&String> = runs.iter().flat_map(|s| &s.misordered).collect();
    assert!(plans > 0, "no plan held a decision, so the test proves nothing");
    assert!(wrong.is_empty(), "{wrong:#?}");
    assert_eq!(runs.iter().map(|s| s.stranded).sum::<u32>(), 0, "a plan stopped fitting with its decisions skipped");
}

#[test]
fn at_war_no_plan_entry_empties_a_city() {
    let wrong: Vec<&String> = all().iter().flat_map(|s| &s.emptied_at_war).collect();
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[test]
fn no_offer_goes_to_a_realm_that_refused_it_in_the_last_three_rounds() {
    let wrong: Vec<&String> = all().iter().flat_map(|s| &s.re_offers).collect();
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[test]
fn with_orders_left_no_army_stays_out_of_supply_and_a_named_ruin_gets_a_step() {
    let parked: Vec<&String> = all().iter().flat_map(|s| &s.parked).collect();
    let ruins: Vec<&String> = all().iter().flat_map(|s| &s.ruin_unfollowed).collect();
    assert!(parked.is_empty(), "{parked:#?}");
    assert!(ruins.is_empty(), "{ruins:#?}");
}

#[test]
fn no_turn_ends_with_orders_left_while_a_field_army_could_take_a_ruin() {
    let left: Vec<&String> = all().iter().flat_map(|s| &s.ruins_left).collect();
    assert!(left.is_empty(), "{left:#?}");
}

#[test]
fn a_plan_that_would_go_to_war_leaves_that_realms_offer_to_the_agent() {
    let runs = all();
    let offers: u32 = runs.iter().map(|s| s.offers).sum();
    let refused: Vec<&String> = runs.iter().flat_map(|s| &s.offers_refused).collect();
    assert!(offers > 0, "no grave plan could be re-read with an offer, so the test proves nothing");
    assert!(refused.is_empty(), "{} of {offers}: {refused:#?}", refused.len());
}

#[test]
fn an_army_with_nothing_to_do_does_not_stand_idle_in_the_field() {
    let longest = all().iter().map(|s| s.longest_idle).max().unwrap_or(0);
    assert!(longest <= 2, "an army stood still outside the seat's cities for {longest} turns with Orders unspent");
}


/// Guards against hidden randomness inside one build: hash-map order (seeded per map and per thread) or the wall clock.
/// It does not pin the plan across builds; `house.rs` pins the house bots that way.
#[test]
fn one_state_read_in_two_threads_gives_the_same_plan() {
    let mut state = new_match(3);
    let mut seen = Seen::default();
    let read = |state: &MatchState, seat: u8, now: i64| -> Vec<(Order, String)> {
        bots::advise(state, seat, now).into_iter().map(|x| (x.order, x.because)).collect()
    };
    for _ in 0..4 {
        let now = state.header.round_started_at;
        for seat in 0..4u8 {
            let mut copy = engine::boxed_zeroed();
            *copy = *state;
            let other = std::thread::spawn(move || read(&copy, seat, now)).join().expect("thread");
            assert_eq!(read(&state, seat, now), other, "seat {seat} round {}", state.header.round);
        }
        for seat in 0..4u8 {
            if state.realms[usize::from(seat)].ended == 0 {
                bot_turn(&mut state, seat, now, &mut seen);
            }
        }
        if round_ready(&state, now) {
            advance_round(&mut state, now).expect("advance");
        }
    }
}
