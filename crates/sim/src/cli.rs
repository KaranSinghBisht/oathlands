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
}

pub const USAGE: &str = "usage: sim [--matches N] [--seats S] [--mode crown|banners] [--team-size T] \
[--length skirmish|standard|epic] [--map auto|small|standard|large] [--seed BASE] [--json out.json] [--gates] [--balance] [--trace INDEX] [--story INDEX]";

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
        }
    }
}

pub fn parse(args: &[String]) -> Result<Options, String> {
    let mut options = Options::default();
    let mut i = 0;
    while i < args.len() {
        let flag = args[i].as_str();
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

fn choice(flag: &str, value: &str, names: &[&str]) -> Result<u8, String> {
    names
        .iter()
        .position(|&n| n == value)
        .map(|i| i as u8)
        .ok_or_else(|| format!("{flag}: expected one of {}", names.join(", ")))
}
