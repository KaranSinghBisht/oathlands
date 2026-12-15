//! `--adviser-trace INDEX`: one line per `follow_counsel` call of seat 0, and with `EXPLAIN=1` the advisers' goals
//! and best candidates on the seat's knowledge, with the engine's answer for each on that copy and on the real state.
use engine::*;

pub fn step(state: &MatchState, seat: u8, now: i64, plan: &[bots::Advice]) {
    let realm = &state.realms[usize::from(seat)];
    let first = plan.iter().find(|a| !a.grave && a.order != Order::EndTurn);
    let text = first.map_or("end_turn".to_string(), |a| format!("{:?} | {}", a.order, a.because));
    println!("r{} orders {} council {} | {text}", state.header.round, realm.orders_left, realm.council_used);
    if std::env::var_os("EXPLAIN").is_none() {
        return;
    }
    let mut fog = bots::knowledge::fogged(state, seat);
    fog.seats[usize::from(seat)].temperament = bots::profile::ADVISER;
    println!("    stock {:?} | {}", realm.stock, bots::explain(&fog, seat, now));
    for c in bots::ranked_candidates(&fog, seat, now).iter().take(6) {
        let on_fog = check(&fog, seat, &c.order, now).err();
        let on_real = check(state, seat, &c.order, now).err();
        println!("      {:?}={} fog {on_fog:?} real {on_real:?}", c.order, c.score / 8);
    }
}

pub fn refused(order: Order, error: RuleError) {
    println!("    refused {order:?}: {error:?}");
}

pub fn round_end(state: &MatchState, round: u8) {
    let renown: Vec<i32> = (0..state.seat_count() as u8).map(|s| renown(state, s)).collect();
    println!("  end of r{round}: renown {renown:?}");
}
