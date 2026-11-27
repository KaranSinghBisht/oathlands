use super::*;
use crate::orders::tests::every_order;

fn cfg() -> Config {
    Config { mode: 0, team_size: 0, seats_total: 4, agents_required: 1, bots_fill: true, map_size: 255, rounds_total: 12 }
}

fn every_step() -> Vec<Step> {
    let mut steps = vec![
        Step::Create { cfg: cfg(), creator: [7; 32], rules: engine::RULES_VERSION },
        Step::Create { cfg: cfg(), creator: [8; 32], rules: 1 },
        Step::Join { authority: [9; 32], callsign: b"Byte Relay Scout".to_vec() },
        Step::Pick { seat: 0, realm: 3 },
        Step::Start,
        Step::Generate { max_steps: 32, seed: [0xAB; 32] },
        Step::Advance,
    ];
    for (i, order) in every_order().into_iter().enumerate() {
        let why = (i % 3 == 0).then(|| format!("reason {i} 🦉"));
        steps.push(Step::Order { seat: (i % 8) as u8, steward: i % 2 == 1, order, why, why_dropped: i % 5 == 0 });
    }
    steps
}

#[test]
fn base64url_round_trips_every_length() {
    for len in 0..40usize {
        let bytes: Vec<u8> = (0..len).map(|i| (i * 37 + 11) as u8).collect();
        let text = base64_encode(&bytes);
        assert!(text.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_'), "{text}");
        assert_eq!(text.len(), (len * 4).div_ceil(3));
        assert_eq!(base64_decode(&text).as_deref(), Ok(&bytes[..]));
    }
    assert!(base64_decode("A").is_err());
    assert!(base64_decode("AB=").is_err());
    assert!(base64_decode("AQ").is_ok());
    assert!(base64_decode("AB").is_err(), "stray low bits must be rejected");
}

#[test]
fn every_step_round_trips() {
    let memo = Memo { nonce: 0xDEAD_BEEF, steps: every_step() };
    let text = encode(&memo).unwrap();
    assert!(text.starts_with(PREFIX));
    assert_eq!(decode(&text), Ok(memo.clone()));
    let json = decode_json(&text);
    assert_eq!(encode_json(&json), Ok(text));
}

#[test]
fn create_steps_carry_the_rules_version_and_old_logs_still_parse() {
    // A create memo written before rules versions existed: tag 0, 7 config bytes, the creator.
    let mut old = 9u32.to_le_bytes().to_vec();
    old.push(0);
    old.extend([0, 0, 4, 1, 1, 255, 12]);
    old.extend([7; 32]);
    let text = format!("{PREFIX}{}", base64_encode(&old));
    let decoded = decode(&text).unwrap();
    assert_eq!(decoded.steps, vec![Step::Create { cfg: cfg(), creator: [7; 32], rules: 1 }]);
    assert_eq!(encode(&decoded).unwrap(), text, "version 1 still encodes as the old tag");
    assert!(decode_json(&text).contains("\"rulesVersion\":1"));

    let current = Memo { nonce: 9, steps: vec![Step::Create { cfg: cfg(), creator: [7; 32], rules: engine::RULES_VERSION }] };
    let encoded = encode(&current).unwrap();
    assert_ne!(encoded, text);
    assert_eq!(decode(&encoded), Ok(current));
    let json = r#"{"nonce":9,"steps":[{"create":{"cfg":{"mode":0,"team_size":0,"seats_total":4,"agents_required":1,"bots_fill":true,"map_size":255,"rounds_total":12},"creator":"0707070707070707070707070707070707070707070707070707070707070707"}}]}"#;
    assert_eq!(encode_json(json), Ok(text), "a create step without rulesVersion is version 1");

    let mut forged = base64_decode(&encoded[PREFIX.len()..]).unwrap();
    *forged.last_mut().unwrap() = 1;
    assert!(decode(&format!("{PREFIX}{}", base64_encode(&forged))).is_err(), "tag 8 never carries version 1");
}

#[test]
fn stewarded_runs_are_compact() {
    let orders: Vec<Step> = (0..20)
        .map(|i| Step::Order {
            seat: 2,
            steward: true,
            order: Order::Move { army: i, to: 200 + u16::from(i), half: false },
            why: None,
            why_dropped: false,
        })
        .collect();
    let memo = Memo { nonce: 41, steps: orders };
    let text = encode(&memo).unwrap();
    // 4 nonce + 3 run header + 20 × 5 order bytes, in base64url.
    assert_eq!(text.len(), PREFIX.len() + (107usize * 4).div_ceil(3));
    assert_eq!(decode(&text), Ok(memo));
}

#[test]
fn reasons_are_bounded() {
    let order = |why: String| Step::Order { seat: 0, steward: false, order: Order::EndTurn, why: Some(why), why_dropped: false };
    let longest = "界".repeat(46) + "xx";
    assert_eq!(longest.len(), 140);
    let text = encode(&Memo { nonce: 0, steps: vec![order(longest)] }).unwrap();
    assert!(text.len() <= PREFIX.len() + 200, "{}", text.len());
    assert!(encode(&Memo { nonce: 0, steps: vec![order("x".repeat(141))] }).is_err());
}

#[test]
fn malformed_memos_are_errors_not_panics() {
    for text in ["", "oath1:", "generate:3", "oath2:AAAAAA", "oath1:AAAAAA", "oath1:AAAAAP8", "oath1:!!!!"] {
        assert!(decode(text).is_err(), "{text}");
        assert!(decode_json(text).contains("\"error\""), "{text}");
    }
    let good = encode(&Memo { nonce: 1, steps: every_step() }).unwrap();
    let bytes = base64_decode(&good[PREFIX.len()..]).unwrap();
    for cut in 4..bytes.len() {
        let _ = decode(&format!("{PREFIX}{}", base64_encode(&bytes[..cut])));
    }
    let mut x = 0x2545_F491u32;
    for _ in 0..20_000 {
        let len = (x % 60) as usize;
        let noise: Vec<u8> = (0..len)
            .map(|_| {
                x ^= x << 13;
                x ^= x >> 17;
                x ^= x << 5;
                x as u8
            })
            .collect();
        let _ = decode(&format!("{PREFIX}{}", base64_encode(&noise)));
    }
}

#[test]
fn json_input_is_validated() {
    for text in [
        "{}",
        r#"{"steps":[]}"#,
        r#"{"steps":[{"fly":{}}]}"#,
        r#"{"steps":[{"generate":{"maxSteps":32,"seed":"zz"}}]}"#,
        r#"{"steps":[{"order":{"seat":1,"order":{"move":{}}}}]}"#,
        r#"{"nonce":5000000000,"steps":[{"start":{}}]}"#,
    ] {
        assert!(encode_json(text).is_err(), "{text}");
    }
    let ok = encode_json(r#"{"nonce":3,"steps":[{"order":{"seat":1,"order":{"endTurn":{}},"why":null}}]}"#);
    assert!(ok.is_ok(), "{ok:?}");
}
