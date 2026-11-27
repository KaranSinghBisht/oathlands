use crate::data::*;
use crate::event;
use crate::orders::{realm_id, stance, stock_cost};
use crate::sight::{has_wonder, refresh};
use crate::*;

pub(crate) enum Diplomatic {
    Offer {
        other: u8,
        kind: u8,
        rounds: u8,
    },
    Answer {
        other: u8,
        accept: bool,
        kind: u8,
        rounds: u8,
    },
    War {
        other: u8,
        before: u8,
    },
    Renounce {
        other: u8,
    },
    Tribute {
        other: u8,
        resource: usize,
        amount: u16,
    },
    Trade {
        give: usize,
        get: usize,
        cost: u16,
        received: u16,
    },
}

pub(crate) fn init_teams(state: &mut MatchState) {
    if state.header.mode != BANNERS {
        return;
    }
    for a in 0..state.seat_count() {
        for b in 0..a {
            if state.seats[a].team == state.seats[b].team {
                set_stance(state, a as u8, b as u8, ALLIANCE, 0);
            }
        }
    }
}

fn set_stance(state: &mut MatchState, a: u8, b: u8, kind: u8, duration: u8) {
    let round = state.header.round;
    let ends_round = if duration == 0 {
        0
    } else {
        round.saturating_add(duration)
    };
    let entry = Stance {
        kind,
        since_round: round,
        ends_round,
        offer_kind: 0,
        offer_rounds: 0,
        offer_expires_round: 0,
    };
    state.stances[usize::from(a)][usize::from(b)] = entry;
    state.stances[usize::from(b)][usize::from(a)] = entry;
}

pub(crate) fn meet(state: &mut MatchState, a: u8, b: u8, tile: u16) {
    if a == b || !state.is_living(b) || stance(state, a, b) != UNMET {
        return;
    }
    let kind = if state.header.mode == BANNERS {
        AT_WAR
    } else {
        PEACE
    };
    set_stance(state, a, b, kind, 0);
    event::append(state, a, event::FIRST_CONTACT, b, tile, u16::from(kind));
}

fn resource(index: u8) -> Result<usize, RuleError> {
    if usize::from(index) >= LORE {
        Err(RuleError::InvalidResource(index))
    } else {
        Ok(usize::from(index))
    }
}

fn counterpart(state: &MatchState, seat: u8, other: u8) -> Result<u8, RuleError> {
    if other == seat || !state.is_living(other) {
        return Err(RuleError::InvalidSeat(other));
    }
    let kind = stance(state, seat, other);
    if kind == UNMET {
        return Err(RuleError::Unmet(other));
    }
    Ok(kind)
}

pub(crate) fn validate(
    state: &MatchState,
    seat: u8,
    order: &Order,
) -> Result<Diplomatic, RuleError> {
    let other = counterparty(order)?;
    if state.header.mode == BANNERS && !matches!(order, Order::SendTribute { .. }) {
        return Err(RuleError::TeamDiplomacy);
    }
    let before = counterpart(state, seat, other)?;
    match *order {
        Order::ProposeTreaty { kind, rounds, .. }
            if (kind == TRUCE
                && matches!(before, PEACE | AT_WAR | TRUCE)
                && TRUCE_LENGTHS.contains(&rounds))
                || (kind == ALLIANCE && matches!(before, PEACE | TRUCE) && rounds == 0) =>
        {
            if offer_open(state, seat, other) {
                return Err(RuleError::OfferPending);
            }
            Ok(Diplomatic::Offer {
                other,
                kind,
                rounds,
            })
        }
        Order::AnswerTreaty { accept, .. } => answer(state, seat, other, accept),
        Order::DeclareWar { .. } if before == AT_WAR => Err(RuleError::AlreadyAtWar),
        Order::DeclareWar { .. } => Ok(Diplomatic::War { other, before }),
        Order::RenounceAlliance { .. } if before == ALLIANCE => {
            let since = state.stances[usize::from(seat)][usize::from(other)].since_round;
            if state.header.round.saturating_sub(since) < ALLIANCE_MIN_AGE {
                Err(RuleError::AllianceTooNew(ALLIANCE_MIN_AGE))
            } else {
                Ok(Diplomatic::Renounce { other })
            }
        }
        Order::SendTribute {
            resource: r,
            amount,
            ..
        } => {
            let resource = resource(r)?;
            verify_amount(state, seat, resource, amount, "tribute")?;
            Ok(Diplomatic::Tribute {
                other,
                resource,
                amount,
            })
        }
        _ => Err(RuleError::InvalidTreaty),
    }
}

/// An offer can't be revised while it stands, so an answer always signs the terms the answering realm read.
fn offer_open(state: &MatchState, seat: u8, other: u8) -> bool {
    let entry = &state.stances[usize::from(seat)][usize::from(other)];
    matches!(entry.offer_kind, TRUCE | ALLIANCE) && entry.offer_expires_round > state.header.round
}

fn counterparty(order: &Order) -> Result<u8, RuleError> {
    match *order {
        Order::ProposeTreaty { realm_seat, .. }
        | Order::AnswerTreaty { realm_seat, .. }
        | Order::DeclareWar { realm_seat }
        | Order::RenounceAlliance { realm_seat }
        | Order::SendTribute { realm_seat, .. } => Ok(realm_seat),
        _ => Err(RuleError::InvalidTreaty),
    }
}

fn answer(state: &MatchState, seat: u8, other: u8, accept: bool) -> Result<Diplomatic, RuleError> {
    let offer = state.stances[usize::from(other)][usize::from(seat)];
    if !matches!(offer.offer_kind, TRUCE | ALLIANCE)
        || offer.offer_expires_round <= state.header.round
    {
        return Err(RuleError::NoOffer);
    }
    Ok(Diplomatic::Answer {
        other,
        accept,
        kind: offer.offer_kind,
        rounds: offer.offer_rounds,
    })
}

fn verify_amount(
    state: &MatchState,
    seat: u8,
    resource: usize,
    amount: u16,
    purpose: &'static str,
) -> Result<(), RuleError> {
    if amount == 0 {
        return Err(RuleError::InvalidAmount);
    }
    let mut cost = [0; 5];
    cost[resource] = amount;
    stock_cost(&state.realms[usize::from(seat)].stock, cost, purpose)
}

pub(crate) fn trade(
    state: &MatchState,
    seat: u8,
    give: u8,
    get: u8,
    amount: u16,
) -> Result<Diplomatic, RuleError> {
    if !tiers::MARKET_TRADE || !tiers::DISTRICTS {
        return Err(RuleError::Disabled);
    }
    let give = resource(give)?;
    let get = resource(get)?;
    if give == get || amount == 0 {
        return Err(RuleError::InvalidAmount);
    }
    let realm = &state.realms[usize::from(seat)];
    if realm.techs[COIN] == 0 || !has_market(state, seat) {
        return Err(RuleError::NeedsMarket);
    }
    let left = TRADE_RECEIVE_LIMIT.saturating_sub(realm.traded_in);
    if amount > u16::from(left) {
        return Err(RuleError::TradeLimit(left));
    }
    let cost = if has_wonder(state, seat, EXCHANGE) {
        (amount * EXCHANGE_GIVE).div_ceil(EXCHANGE_RECEIVE)
    } else {
        amount * TRADE_RATIO
    };
    verify_amount(state, seat, give, cost, "a market trade")?;
    Ok(Diplomatic::Trade {
        give,
        get,
        cost,
        received: amount,
    })
}

pub fn has_market(state: &MatchState, seat: u8) -> bool {
    tiers::DISTRICTS
        && state.is_living(seat)
        && state.tiles[..state.tile_count()]
            .iter()
            .any(|t| t.owner == seat && t.improvement == MARKET)
}

fn clear_offer(entry: &mut Stance) {
    entry.offer_kind = 0;
    entry.offer_rounds = 0;
    entry.offer_expires_round = 0;
}

pub(crate) fn execute(state: &mut MatchState, seat: u8, action: Diplomatic) -> Event {
    let i = usize::from(seat);
    if !matches!(
        action,
        Diplomatic::Trade { .. } | Diplomatic::War { before: PEACE, .. }
    ) {
        state.realms[i].diplomacy_left = state.realms[i].diplomacy_left.saturating_sub(1);
    }
    match action {
        Diplomatic::Offer {
            other,
            kind,
            rounds,
        } => offer(state, seat, other, kind, rounds),
        Diplomatic::Answer {
            other,
            accept,
            kind,
            rounds,
        } => respond(state, seat, other, accept, kind, rounds),
        Diplomatic::War { other, before } => declare_war(state, seat, other, before),
        Diplomatic::Renounce { other } => {
            set_stance(state, seat, other, TRUCE, RENOUNCE_TRUCE);
            event::append(
                state,
                seat,
                event::ALLIANCE_RENOUNCED,
                other,
                NO_TILE,
                u16::from(RENOUNCE_TRUCE),
            )
        }
        Diplomatic::Tribute {
            other,
            resource,
            amount,
        } => tribute(state, seat, other, resource, amount),
        Diplomatic::Trade {
            give,
            get,
            cost,
            received,
        } => exchange(state, seat, give, get, cost, received),
    }
}

fn offer(state: &mut MatchState, seat: u8, other: u8, kind: u8, rounds: u8) -> Event {
    let entry = &mut state.stances[usize::from(seat)][usize::from(other)];
    entry.offer_kind = kind;
    entry.offer_rounds = rounds;
    entry.offer_expires_round = state.header.round.saturating_add(OFFER_LENGTH);
    event::append(
        state,
        seat,
        event::TREATY_OFFERED,
        other,
        NO_TILE,
        u16::from(kind),
    )
}

fn respond(
    state: &mut MatchState,
    seat: u8,
    other: u8,
    accept: bool,
    kind: u8,
    rounds: u8,
) -> Event {
    clear_offer(&mut state.stances[usize::from(other)][usize::from(seat)]);
    let outcome = if accept {
        set_stance(state, seat, other, kind, rounds);
        event::TREATY_SIGNED
    } else {
        event::TREATY_REFUSED
    };
    let event = event::append(state, seat, outcome, other, NO_TILE, u16::from(kind));
    if accept && kind == ALLIANCE {
        refresh(state);
    }
    event
}

fn exchange(
    state: &mut MatchState,
    seat: u8,
    give: usize,
    get: usize,
    cost: u16,
    received: u16,
) -> Event {
    let realm = &mut state.realms[usize::from(seat)];
    realm.stock[give] -= u32::from(cost);
    realm.stock[get] = realm.stock[get].saturating_add(u32::from(received));
    realm.traded_in = realm.traded_in.saturating_add(received as u8);
    event::append(state, seat, event::TRADED, get as u8, NO_TILE, received)
}

/// Aurevane's bonus applies to one inbound tribute a round, and never to tribute from a teammate or a sworn ally,
/// so resources passed back and forth inside a team cannot grow.
fn tribute_bonus(state: &MatchState, seat: u8, other: u8) -> bool {
    let teammates = state.header.mode == BANNERS && state.seats[usize::from(seat)].team == state.seats[usize::from(other)].team;
    realm_id(state, other) == REALM_0
        && state.realms[usize::from(other)].tribute_bonus_used == 0
        && stance(state, seat, other) != ALLIANCE
        && !teammates
}

fn tribute(state: &mut MatchState, seat: u8, other: u8, resource: usize, amount: u16) -> Event {
    let boosted = u32::from(amount) * REALM_0_TRIBUTE_PERCENT / 100;
    let recipient = if boosted > u32::from(amount) && tribute_bonus(state, seat, other) {
        state.realms[usize::from(other)].tribute_bonus_used = 1;
        boosted
    } else {
        u32::from(amount)
    };
    state.realms[usize::from(seat)].stock[resource] -= u32::from(amount);
    let stock = &mut state.realms[usize::from(other)].stock[resource];
    *stock = stock.saturating_add(recipient);
    event::append(
        state,
        seat,
        event::TRIBUTE_SENT,
        other,
        resource as u16,
        amount,
    )
}

fn declare_war(state: &mut MatchState, seat: u8, other: u8, before: u8) -> Event {
    set_stance(state, seat, other, AT_WAR, 0);
    if !matches!(before, TRUCE | ALLIANCE) {
        return event::append(state, seat, event::WAR_DECLARED, other, NO_TILE, 0);
    }
    let realm = &REALMS[usize::from(realm_id(state, seat))];
    let round = state.header.round;
    let breaker = &mut state.realms[usize::from(seat)];
    breaker.oaths_broken = breaker.oaths_broken.saturating_add(1);
    breaker.oath_penalty = breaker.oath_penalty.saturating_add(realm.oath_penalty);
    breaker.shaken_until = breaker
        .shaken_until
        .max(round.saturating_add(realm.shaken_rounds));
    state.realms[usize::from(other)].wronged_until[usize::from(seat)] =
        round.saturating_add(WRONGED_ROUNDS);
    event::append(
        state,
        seat,
        event::OATH_BROKEN,
        other,
        NO_TILE,
        realm.oath_penalty,
    )
}

pub(crate) fn expire(state: &mut MatchState) {
    let round = state.header.round;
    for a in 0..state.seat_count() {
        for b in 0..state.seat_count() {
            let entry = &mut state.stances[a][b];
            if entry.kind == TRUCE && entry.ends_round <= round {
                entry.kind = PEACE;
                entry.ends_round = 0;
                entry.since_round = round;
            }
            if entry.offer_kind != 0 && entry.offer_expires_round <= round {
                clear_offer(entry);
            }
        }
    }
}
