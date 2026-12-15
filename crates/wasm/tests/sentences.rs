//! Every chronicle sentence, rendered once for a spectator (third person) and once for the realm it names: the
//! article before a vowel, "your" for the viewer, and unit counts in the right number.
mod common;

use common::*;
use engine::data::*;
use engine::*;

const VIEWER: u8 = 0;
const ACTOR: u8 = 1;

/// A small value for `other` and `a` that each kind reads sensibly (a unit, a track, a resource, a level).
fn event(state: &MatchState, kind: u8, a: u16) -> Event {
    let other = if wasm::events::other_is_seat(kind) { VIEWER } else { 1 };
    Event { seq: 1, round: state.header.round, seat: ACTOR, kind, other, tile: state.cities[0].tile, a }
}

fn words(text: &str) -> Vec<String> {
    text.split(|c: char| c.is_whitespace() || c == '(' || c == ')').filter(|w| !w.is_empty()).map(String::from).collect()
}

fn vowel_sound(word: &str) -> bool {
    word.starts_with(['a', 'e', 'i', 'o', 'u', 'A', 'E', 'I', 'O', 'U', '8']) || word.starts_with("11") || word.starts_with("18")
}

/// "a" never before a vowel sound, "an" only before one.
fn articles_agree(text: &str) {
    let w = words(text);
    for pair in w.windows(2) {
        match pair[0].as_str() {
            "a" | "A" => assert!(!vowel_sound(&pair[1]), "{text:?}"),
            "an" | "An" => assert!(vowel_sound(&pair[1]), "{text:?}"),
            _ => {}
        }
    }
}

fn has_word(text: &str, word: &str) -> bool {
    words(&text.to_lowercase()).iter().any(|w| w.trim_matches(|c: char| !c.is_alphanumeric()) == word)
}

#[test]
fn every_event_kind_reads_well_for_a_spectator_and_for_the_realm_it_names() {
    let state = new_match(4, NONE, 9);
    for kind in 0..wasm::events::KIND_IDS.len() as u8 {
        for a in [1u16, 2, 3, 8] {
            let e = event(&state, kind, a);
            let third = wasm::events::sentence(&state, &e, NONE);
            let mine = wasm::events::sentence(&state, &e, VIEWER);
            for text in [&third, &mine] {
                articles_agree(text);
                assert!(!text.contains("you's") && !text.contains("you'"), "{text:?}");
                assert!(!text.contains("the world"), "{text:?}");
            }
            assert!(!has_word(&third, "you") && !has_word(&third, "your"), "a spectator line names no 'you': {third:?}");
            if wasm::events::other_is_seat(kind) {
                assert!(has_word(&mine, "you") || has_word(&mine, "your"), "addressed to the viewer: {mine:?}");
            }
        }
    }
}

#[test]
fn possessives_say_your_and_name_the_realm_for_spectators() {
    let state = new_match(4, NONE, 9);
    let name = wasm::text::realm_of(&state, VIEWER);
    let refused = event(&state, event::TREATY_REFUSED, u16::from(TRUCE));
    assert!(wasm::events::sentence(&state, &refused, VIEWER).contains("refused your offer of a truce"));
    assert!(wasm::events::sentence(&state, &refused, NONE).contains(&format!("refused {name}'s offer")));
    let burned = event(&state, event::PILLAGED, 10);
    assert!(wasm::events::sentence(&state, &burned, VIEWER).contains("burned your holding"));
    assert!(wasm::events::sentence(&state, &burned, NONE).contains(&format!("burned {name}'s holding")));
}

#[test]
fn every_improvement_and_level_takes_the_right_article() {
    let state = new_match(4, NONE, 9);
    for what in [FARM, LUMBER, MINE, FORT, MARKET, ACADEMY, BARRACKS] {
        let text = wasm::events::sentence(&state, &event(&state, event::BUILT, u16::from(what)), NONE);
        articles_agree(&text);
    }
    assert!(wasm::events::sentence(&state, &event(&state, event::BUILT, u16::from(ACADEMY)), NONE).contains("an academy"));
    for level in 1..=3u16 {
        articles_agree(&wasm::events::sentence(&state, &event(&state, event::CITY_UPGRADED, level), NONE));
    }
    let renounced = wasm::events::sentence(&state, &event(&state, event::ALLIANCE_RENOUNCED, 8), NONE);
    assert!(renounced.contains("an 8-round truce"), "{renounced}");
}

#[test]
fn unit_counts_agree_in_number() {
    let state = new_match(4, NONE, 9);
    let realm = state.seats[usize::from(ACTOR)].realm;
    let one = wasm::events::sentence(&state, &event(&state, event::RECRUITED, 1), NONE);
    assert!(one.contains(&format!("raised 1 {} ", strings::unit_name_one(realm, 1))), "{one}");
    let three = wasm::events::sentence(&state, &event(&state, event::RECRUITED, 3), NONE);
    assert!(three.contains(&format!("raised 3 {} ", strings::unit_name(realm, 1))), "{three}");
    let ruin = |a| wasm::events::sentence(&state, &Event { other: 5, ..event(&state, event::RUIN_TAKEN, a) }, NONE);
    assert!(ruin(1).contains(&format!("found 1 {} in", strings::unit_name_one(realm, FOOT))), "{}", ruin(1));
    assert!(ruin(3).contains(&format!("found 3 {} in", strings::unit_name(realm, FOOT))), "{}", ruin(3));
    let mut levy = new_match(4, NONE, 9);
    levy.seats[usize::from(ACTOR)].realm = REALM_6;
    let found = wasm::events::sentence(&levy, &Event { other: 5, ..event(&levy, event::RUIN_TAKEN, 3) }, NONE);
    assert!(found.contains("found 3 Levy in"), "a ruin's troops are the realm's own foot: {found}");
}

#[test]
fn a_team_victory_is_told_to_a_member_as_its_own_banner() {
    let mut state = new_match(4, NONE, 9);
    state.header.mode = BANNERS;
    for (seat, team) in [(0usize, 0u8), (1, 1), (2, 0), (3, 1)] {
        state.seats[seat].team = team;
    }
    let won = Event { seat: NONE, other: 0, ..event(&state, event::MATCH_WON, 3) };
    let mate = wasm::text::realm_of(&state, 2);
    let mine = wasm::events::sentence(&state, &won, VIEWER);
    assert_eq!(mine, format!("Your banner, with {mate}, won the crown by renown."));
    let third = wasm::events::sentence(&state, &won, NONE);
    assert!(third.starts_with("The banner of ") && !has_word(&third, "you"), "{third}");
    let rival = wasm::events::sentence(&state, &won, ACTOR);
    assert!(rival.contains(&format!("The banner of {} and {mate}", wasm::text::realm_of(&state, 0))), "{rival}");
    let mut three = new_match(6, NONE, 9);
    three.header.mode = BANNERS;
    for seat in 0..6 {
        three.seats[seat].team = (seat % 2) as u8;
    }
    let won = Event { seat: NONE, other: 0, ..event(&three, event::MATCH_WON, 3) };
    let names: Vec<&str> = [0u8, 2, 4].iter().map(|&s| wasm::text::realm_of(&three, s)).collect();
    let line = wasm::events::sentence(&three, &won, NONE);
    assert_eq!(line, format!("The banner of {}, {} and {} won the crown by renown.", names[0], names[1], names[2]));
}
