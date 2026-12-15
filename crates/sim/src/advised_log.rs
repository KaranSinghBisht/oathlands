//! What seat 0 did with its turns: Orders left unspent, rounds with nothing on the map, armies walking back to
//! tiles they stood on, its second city and what it banked.
use engine::orders::MoveKind;
use engine::*;
use serde::Serialize;

/// Rounds an army's past tiles are remembered for the return count.
const MEMORY: u8 = 3;

#[derive(Clone, Debug, Default, Serialize)]
pub struct SeatLog {
    pub won: bool,
    pub rank: u8,
    pub renown: i32,
    /// Mean Renown and rank of the other seats.
    pub rivals_renown: f64,
    pub rivals_rank: f64,
    pub cities: u8,
    /// Tiles seat 0 owned at the end, and at its first turn.
    pub tiles: u16,
    pub start_tiles: u16,
    /// The round at whose end seat 0 first held two cities.
    pub second_city: Option<u8>,
    /// Orders left when seat 0 ended its turn, by round (index 0 is round 1).
    pub unspent: Vec<u8>,
    /// Rounds in which seat 0 gave no order that shows on the map (move, recruit, build, found, upgrade).
    pub idle_rounds: u8,
    /// Plain moves (not attacks, merges or pillages), and those onto a tile the army stood on in the previous
    /// three rounds, split by whether that tile is one of seat 0's cities.
    pub moves: u32,
    pub returns: u32,
    pub returns_home: u32,
    /// The first words of the advisers' reason for each return away from a city.
    pub return_reasons: std::collections::BTreeMap<String, u32>,
    pub banked: [u32; 5],
    pub rivals_banked: [f64; 5],
    /// Orders the engine refused, steps the turn took, plans with a grave entry passed over, turns cut short.
    pub refused: u32,
    pub steps: u32,
    pub grave_seen: u32,
    pub loops: u32,
    /// Plans read whose entries do not apply in order: all of them (`ungrave_unfit`), and with the grave entries
    /// left out as `follow_counsel` does (`delegable_unfit`).
    pub ungrave_unfit: u32,
    /// Time spent in `bots::advise` in this match, and its longest single call (native, release build).
    pub advise_micros: u64,
    pub advise_micros_max: u64,
    /// Every `bots::advise` call's time in microseconds.
    pub advise_calls: Vec<u32>,
    pub delegable_unfit: u32,
    /// Orders left at the end of a turn, by the most useful kind of legal order still open (`advised_left::KINDS`).
    pub left_by_kind: [u32; 9],
    /// Orders of the house bots the engine refused (relay order only: they plan from one snapshot).
    pub rivals_refused: u32,
    /// Play-test checks (`advised_checks`). Turn starts whose note names a city site; of those, sites the engine refuses on
    /// what the seat can see, and sites it refuses at all.
    pub note_views: u32,
    pub note_refused_seen: u32,
    pub note_refused_any: u32,
    /// Turn ends with Orders left, counted per army that could step onto an untaken ruin it knows.
    pub ruin_idle: u32,
    /// Turn ends in rounds 1–3 with no unit on the capital.
    pub empty_capital: u8,
    /// The round at whose end seat 0 no longer held its first capital.
    pub capital_lost: Option<u8>,
    /// Renown orders still legal when seat 0 ended its last turn (upgrade, wonder, founding, age).
    pub renown_left_last: u32,
    /// Plans whose routine entries do not apply in order once every diplomatic entry is skipped.
    pub routine_unfit: u32,
    /// Plans read whose war decision gives the shut-in reason (`bots::boxed`).
    pub shut_in_war: u32,
    /// Moves that left one of seat 0's cities with no unit, those made while at war, and cities lost in the round of
    /// such a move or the next.
    pub emptied: u32,
    pub emptied_at_war: u32,
    pub lost_after_empty: u32,
    /// Moves out of a city (other than strikes) while a visible enemy army stood within 4 tiles of it.
    pub threatened_exits: u32,
    /// Treaty offers in a plan to a realm that refused the same kind from seat 0 within the last 3 rounds.
    pub re_offers: u32,
    /// Turn ends with Orders left and an army of seat 0 out of supply.
    pub parked_unsupplied: u32,
    /// Trades that turned an age the Council could take into one it could not.
    pub age_trades: u32,
    /// Turns whose note names a ruin, and of those, turns with no move toward a ruin.
    pub ruin_notes: u32,
    pub ruin_notes_unfollowed: u32,
    /// Seat 0's last turn: Renown it gained, and Orders or trades it spent on what gives none (builds other than a
    /// wonder, recruits, trades).
    pub last_turn_renown: i32,
    pub last_turn_other: u32,
}

/// Watches seat 0 through one match.
#[derive(Default)]
pub struct Watch {
    pub log: SeatLog,
    /// (round, army, tile) for every tile an army of seat 0 stood on.
    trail: Vec<(u8, u8, u16)>,
    acted: bool,
    /// The advisers' reason for the order about to be applied (empty for house bots).
    pub because: String,
    capital: Option<u16>,
    /// (round, tile) of cities seat 0 emptied, watched for a fall.
    empties: Vec<(u8, u16)>,
    ruin_noted: bool,
    ruin_followed: bool,
    /// Diplomatic kinds the advisers' seat passes over (`--skip-diplomacy`), and whether it takes war (`--take-war`).
    pub skip: Vec<String>,
    pub take_war: bool,
}

impl Watch {
    /// Call at the start of seat 0's turn.
    pub fn turn_start(&mut self, state: &MatchState) {
        let round = state.header.round;
        self.acted = false;
        if round == state.header.rounds_total {
            self.log.last_turn_renown = -renown(state, 0);
        }
        if self.capital.is_none() {
            self.log.start_tiles = state.tiles[..state.tile_count()].iter().filter(|t| t.owner == 0).count() as u16;
            self.capital = state.cities.iter().find(|c| c.owner == 0 && c.capital != 0).map(|c| c.tile);
        }
        let mut notes = Vec::new();
        bots::counsel(state, 0, &mut notes);
        self.ruin_noted = notes.iter().any(|n| n.starts_with("A ruin lies at"));
        self.ruin_followed = false;
        self.log.ruin_notes += u32::from(self.ruin_noted);
        if let Some(site) = crate::advised_checks::noted_site(state, 0) {
            let (seen, any) = crate::advised_checks::site_refused(state, 0, site);
            self.log.note_views += 1;
            self.log.note_refused_seen += u32::from(seen);
            self.log.note_refused_any += u32::from(any);
        }
        for (slot, army) in state.armies.iter().enumerate() {
            if army.owner == 0 && army.units.iter().any(|&u| u > 0) {
                self.trail.push((round, slot as u8, army.tile));
            }
        }
    }

    /// Call just before seat 0's order is applied; `applied` is the engine's answer.
    pub fn order(&mut self, state: &MatchState, order: Order) {
        let round = state.header.round;
        match order {
            Order::EndTurn => {
                let i = usize::from(round.max(1) - 1);
                if self.log.unspent.len() <= i {
                    self.log.unspent.resize(i + 1, 0);
                }
                let left = state.realms[0].orders_left;
                self.log.unspent[i] = left;
                self.log.idle_rounds += u8::from(!self.acted);
                let now = state.header.round_started_at;
                if left > 0 {
                    let kind = crate::advised_left::best_left(state, 0, now);
                    self.log.left_by_kind[kind] += u32::from(left);
                    self.log.ruin_idle += crate::advised_checks::ruins_in_reach(state, 0, now);
                }
                if round <= 3 && crate::advised_checks::capital_garrison(state, 0) == Some(0) {
                    self.log.empty_capital += 1;
                }
                if left > 0 && (0..MAX_ARMIES as u8).any(|a| state.armies[usize::from(a)].owner == 0 && state.armies[usize::from(a)].units.iter().any(|&u| u > 0) && !engine::round::supplied(state, a)) {
                    self.log.parked_unsupplied += 1;
                }
                self.log.ruin_notes_unfollowed += u32::from(self.ruin_noted && !self.ruin_followed);
                if round == state.header.rounds_total {
                    self.log.renown_left_last = crate::advised_checks::renown_left(state, 0, now);
                    self.log.last_turn_renown += renown(state, 0);
                }
            }
            Order::Move { army, to, half } => {
                self.acted = true;
                self.ruin_followed |= self.because.starts_with("head for the ruin");
                self.track_move(state, round, army, to);
                self.track_exit(state, round, army, to, half);
            }
            Order::Recruit { .. } | Order::Build { .. } | Order::FoundCity { .. } | Order::UpgradeCity { .. } => {
                self.acted = true;
                let other = matches!(order, Order::Recruit { .. }) || matches!(order, Order::Build { what, .. } if what != engine::data::WONDER);
                self.log.last_turn_other += u32::from(other && round == state.header.rounds_total);
            }
            Order::Trade { give, amount, .. } => {
                self.log.last_turn_other += u32::from(round == state.header.rounds_total);
                self.log.age_trades += u32::from(crate::advised_checks::eats_age(state, 0, give, amount));
            }
            _ => {}
        }
    }

    fn track_exit(&mut self, state: &MatchState, round: u8, army: u8, to: u16, half: bool) {
        let Some(after) = crate::advised_checks::left_behind(state, 0, army, half) else {
            return;
        };
        let from = state.armies[usize::from(army)].tile;
        let strike = matches!(engine::move_kind(state, army, to), Ok(MoveKind::Attack));
        if !strike && crate::advised_checks::war_foe_near(state, 0, from, 4) {
            self.log.threatened_exits += 1;
        }
        if after == 0 {
            self.log.emptied += 1;
            let war = (1..state.seat_count()).any(|o| state.stances[0][o].kind == engine::data::AT_WAR);
            self.log.emptied_at_war += u32::from(war);
            self.empties.push((round, from));
        }
    }

    fn track_move(&mut self, state: &MatchState, round: u8, army: u8, to: u16) {
        if !matches!(engine::move_kind(state, army, to), Ok(MoveKind::Move | MoveKind::Explore)) {
            return;
        }
        self.log.moves += 1;
        let recent = self
            .trail
            .iter()
            .any(|&(r, a, t)| a == army && t == to && r < round && r + MEMORY >= round);
        if recent {
            self.log.returns += 1;
            let home = state.cities.iter().any(|c| c.owner == 0 && c.tile == to);
            self.log.returns_home += u32::from(home);
            if !home {
                let gist: String = self.because.split_whitespace().take(3).collect::<Vec<_>>().join(" ");
                *self.log.return_reasons.entry(gist).or_default() += 1;
            }
        }
        self.trail.push((round, army, to));
    }

    /// Call once every seat has played `round`, before it advances.
    pub fn round_end(&mut self, state: &MatchState, round: u8) {
        let lost = |&(_, t): &(u8, u16)| !state.cities.iter().any(|c| c.owner == 0 && c.tile == t);
        self.log.lost_after_empty += self.empties.iter().filter(|e| lost(e)).count() as u32;
        self.empties.retain(|e| !lost(e) && e.0 + 1 > round);
        let held = self.capital.is_none_or(|t| state.cities.iter().any(|c| c.owner == 0 && c.tile == t));
        if !held && self.log.capital_lost.is_none() {
            self.log.capital_lost = Some(round);
        }
        let cities = state.cities.iter().filter(|c| c.owner == 0).count();
        if cities >= 2 && self.log.second_city.is_none() {
            self.log.second_city = Some(round);
        }
    }
}

/// Seat ranks as the agent view gives them: winner first, then Renown, then land, then seat.
pub fn ranks(state: &MatchState) -> Vec<u8> {
    let n = state.seat_count() as u8;
    let tiles = |s: u8| state.tiles[..state.tile_count()].iter().filter(|t| t.owner == s).count();
    let mut order: Vec<u8> = (0..n).collect();
    order.sort_by_key(|&s| (!won(state, s), std::cmp::Reverse(renown(state, s)), std::cmp::Reverse(tiles(s)), s));
    let mut out = vec![0u8; usize::from(n)];
    for (i, &s) in order.iter().enumerate() {
        out[usize::from(s)] = i as u8 + 1;
    }
    out
}

pub fn won(state: &MatchState, seat: u8) -> bool {
    if state.header.mode == BANNERS {
        let team = state.seats[usize::from(seat)].team;
        return state.header.winner_team != NONE && team == state.header.winner_team;
    }
    state.header.winner_seat == seat
}

/// Fills the end-of-match fields.
pub fn finish(state: &MatchState, log: &mut SeatLog) {
    let ranks = ranks(state);
    let n = state.seat_count();
    let others = (n - 1).max(1) as f64;
    log.won = won(state, 0);
    log.rank = ranks[0];
    log.renown = renown(state, 0);
    log.rivals_renown = (1..n as u8).map(|s| f64::from(renown(state, s))).sum::<f64>() / others;
    log.rivals_rank = ranks[1..].iter().map(|&r| f64::from(r)).sum::<f64>() / others;
    log.cities = state.cities.iter().filter(|c| c.owner == 0).count() as u8;
    log.tiles = state.tiles[..state.tile_count()].iter().filter(|t| t.owner == 0).count() as u16;
    log.banked = state.realms[0].stock;
    for r in 0..5 {
        log.rivals_banked[r] = (1..n).map(|s| f64::from(state.realms[s].stock[r])).sum::<f64>() / others;
    }
}
