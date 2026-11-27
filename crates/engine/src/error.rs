use core::fmt;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RuleError {
    BadConfig,
    NotLobby,
    LobbyFull,
    InvalidCallsign,
    CallsignTaken,
    InvalidAuthority,
    InvalidSeat(u8),
    InvalidRealm(u8),
    RealmTaken(u8),
    LobbyNotReady,
    NotGenerating,
    MapCapacity,
    BadMap,
    NotPlaying,
    SeatEliminated,
    TurnEnded,
    RoundOver,
    RoundNotReady,
    NoOrders,
    NoCouncil,
    NoDiplomacy,
    InvalidTile(u16),
    InvalidArmy(u8),
    InvalidCity(u8),
    InvalidUnit(u8),
    InvalidImprovement(u8),
    InvalidTrack(u8),
    InvalidResource(u8),
    InvalidAmount,
    NotOwned,
    Impassable,
    NoPath,
    ClosedBorder(u8),
    CannotAttack(u8),
    Occupied,
    GuestInCity,
    CannotSplit,
    ArmyCap(u8),
    ArmySize(u8),
    RecruitLimit(u8),
    CityCap(u8),
    CityTooClose(u8),
    Capacity,
    WrongTerrain,
    AlreadyBuilt,
    NeedsAdjacentCity,
    NeedsTech {
        track: u8,
        level: u8,
    },
    NeedsAge(u8),
    NeedsTechCount(u8),
    MaxTech,
    MaxAge,
    MaxCity,
    Unmet(u8),
    InvalidTreaty,
    NoOffer,
    OfferPending,
    AlreadyAtWar,
    AllianceTooNew(u8),
    TeamDiplomacy,
    Disabled,
    NeedsMarket,
    TradeLimit(u8),
    Stock {
        resource: u8,
        needed: u16,
        have: u32,
        purpose: &'static str,
    },
}

impl fmt::Display for RuleError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        use RuleError::*;
        if let Some(message) = self.message() {
            return f.write_str(message);
        }
        match *self {
            InvalidSeat(i) => write!(f, "seat {i} is unavailable"),
            InvalidRealm(i) => write!(f, "realm {i} is invalid"),
            RealmTaken(i) => write!(f, "realm {i} is already taken"),
            InvalidTile(i) => write!(f, "tile {i} is outside the map"),
            InvalidArmy(i) => write!(f, "army {i} is unavailable"),
            InvalidCity(i) => write!(f, "city {i} is unavailable"),
            InvalidUnit(i) => write!(f, "unit type {i} is invalid"),
            InvalidImprovement(i) => write!(f, "improvement {i} is invalid"),
            InvalidTrack(i) => write!(f, "track {i} is invalid"),
            InvalidResource(i) => write!(f, "resource {i} cannot be exchanged"),
            ClosedBorder(i) => write!(f, "seat {i} has closed borders"),
            CannotAttack(i) => write!(f, "this army cannot attack seat {i}"),
            ArmyCap(n) => write!(f, "this realm has reached its cap of {n} armies"),
            ArmySize(n) => write!(f, "an army may contain at most {n} units"),
            RecruitLimit(n) => write!(f, "recruit between 1 and {n} units per Order"),
            CityCap(n) => write!(f, "this realm has reached its cap of {n} cities"),
            CityTooClose(n) => write!(f, "a new city must be at least {n} tiles from every city"),
            NeedsTech { track, level } => write!(f, "requires track {track} level {level}"),
            NeedsAge(n) => write!(f, "requires Age {n}"),
            NeedsTechCount(n) => write!(f, "requires {n} total tech levels"),
            Unmet(i) => write!(f, "this realm has yet to meet seat {i}"),
            RoundOver => write!(
                f,
                "this round's {} seconds are up; end_turn or wait for the next round",
                crate::data::TIMEOUT
            ),
            AllianceTooNew(n) => {
                write!(f, "an alliance must be at least {n} rounds old to renounce")
            }
            TradeLimit(n) => write!(
                f,
                "this realm can receive only {n} more units in trades this round"
            ),
            Stock {
                resource,
                needed,
                have,
                purpose,
            } => {
                let names = ["grain", "timber", "iron", "gold", "lore"];
                let name = names.get(usize::from(resource)).copied().unwrap_or("stock");
                write!(
                    f,
                    "not enough {name}: {purpose} costs {needed}, you have {have}"
                )
            }
            _ => f.write_str("invalid order"),
        }
    }
}

impl RuleError {
    fn message(self) -> Option<&'static str> {
        use RuleError::*;
        Some(match self {
            BadConfig => "invalid match configuration",
            NotLobby => "the match is outside the lobby",
            LobbyFull => "all agent seats are taken",
            InvalidCallsign => "a callsign must contain 1 to 24 UTF-8 bytes without control characters",
            CallsignTaken => "a realm with this callsign is already seated",
            InvalidAuthority => "the authority must be nonzero",
            LobbyNotReady => "the lobby is still waiting for seats or realm picks",
            NotGenerating => "the map is outside the generation phase",
            MapCapacity => "the map cannot fit the requested capitals at the minimum distance",
            BadMap => "the map dimensions or generation state are invalid",
            NotPlaying => "the match is outside the playing phase",
            SeatEliminated => "this seat has been eliminated",
            TurnEnded => "this realm has ended its turn",
            RoundNotReady => "the round is still open",
            NoOrders => "this realm has no Orders left this round",
            NoCouncil => "this realm has used its Council action this round",
            NoDiplomacy => "this realm has no diplomatic actions left this round",
            InvalidAmount => "the amount is invalid",
            NotOwned => "this realm does not own the target",
            Impassable => "the destination terrain is impassable to this army",
            NoPath => "the army cannot reach the destination this Order",
            Occupied => "the destination already has an army",
            GuestInCity => "an army may not stop in another realm's city unless it is attacking it",
            CannotSplit => "an army needs at least 2 units to split",
            Capacity => "there are no free slots",
            WrongTerrain => "the terrain does not support this improvement",
            AlreadyBuilt => "this tile or city already has that improvement",
            NeedsAdjacentCity => "this district requires an adjacent city you own",
            MaxTech => "this track is already at level 4",
            MaxAge => "this realm is already in Age 4",
            MaxCity => "this city is already level 3",
            InvalidTreaty => "this treaty is invalid for the current stance or duration",
            NoOffer => "there is no live treaty offer from that seat",
            OfferPending => {
                "this realm already has an open offer to that realm; wait for an answer or for it to lapse"
            }
            AlreadyAtWar => "the realms are already at war",
            TeamDiplomacy => "treaties and war declarations are fixed in Banners mode",
            Disabled => "this rule is disabled",
            NeedsMarket => "this realm needs a market",
            _ => return None,
        })
    }
}

impl core::error::Error for RuleError {}
