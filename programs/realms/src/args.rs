use anchor_lang::prelude::*;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, Eq, PartialEq)]
pub struct ConfigArgs {
    pub mode: u8,
    pub team_size: u8,
    pub seats_total: u8,
    pub agents_required: u8,
    pub bots_fill: bool,
    pub map_size: u8,
    pub rounds_total: u8,
}

impl From<ConfigArgs> for engine::Config {
    fn from(cfg: ConfigArgs) -> Self {
        Self {
            mode: cfg.mode,
            team_size: cfg.team_size,
            seats_total: cfg.seats_total,
            agents_required: cfg.agents_required,
            bots_fill: cfg.bots_fill,
            map_size: cfg.map_size,
            rounds_total: cfg.rounds_total,
        }
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, Eq, PartialEq)]
pub enum OrderArgs {
    Move {
        army: u8,
        to: u16,
        half: bool,
    },
    Recruit {
        city: u8,
        unit: u8,
        count: u8,
    },
    Build {
        tile: u16,
        what: u8,
    },
    FoundCity {
        army: u8,
    },
    UpgradeCity {
        city: u8,
    },
    Research {
        track: u8,
    },
    AdvanceAge,
    ProposeTreaty {
        realm_seat: u8,
        kind: u8,
        rounds: u8,
    },
    AnswerTreaty {
        realm_seat: u8,
        accept: bool,
    },
    DeclareWar {
        realm_seat: u8,
    },
    RenounceAlliance {
        realm_seat: u8,
    },
    SendTribute {
        realm_seat: u8,
        resource: u8,
        amount: u16,
    },
    Trade {
        give: u8,
        get: u8,
        amount: u16,
    },
    EndTurn,
    Abdicate,
}

impl From<OrderArgs> for engine::Order {
    fn from(order: OrderArgs) -> Self {
        match order {
            OrderArgs::Move { army, to, half } => Self::Move { army, to, half },
            OrderArgs::Recruit { city, unit, count } => Self::Recruit { city, unit, count },
            OrderArgs::Build { tile, what } => Self::Build { tile, what },
            OrderArgs::FoundCity { army } => Self::FoundCity { army },
            OrderArgs::UpgradeCity { city } => Self::UpgradeCity { city },
            OrderArgs::Research { track } => Self::Research { track },
            OrderArgs::AdvanceAge => Self::AdvanceAge,
            OrderArgs::ProposeTreaty {
                realm_seat,
                kind,
                rounds,
            } => Self::ProposeTreaty {
                realm_seat,
                kind,
                rounds,
            },
            OrderArgs::AnswerTreaty { realm_seat, accept } => {
                Self::AnswerTreaty { realm_seat, accept }
            }
            OrderArgs::DeclareWar { realm_seat } => Self::DeclareWar { realm_seat },
            OrderArgs::RenounceAlliance { realm_seat } => Self::RenounceAlliance { realm_seat },
            OrderArgs::SendTribute {
                realm_seat,
                resource,
                amount,
            } => Self::SendTribute {
                realm_seat,
                resource,
                amount,
            },
            OrderArgs::Trade { give, get, amount } => Self::Trade { give, get, amount },
            OrderArgs::EndTurn => Self::EndTurn,
            OrderArgs::Abdicate => Self::Abdicate,
        }
    }
}

impl From<engine::Order> for OrderArgs {
    fn from(order: engine::Order) -> Self {
        match order {
            engine::Order::Move { army, to, half } => Self::Move { army, to, half },
            engine::Order::Recruit { city, unit, count } => Self::Recruit { city, unit, count },
            engine::Order::Build { tile, what } => Self::Build { tile, what },
            engine::Order::FoundCity { army } => Self::FoundCity { army },
            engine::Order::UpgradeCity { city } => Self::UpgradeCity { city },
            engine::Order::Research { track } => Self::Research { track },
            engine::Order::AdvanceAge => Self::AdvanceAge,
            engine::Order::ProposeTreaty {
                realm_seat,
                kind,
                rounds,
            } => Self::ProposeTreaty {
                realm_seat,
                kind,
                rounds,
            },
            engine::Order::AnswerTreaty { realm_seat, accept } => {
                Self::AnswerTreaty { realm_seat, accept }
            }
            engine::Order::DeclareWar { realm_seat } => Self::DeclareWar { realm_seat },
            engine::Order::RenounceAlliance { realm_seat } => Self::RenounceAlliance { realm_seat },
            engine::Order::SendTribute {
                realm_seat,
                resource,
                amount,
            } => Self::SendTribute {
                realm_seat,
                resource,
                amount,
            },
            engine::Order::Trade { give, get, amount } => Self::Trade { give, get, amount },
            engine::Order::EndTurn => Self::EndTurn,
            engine::Order::Abdicate => Self::Abdicate,
        }
    }
}
