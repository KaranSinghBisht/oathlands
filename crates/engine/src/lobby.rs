use crate::data::*;
use crate::map::seeded;
use crate::*;

fn map_config(cfg: Config) -> Result<(u8, u8, u8), RuleError> {
    let size = match (cfg.map_size, cfg.seats_total) {
        (NONE, 2..=3) => 0,
        (NONE, 4..=5) => 1,
        (NONE, _) => 2,
        (size, _) => size,
    };
    let (cols, rows) = *MAP_DIMENSIONS
        .get(usize::from(size))
        .ok_or(RuleError::BadConfig)?;
    if cfg.seats_total > MAP_MAX_SEATS[usize::from(size)] {
        return Err(RuleError::MapCapacity);
    }
    Ok((size, cols, rows))
}

fn validate_config(cfg: Config) -> Result<(), RuleError> {
    let size = cfg.team_size;
    let valid_mode = match cfg.mode {
        CROWN => size <= 1,
        BANNERS if !tiers::BANNERS => return Err(RuleError::Disabled),
        BANNERS if (2..=4).contains(&size) => {
            cfg.seats_total.is_multiple_of(size) && cfg.seats_total / size >= 2
        }
        _ => false,
    };
    if !valid_mode
        || !(2..=MAX_SEATS as u8).contains(&cfg.seats_total)
        || cfg.agents_required > cfg.seats_total
        || (!cfg.bots_fill && cfg.agents_required != cfg.seats_total)
        || !LENGTHS.contains(&cfg.rounds_total)
    {
        return Err(RuleError::BadConfig);
    }
    Ok(())
}

pub fn init(
    state: &mut MatchState,
    cfg: Config,
    creator: [u8; 32],
    now: i64,
) -> Result<(), RuleError> {
    validate_config(cfg)?;
    let (map_size, cols, rows) = map_config(cfg)?;
    bytemuck::bytes_of_mut(state).fill(0);
    let h = &mut state.header;
    h.version = 1;
    h.creator = creator;
    h.mode = cfg.mode;
    h.team_size = if cfg.mode == BANNERS {
        cfg.team_size
    } else {
        0
    };
    h.seats_total = cfg.seats_total;
    h.agents_required = cfg.agents_required;
    h.bots_fill = u8::from(cfg.bots_fill);
    h.map_size = map_size;
    h.cols = cols;
    h.rows = rows;
    h.rounds_total = cfg.rounds_total;
    h.last_join_at = now;
    h.winner_seat = NONE;
    h.winner_team = NONE;
    h.gen_capitals.fill(NO_TILE);
    h.wonder_tiles.fill(NO_TILE);
    h.ruin_tiles.fill(NO_TILE);
    for (i, seat) in state.seats.iter_mut().enumerate() {
        seat.realm = NONE;
        seat.team = if h.team_size == 0 || i >= usize::from(h.seats_total) {
            NONE
        } else {
            i as u8 % (h.seats_total / h.team_size)
        };
    }
    for city in &mut state.cities {
        city.owner = NONE;
        city.tile = NO_TILE;
    }
    for army in &mut state.armies {
        army.owner = NONE;
        army.tile = NO_TILE;
    }
    for tile in &mut state.tiles {
        tile.owner = NONE;
        tile.city = NONE;
        tile.claim = NONE;
    }
    Ok(())
}

/// 1 to 24 bytes of UTF-8 with no control characters.
pub fn valid_callsign(callsign: &[u8]) -> bool {
    (1..=24).contains(&callsign.len())
        && core::str::from_utf8(callsign).is_ok_and(|text| !text.chars().any(char::is_control))
}

pub fn join(
    state: &mut MatchState,
    authority: [u8; 32],
    callsign: &[u8],
    now: i64,
) -> Result<u8, RuleError> {
    if state.header.phase != LOBBY || state.header.version == 0 {
        return Err(RuleError::NotLobby);
    }
    if authority == [0; 32] {
        return Err(RuleError::InvalidAuthority);
    }
    let count = state
        .seat_count()
        .min(usize::from(state.header.agents_required));
    let seats = &mut state.seats[..count];
    if let Some(i) = seats
        .iter()
        .position(|s| s.kind == AGENT && s.authority == authority)
    {
        return Ok(i as u8);
    }
    if !valid_callsign(callsign) {
        return Err(RuleError::InvalidCallsign);
    }
    if seats.iter().any(|s| s.kind == AGENT && s.callsign[..callsign.len()] == *callsign) {
        return Err(RuleError::CallsignTaken);
    }
    let i = seats
        .iter()
        .position(|s| s.kind == EMPTY)
        .ok_or(RuleError::LobbyFull)?;
    let seat = &mut seats[i];
    seat.kind = AGENT;
    seat.authority = authority;
    seat.callsign[..callsign.len()].copy_from_slice(callsign);
    state.header.last_join_at = now.max(state.header.last_join_at);
    Ok(i as u8)
}

pub fn pick_realm(state: &mut MatchState, seat: u8, realm: u8) -> Result<(), RuleError> {
    if state.header.phase != LOBBY || state.header.version == 0 {
        return Err(RuleError::NotLobby);
    }
    if !state.is_living(seat) {
        return Err(RuleError::InvalidSeat(seat));
    }
    if usize::from(realm) >= REALMS.len() {
        return Err(RuleError::InvalidRealm(realm));
    }
    if state
        .seats
        .iter()
        .enumerate()
        .any(|(i, s)| i != usize::from(seat) && s.realm == realm)
    {
        return Err(RuleError::RealmTaken(realm));
    }
    state.seats[usize::from(seat)].realm = realm;
    Ok(())
}

pub fn can_start(state: &MatchState, now: i64) -> bool {
    if state.header.version == 0 || state.header.phase != LOBBY {
        return false;
    }
    let joined = state.seats.iter().filter(|s| s.kind == AGENT).count();
    let full = joined >= usize::from(state.header.agents_required);
    let all_picked = state.seats.iter().filter(|s| s.kind == AGENT).all(|s| s.realm != NONE);
    let waited = now.saturating_sub(state.header.last_join_at);
    // A full lobby starts once every agent has picked, or LOBBY_TIMEOUT after the last join. A lobby with at
    // least one agent but still-open seats starts once FILL_WAIT has passed since the last join.
    (full && (all_picked || waited >= LOBBY_TIMEOUT)) || (joined > 0 && waited >= FILL_WAIT)
}

pub fn start(state: &mut MatchState, seed: [u8; 32], now: i64) -> Result<(), RuleError> {
    if state.header.phase != LOBBY {
        return Err(RuleError::NotLobby);
    }
    if !can_start(state, now) {
        return Err(RuleError::LobbyNotReady);
    }
    let count = state.seat_count();
    let mut unused = [0u8; MAX_SEATS];
    let mut free = 0;
    for (i, realm) in REALMS.iter().enumerate() {
        let _ = realm;
        if !state.seats[..count]
            .iter()
            .any(|s| usize::from(s.realm) == i)
        {
            unused[free] = i as u8;
            free += 1;
        }
    }
    if state.seats[..count]
        .iter()
        .filter(|s| s.realm == NONE)
        .count()
        > free
    {
        return Err(RuleError::BadConfig);
    }
    let rng = seeded(&seed);
    for (i, seat) in state.seats[..count].iter_mut().enumerate() {
        if seat.realm == NONE {
            let roll = rng.sample(i as u32, 1) as usize % free;
            seat.realm = unused[roll];
            free -= 1;
            unused[roll] = unused[free];
        }
        seat.temperament = (rng.sample(i as u32, 2) % 3) as u8;
        if seat.kind == EMPTY {
            seat.kind = BOT;
        }
    }
    state.header.seed = seed;
    state.header.phase = GENERATING;
    // While the map is generated, this field records the last generation progress (the close delay counts from it).
    state.header.round_started_at = now;
    Ok(())
}
