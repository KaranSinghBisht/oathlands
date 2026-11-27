//! `--story INDEX`: the key events of one match, round by round, in plain sentences.
use engine::data::{ALLIANCE, AT_WAR, TRUCE, WONDER};
use engine::event::*;
use engine::*;

fn realm(state: &MatchState, seat: u8) -> String {
    let i = usize::from(seat);
    match state.seats.get(i) {
        Some(s) if i < state.seat_count() => format!(
            "{} ({})",
            strings::realm_name(s.realm),
            strings::get(&strings::TEMPERAMENT_IDS, usize::from(s.temperament))
        ),
        _ => "someone".into(),
    }
}

fn name(state: &MatchState, seat: u8) -> &'static str {
    state.seats.get(usize::from(seat)).map_or("someone", |s| strings::realm_name(s.realm))
}

fn tile(state: &MatchState, t: u16) -> String {
    bots::names::tile_id(state.header.cols, t)
}

/// One sentence for a key event, or `None` for the routine ones.
pub fn line(state: &MatchState, e: &Event) -> Option<String> {
    let (me, them) = (name(state, e.seat), name(state, e.other));
    let text = match e.kind {
        WAR_DECLARED => format!("{} declares war on {}.", realm(state, e.seat), realm(state, e.other)),
        OATH_BROKEN => format!("{} BREAKS ITS OATH to {} and attacks (−{} Renown).", realm(state, e.seat), them, e.a),
        TREATY_SIGNED => treaty(state, e),
        ALLIANCE_RENOUNCED => format!("{me} renounces its alliance with {them}."),
        BATTLE_WON | BATTLE_LOST => battle(state, e),
        CITY_CAPTURED => capture(state, e),
        REALM_ELIMINATED => format!("{} is wiped from the map.", realm(state, e.seat)),
        AGE_ADVANCED => format!("{me} enters the {}.", strings::get(&strings::AGE_NAMES, usize::from(e.a).saturating_sub(1))),
        BUILT if u8::try_from(e.a).ok() == Some(WONDER) => {
            format!("{me} raises {}.", strings::get(&strings::WONDER_NAMES, usize::from(e.other)))
        }
        TRIBUTE_SENT => format!("{me} pays {them} {} {} in tribute.", e.a, strings::get(&strings::RESOURCE_IDS, usize::from(e.tile))),
        _ => return None,
    };
    Some(format!("  r{:>2}  {text}", e.round))
}

fn treaty(state: &MatchState, e: &Event) -> String {
    let (me, them) = (name(state, e.seat), name(state, e.other));
    let entry = state.stances[usize::from(e.seat)][usize::from(e.other)];
    match u8::try_from(e.a).unwrap_or(0) {
        ALLIANCE => format!("{me} and {them} swear an ALLIANCE."),
        TRUCE => format!("{me} and {them} swear a truce until round {}.", entry.ends_round),
        _ => format!("{me} and {them} sign a treaty."),
    }
}

fn battle(state: &MatchState, e: &Event) -> String {
    let lost = e.a & 0xFF;
    let killed = e.a >> 8;
    let place = tile(state, e.tile);
    let city = state.tiles.get(usize::from(e.tile)).map_or(NONE, |t| t.city);
    let at = if city != NONE { format!("{} ({place})", bots::names::city_name(state, city)) } else { place };
    let (me, them) = (name(state, e.seat), name(state, e.other));
    if e.kind == BATTLE_WON {
        format!("{me} beats {them} at {at}: loses {lost}, kills {killed}.")
    } else {
        format!("{me} is thrown back by {them} at {at}: loses {lost}, kills {killed}.")
    }
}

fn capture(state: &MatchState, e: &Event) -> String {
    let city = state.tiles.get(usize::from(e.tile)).map_or(NONE, |t| t.city);
    let city_name = bots::names::city_name(state, city);
    let capital = if e.a == engine::data::CAPITAL_RENOWN { " — A CAPITAL FALLS" } else { "" };
    format!(
        "{} CAPTURES {city_name} from {}{capital} (+{} Renown).",
        name(state, e.seat),
        name(state, e.other),
        e.a
    )
}

/// One line for a round of pillage by one realm on another: (round, raider, victim, holdings, gold).
pub fn raids(state: &MatchState, (round, seat, other, count, gold): (u8, u8, u8, u16, u16)) -> String {
    let what = if count == 1 { "a holding".to_string() } else { format!("{count} holdings") };
    format!("  r{round:>2}  {} burns {what} of {} (+{gold} gold).", name(state, seat), name(state, other))
}

/// The line that closes a round: the standings when the lead changed, every sixth round, and at the end.
pub fn round_close(state: &MatchState, round: u8, lead_changed: bool) -> Vec<String> {
    let finished = state.header.phase == FINISHED;
    let mut out = Vec::new();
    if lead_changed || round % 6 == 0 || finished {
        out.push(format!("  ---- after round {round}: {}{}", standings(state), wars(state)));
    }
    if finished {
        let kind = strings::get(&strings::VICTORY_IDS, usize::from(state.header.victory_kind));
        out.push(format!(
            "  ==== {} wins by {kind} in round {}.",
            realm(state, state.header.winner_seat),
            state.header.round
        ));
    }
    out
}

fn standings(state: &MatchState) -> String {
    let ranks = bots::leaders(state);
    let list: Vec<String> = ranks.iter().map(|&s| format!("{} {}", name(state, s), renown(state, s))).collect();
    list.join(", ")
}

fn wars(state: &MatchState) -> String {
    let n = state.seat_count();
    let mut pairs = Vec::new();
    let mut pacts = Vec::new();
    for a in 0..n {
        for b in a + 1..n {
            let kind = state.stances[a][b].kind;
            let pair = format!("{}–{}", name(state, a as u8), name(state, b as u8));
            match kind {
                AT_WAR => pairs.push(pair),
                ALLIANCE => pacts.push(pair),
                _ => {}
            }
        }
    }
    let mut text = String::new();
    if !pairs.is_empty() {
        text += &format!(" | at war: {}", pairs.join(", "));
    }
    if !pacts.is_empty() {
        text += &format!(" | allied: {}", pacts.join(", "));
    }
    text
}

/// Prints the opening line of a story: who sits where.
pub fn opening(state: &MatchState) -> String {
    let list: Vec<String> = (0..state.seat_count() as u8).map(|s| realm(state, s)).collect();
    format!(
        "Story of a {}-realm {}-round match on a {}×{} map: {}.",
        state.seat_count(),
        state.header.rounds_total,
        state.header.cols,
        state.header.rows,
        list.join(", ")
    )
}
