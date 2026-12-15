//! Reasons for treaty answers and proposals, wars, renunciations and tribute. Only met realms are named.
use std::format;
use std::string::String;

use engine::data::*;
use engine::*;

use crate::ctx::{stance_of, Ctx};
use crate::reasons::Step;
use crate::rivals;

pub(crate) fn reason(step: &Step, order: Order) -> String {
    match order {
        Order::ProposeTreaty { realm_seat, kind, rounds } => proposal(step, realm_seat, kind, rounds),
        Order::AnswerTreaty { realm_seat, accept } => answer(step, realm_seat, accept),
        Order::DeclareWar { realm_seat } => war(step, realm_seat),
        Order::RenounceAlliance { realm_seat } => {
            format!("the alliance with {} no longer serves you; end it with honour", step_realm(step, realm_seat))
        }
        Order::SendTribute { realm_seat, resource, amount } => format!(
            "pay {} {amount} {} to buy a truce in a war you are losing",
            step_realm(step, realm_seat),
            strings::get(&strings::RESOURCE_IDS, usize::from(resource))
        ),
        _ => "your advisers recommend it".into(),
    }
}

fn step_realm(step: &Step, other: u8) -> &'static str {
    strings::realm_name(step.sim.seats[usize::from(other)].realm)
}

/// A third realm named only if the seat has met it.
fn third(step: &Step, other: Option<u8>) -> String {
    match other {
        Some(o) if stance_of(step.known, step.seat, o) != UNMET => String::from(step_realm(step, o)),
        _ => String::from("the Renown leader"),
    }
}

fn proposal(step: &Step, other: u8, kind: u8, rounds: u8) -> String {
    let name = step_realm(step, other);
    if kind == ALLIANCE {
        let ctx = Ctx::new(step.sim, step.seat);
        let cause = rivals::common_cause(step.sim, &ctx, other);
        return format!("ally with {name} against {}, your common foe", third(step, cause));
    }
    if stance_of(step.sim, step.seat, other) == AT_WAR {
        return format!("the war with {name} is costing you; offer a truce");
    }
    format!("a sworn truce keeps {name}'s border quiet for {rounds} rounds")
}

fn answer(step: &Step, other: u8, accept: bool) -> String {
    let name = step_realm(step, other);
    let offer = step.sim.stances[usize::from(other)][usize::from(step.seat)].offer_kind;
    let at_war = stance_of(step.sim, step.seat, other) == AT_WAR;
    match (accept, offer, at_war) {
        (true, ALLIANCE, _) => format!("accept {name}'s alliance: you share a foe"),
        (true, _, true) => format!("accept {name}'s truce: this war is not worth more losses"),
        (true, _, false) => format!("accept {name}'s truce: you have no quarrel with them now"),
        (false, _, true) => format!("refuse {name}'s truce: you are winning this war"),
        (false, _, false) => format!("refuse {name}'s offer: an oath would tie your hands"),
    }
}

fn war(step: &Step, other: u8) -> String {
    let name = step_realm(step, other);
    let ally_at_war = rivals::others(step.sim, step.seat).any(|a| {
        stance_of(step.sim, step.seat, a) == ALLIANCE && stance_of(step.sim, a, other) == AT_WAR
    });
    match stance_of(step.sim, step.seat, other) {
        TRUCE | ALLIANCE => format!("breaks your oath to {name}: Oathbreaker, lost Renown; your call"),
        _ if ally_at_war => format!("your ally fights {name}; join its war if you choose"),
        _ if crate::ctx::Ctx::new(step.sim, step.seat).boxed => {
            format!("your land is shut in and {name} is in the way; war is how you grow, your call")
        }
        _ => format!("your advisers see a chance against {name}; war is your call"),
    }
}
