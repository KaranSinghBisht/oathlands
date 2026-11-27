use crate::data::*;
use crate::event;
use crate::orders::{pay, realm_id, stock_cost};
use crate::*;

pub(crate) enum Council {
    Research { track: usize, level: u8, cost: Cost },
    Advance { age: u8, cost: Cost },
}

pub fn research_cost(state: &MatchState, seat: u8, track: u8) -> Option<u16> {
    let realm = state.realms.get(usize::from(seat))?;
    let level = *realm.techs.get(usize::from(track))?;
    let mut cost = *TECH_COST.get(usize::from(level))?;
    if realm.techs[LORE_TRACK] >= 3 {
        cost = cost * SCHOLARSHIP_PERCENT / 100;
    }
    if realm_id(state, seat) == REALM_4 {
        cost = cost * REALM_4_RESEARCH_PERCENT / 100;
    }
    Some(cost)
}

pub fn next_age(state: &MatchState, seat: u8) -> Option<(u8, Cost)> {
    let realm = state.realms.get(usize::from(seat))?;
    let i = usize::from(realm.age.checked_sub(1)?);
    Some((*AGE_TECHS.get(i)?, *AGE_COST.get(i)?))
}

pub(crate) fn validate(state: &MatchState, seat: u8, order: &Order) -> Result<Council, RuleError> {
    let realm = &state.realms[usize::from(seat)];
    if let Order::Research { track } = *order {
        let i = usize::from(track);
        let level = realm.techs.get(i).ok_or(RuleError::InvalidTrack(track))?;
        let mut cost = [0; 5];
        cost[LORE] = research_cost(state, seat, track).ok_or(RuleError::MaxTech)?;
        stock_cost(&realm.stock, cost, "research")?;
        return Ok(Council::Research {
            track: i,
            level: level + 1,
            cost,
        });
    }
    let (required, cost) = next_age(state, seat).ok_or(RuleError::MaxAge)?;
    let total: u16 = realm.techs.iter().copied().map(u16::from).sum();
    if total < u16::from(required) {
        return Err(RuleError::NeedsTechCount(required));
    }
    stock_cost(&realm.stock, cost, "advancing an age")?;
    Ok(Council::Advance {
        age: realm.age + 1,
        cost,
    })
}

pub(crate) fn execute(state: &mut MatchState, seat: u8, action: Council) -> Event {
    let rules = &mut state.realms[usize::from(seat)];
    rules.council_used = COUNCIL_ACTIONS;
    match action {
        Council::Research { track, level, cost } => {
            pay(&mut rules.stock, cost);
            rules.techs[track] = level;
            if track == CROWN_TRACK && level == 4 {
                for i in 0..MAX_CITIES {
                    if state.cities[i].owner == seat && state.cities[i].level == 2 {
                        crate::orders::city::claim(state, i);
                    }
                }
            }
            let event = event::append(
                state,
                seat,
                event::RESEARCHED,
                track as u8,
                NO_TILE,
                u16::from(level),
            );
            crate::sight::refresh(state);
            event
        }
        Council::Advance { age, cost } => {
            pay(&mut rules.stock, cost);
            rules.age = age;
            event::simple(state, seat, event::AGE_ADVANCED, u16::from(age))
        }
    }
}
