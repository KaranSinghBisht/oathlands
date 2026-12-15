//! Command-line options.
use engine::data::LENGTHS;
use engine::{BANNERS, CROWN, NONE};

#[derive(Clone, Debug)]
pub struct Options {
    pub matches: u32,
    pub seats: u8,
    pub mode: u8,
    pub team_size: u8,
    pub length: u8,
    pub map: u8,
    pub seed: u64,
    pub json: Option<String>,
    pub gates: bool,
    pub trace: Option<u32>,
    pub story: Option<u32>,
    pub balance: bool,
    /// Seat 0 led by its advisers (`advised`), against the same seeds with a house bot in seat 0.
    pub adviser: bool,
    /// Prints every step seat 0's advisers take in this match.
    pub adviser_trace: Option<u32>,
    /// With `--adviser`: house bots move first each round from one snapshot, as the relay cranks them.
    pub relay_order: bool,
    /// With `--adviser`: diplomatic entries the advisers' seat passes over (`propose`, `answer`, `renounce`, `tribute`).
    pub skip: Vec<String>,
    /// Rebuilds a recorded match (`/api/replay` JSON) and prints seat 0's advisers at every round start.
    pub replay: Option<String>,
    /// With `--adviser`: seat 0 also takes the advisers' war decisions (an agent that follows them).
    pub take_war: bool,
}

pub const USAGE: &str = "usage: sim [--matches N] [--seats S] [--mode crown|banners] [--team-size T] \
[--length skirmish|standard|epic] [--map auto|small|standard|large] [--seed BASE] [--json out.json] [--gates] [--balance] [--trace INDEX] [--story INDEX] [--adviser] [--relay-order] [--take-war] [--skip-diplomacy all|propose,answer,renounce,tribute] [--adviser-trace INDEX] [--replay match.json]";

impl Default for Options {
    fn default() -> Self {
        Self {
            matches: 1000,
            seats: 8,
            mode: CROWN,
            team_size: 0,
            length: LENGTHS[1],
            map: NONE,
            seed: 1,
            json: None,
            gates: false,
            trace: None,
            story: None,
            balance: false,
            adviser: false,
            adviser_trace: None,
            relay_order: false,
            skip: Vec::new(),
            replay: None,
            take_war: false,
        }
    }
}

pub fn parse(args: &[String]) -> Result<Options, String> {
    let mut options = Options::default();
    let mut i = 0;
    while i < args.len() {
        let flag = args[i].as_str();
        if flag == "--adviser" || flag == "--relay-order" || flag == "--take-war" {
            options.adviser |= flag == "--adviser";
            options.relay_order |= flag == "--relay-order";
            options.take_war |= flag == "--take-war";
            i += 1;
            continue;
        }
        if flag == "--gates" || flag == "--balance" {
            options.gates = true;
            options.balance |= flag == "--balance";
            i += 1;
            continue;
        }
        let value = args
            .get(i + 1)
            .ok_or_else(|| format!("{flag} needs a value"))?
            .as_str();
        apply(&mut options, flag, value)?;
        i += 2;
    }
    if options.mode == BANNERS && options.team_size < 2 {
        options.team_size = 2;
    }
    Ok(options)
}

fn number<T: std::str::FromStr>(flag: &str, value: &str) -> Result<T, String> {
    value
        .parse()
        .map_err(|_| format!("{flag}: '{value}' is not a number"))
}

fn apply(options: &mut Options, flag: &str, value: &str) -> Result<(), String> {
    match flag {
        "--matches" => options.matches = number(flag, value)?,
        "--seats" => options.seats = number(flag, value)?,
        "--team-size" => options.team_size = number(flag, value)?,
        "--seed" => options.seed = number(flag, value)?,
        "--json" => options.json = Some(value.to_string()),
        "--trace" => options.trace = Some(number(flag, value)?),
        "--story" => options.story = Some(number(flag, value)?),
        "--adviser-trace" => options.adviser_trace = Some(number(flag, value)?),
        "--skip-diplomacy" => options.skip = skip_list(value)?,
        "--replay" => options.replay = Some(value.to_string()),
        "--mode" => options.mode = choice(flag, value, &["crown", "banners"])?,
        "--length" => {
            let i = choice(flag, value, &["skirmish", "standard", "epic"])?;
            options.length = LENGTHS[usize::from(i)];
        }
        "--map" => {
            let i = choice(flag, value, &["small", "standard", "large", "auto"])?;
            options.map = if i == 3 { NONE } else { i };
        }
        _ => return Err(format!("unknown option {flag}\n{USAGE}")),
    }
    Ok(())
}

const DIPLOMACY: [&str; 4] = ["propose", "answer", "renounce", "tribute"];

fn skip_list(value: &str) -> Result<Vec<String>, String> {
    if value == "all" {
        return Ok(DIPLOMACY.iter().map(|k| k.to_string()).collect());
    }
    value
        .split(',')
        .map(|k| if DIPLOMACY.contains(&k) { Ok(k.to_string()) } else { Err(format!("--skip-diplomacy: unknown kind {k}")) })
        .collect()
}

fn choice(flag: &str, value: &str, names: &[&str]) -> Result<u8, String> {
    names
        .iter()
        .position(|&n| n == value)
        .map(|i| i as u8)
        .ok_or_else(|| format!("{flag}: expected one of {}", names.join(", ")))
}
