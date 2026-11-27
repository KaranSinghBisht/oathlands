//! Follows one match event by event and round by round, recording what the report and the story need.
use engine::data::{ALLIANCE, AT_WAR, TRUCE};
use engine::event::*;
use engine::*;

use crate::runner::MatchResult;

/// Rounds that count as the mid-game for "every realm has a rival".
pub const MID_GAME: core::ops::RangeInclusive<u8> = 5..=14;

#[derive(Default)]
pub struct Tracker {
    seq: u32,
    leader: Option<u8>,
    pub lead_changes: u32,
    /// Lines of the match story, when one is being told.
    pub story: Option<Vec<String>>,
    /// Pillages this round for the story, per raider and victim: (round, raider, victim, holdings, gold).
    raids: Vec<(u8, u8, u8, u16, u16)>,
}

impl Tracker {
    pub fn telling(story: bool) -> Self {
        Self { story: story.then(Vec::new), ..Default::default() }
    }

    pub fn scan(&mut self, state: &MatchState, result: &mut MatchResult) {
        let latest = state.header.event_seq;
        let oldest = latest.saturating_sub(CHRONICLE_LEN as u32).max(self.seq);
        for seq in oldest + 1..=latest {
            let event = state.chronicle[(seq as usize - 1) % CHRONICLE_LEN];
            record(state, &event, result);
            if let Some(lines) = &mut self.story {
                if event.kind == PILLAGED {
                    tally(&mut self.raids, &event);
                } else if let Some(line) = crate::story::line(state, &event) {
                    lines.push(line);
                }
            }
        }
        self.seq = latest;
    }

    pub fn round_end(&mut self, state: &MatchState, result: &mut MatchResult) {
        let round = if state.header.phase == FINISHED {
            state.header.round
        } else {
            state.header.round.saturating_sub(1)
        };
        seat_marks(state, result, round);
        land_peak(state, result);
        treaty_counts(state, result);
        if round + 3 == state.header.rounds_total {
            result.betrayal_chance |= betrayal_chance(state);
        }
        let leader = (0..state.seat_count() as u8)
            .filter(|&s| state.is_living(s))
            .max_by_key(|&s| (renown(state, s), std::cmp::Reverse(s)));
        if self.leader.is_some() && leader != self.leader {
            self.lead_changes += 1;
        }
        if let Some(lines) = &mut self.story {
            lines.extend(self.raids.drain(..).map(|r| crate::story::raids(state, r)));
            lines.extend(crate::story::round_close(state, round, leader != self.leader));
        }
        self.leader = leader;
    }
}

fn tally(raids: &mut Vec<(u8, u8, u8, u16, u16)>, e: &Event) {
    match raids.iter_mut().find(|r| r.0 == e.round && r.1 == e.seat && r.2 == e.other) {
        Some(r) => {
            r.3 += 1;
            r.4 += e.a;
        }
        None => raids.push((e.round, e.seat, e.other, 1, e.a)),
    }
}

fn record(state: &MatchState, event: &Event, result: &mut MatchResult) {
    let round = event.round;
    match event.kind {
        BATTLE_WON | BATTLE_LOST => {
            result.first_battle.get_or_insert(round);
            result.battles += 1;
        }
        CITY_CAPTURED => {
            result.first_capture.get_or_insert(round);
            result.captures += 1;
            result.capital_falls += u32::from(event.a == engine::data::CAPITAL_RENOWN);
        }
        WAR_DECLARED => {
            result.first_war.get_or_insert(round);
            result.wars += 1;
        }
        OATH_BROKEN => {
            result.first_war.get_or_insert(round);
            result.wars += 1;
            result.oaths_broken += 1;
            let chancellor = state.seats[usize::from(event.seat)].temperament == bots::profile::CHANCELLOR;
            if chancellor && round + 2 >= state.header.rounds_total {
                result.betrayals += 1;
                result.betrayer = Some(event.seat);
            }
        }
        PILLAGED => result.pillages += 1,
        TREATY_SIGNED => result.treaties += 1,
        FIRST_CONTACT => {
            result.first_contact.get_or_insert(round);
        }
        REALM_ELIMINATED => {
            result.eliminations += 1;
            if let Some(s) = result.seats.get_mut(usize::from(event.seat)) {
                s.eliminated.get_or_insert(round);
            }
        }
        _ => {}
    }
}

fn seat_marks(state: &MatchState, result: &mut MatchResult, round: u8) {
    for s in &mut result.seats {
        let i = usize::from(s.seat);
        let cities = state.cities.iter().filter(|c| c.owner == s.seat).count();
        if cities >= 2 {
            s.second_city.get_or_insert(round);
        }
        if state.realms[i].age >= 2 {
            s.age2.get_or_insert(round);
        }
        if state.realms[i].age >= 3 {
            s.age3.get_or_insert(round);
        }
        let at_war = (0..state.seat_count()).any(|o| state.stances[i][o].kind == AT_WAR);
        if MID_GAME.contains(&round) && state.is_living(s.seat) && at_war {
            s.war_rounds += 1;
        }
    }
}

fn land_peak(state: &MatchState, result: &mut MatchResult) {
    let land = u32::from(state.header.land_tiles.max(1));
    let peak = (0..state.seat_count() as u8)
        .map(|s| state.tiles[..state.tile_count()].iter().filter(|t| t.owner == s && t.terrain <= 3).count() as u32)
        .max()
        .unwrap_or(0);
    result.land_peaks.push((peak * 100 / land) as u8);
}

/// Alliances, truces and wars alive between pairs of living realms at the end of the round.
fn treaty_counts(state: &MatchState, result: &mut MatchResult) {
    let n = state.seat_count();
    let mut counts = [0u8; 3];
    let mut most = 0u8;
    for a in 0..n {
        if !state.is_living(a as u8) {
            continue;
        }
        let mut mine = 0u8;
        for b in 0..n {
            let kind = state.stances[a][b].kind;
            mine += u8::from(kind == ALLIANCE && a != b);
            if b <= a || !state.is_living(b as u8) {
                continue;
            }
            match kind {
                ALLIANCE => counts[0] += 1,
                TRUCE => counts[1] += 1,
                AT_WAR => counts[2] += 1,
                _ => {}
            }
        }
        most = most.max(mine);
    }
    result.alliances.push(counts[0]);
    result.truces.push(counts[1]);
    result.war_pairs.push(counts[2]);
    result.most_alliances = result.most_alliances.max(most);
}

/// A Chancellor going into the last three rounds behind the leader, within one capital's Renown, and with
/// a sworn partner it could turn on.
fn betrayal_chance(state: &MatchState) -> bool {
    let n = state.seat_count() as u8;
    let top = (0..n).filter(|&s| state.is_living(s)).map(|s| renown(state, s)).max().unwrap_or(0);
    (0..n).any(|s| {
        let i = usize::from(s);
        let sworn = (0..n).any(|o| matches!(state.stances[i][usize::from(o)].kind, TRUCE | ALLIANCE));
        let mine = renown(state, s);
        state.is_living(s)
            && state.seats[i].temperament == bots::profile::CHANCELLOR
            && state.realms[i].oaths_broken == 0
            && sworn
            && mine < top
            && top - mine <= i32::from(engine::data::CAPITAL_RENOWN)
    })
}
