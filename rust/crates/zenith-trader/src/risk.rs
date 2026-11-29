//! The risk gate (plan file 04 §3–§4): a pure function of rulebook, desk state, market snapshot and
//! candidate. It rebuilds the order ticket from code, sizes it, checks every hard limit, recomputes size
//! and stop a second, simpler way, and returns PASS with the ticket or BLOCK with **every** failed limit.
//! No number comes from a model: the review (when there is one) only says take or skip.

use serde::{Deserialize, Serialize};

use crate::calendar::ResolvedWindow;
use crate::oms::TradingState;
use crate::rules::SetupCandidate;
use crate::rulebook::Rulebook;
use crate::types::{NS_PER_MS, NS_PER_SEC, Ns, Side, Ticks};

/// Who may send orders (file 04 §1).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    Observe,
    Propose,
    AutoPaper,
}

/// The review behind a proposal. `RulesOnly` is the phase 2 baseline (no desk agents yet).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ReviewRef {
    RulesOnly,
    Take { review_id: String },
    Skip { review_id: String },
    Missing,
}

/// Monthly drawdown state (L19).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MonthState {
    Ok,
    Paused,
    Locked,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeskCounters {
    /// Filled entries today (L1).
    pub trades_today: u32,
    /// Entry orders sent today, filled or not (L1, at most 2).
    pub attempts_today: u32,
    pub open_positions: u32,
    /// A trade already closed today: win, loss or break-even (L3).
    pub result_today: bool,
    pub order_actions_last_minute: u32,
    pub order_actions_today: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[allow(clippy::struct_excessive_bools)]
pub struct GateContext {
    pub now: Ns,
    pub mode: Mode,
    pub state: TradingState,
    pub root: String,
    pub contract: String,
    pub tick_value_cents: i64,
    pub fee_per_side_cents: i64,
    /// The enabled window that contains `now`, if any (L4).
    pub window: Option<ResolvedWindow>,
    pub prep_done: bool,
    pub night_lock: bool,
    pub weekend_or_holiday: bool,
    /// Active blackouts by reason (L7).
    pub blackouts: Vec<String>,
    pub month: MonthState,
    pub last_price: Ticks,
    pub last_trade_ts: Ns,
    /// No gaps in today's bars, clock in sync (L17).
    pub data_ok: bool,
    /// The candidate was already used for an order.
    pub used: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Reason {
    pub code: String,
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Ticket {
    pub contract: String,
    pub side: Side,
    pub qty: u32,
    /// Marketable limit.
    pub entry: Ticks,
    pub stop: Ticks,
    pub target: Ticks,
    pub stop_ticks: i64,
    pub target_ticks: i64,
    pub money_at_risk_cents: i64,
    pub rr: f64,
    /// The lot table's answer before the money-at-risk and contract caps.
    pub table_lots: u32,
    pub expires: Ns,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum Verdict {
    Pass,
    Block,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RiskVerdict {
    pub candidate_id: u32,
    pub verdict: Verdict,
    pub reasons: Vec<Reason>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ticket: Option<Ticket>,
    pub rulebook: String,
}

fn r(code: &str, detail: impl Into<String>) -> Reason {
    Reason { code: code.into(), detail: detail.into() }
}

/// Lots after the money-at-risk cap (L10) and the contract cap (L11).
fn capped_lots(rb: &Rulebook, ctx: &GateContext, table: u32, stop_ticks: i64) -> u32 {
    #[allow(clippy::cast_possible_truncation, clippy::cast_precision_loss)]
    let budget = (rb.sizing.account_equity_cents as f64 * rb.sizing.money_at_risk_pct / 100.0).floor() as i64;
    let per_lot = stop_ticks.max(0) * ctx.tick_value_cents + 2 * ctx.fee_per_side_cents;
    let mut lots = table.min(rb.sizing.max_contracts);
    while lots > 0 && i64::from(lots) * per_lot > budget {
        lots -= 1;
    }
    lots
}

/// The gate. `review` is the review behind the proposal; `RulesOnly` for the rules-only baseline.
#[allow(clippy::too_many_lines, clippy::cast_precision_loss)]
pub fn evaluate(rb: &Rulebook, ctx: &GateContext, desk: &DeskCounters, cand: &SetupCandidate, review: &ReviewRef) -> RiskVerdict {
    let mut why = Vec::new();
    let s = cand.side.sign();
    // 1. Mode and state.
    if ctx.mode == Mode::Observe {
        why.push(r("MODE_OBSERVE", "Observe mode logs setups and sends nothing"));
    }
    if ctx.state != TradingState::Active {
        why.push(r("STATE_NOT_ACTIVE", format!("risk state is {:?}", ctx.state)));
    }
    // 2. Candidate: fresh, not used, not filtered.
    if ctx.used {
        why.push(r("CANDIDATE_USED", "this candidate already led to an order"));
    }
    if let Some(skip) = &cand.skip {
        why.push(r("CANDIDATE_FILTERED", skip.clone()));
    }
    let age = ctx.now.saturating_sub(cand.ts);
    if age > rb.entry.expiry_secs * NS_PER_SEC {
        why.push(r("L16_EXPIRED", format!("{} s after the bar close (limit {} s)", age / NS_PER_SEC, rb.entry.expiry_secs)));
    }
    let ran = (ctx.last_price - cand.close) * s;
    let full = (cand.target - cand.close) * s;
    if full > 0 && ran as f64 >= rb.entry.expiry_move_frac * full as f64 {
        why.push(r("L16_PRICE_RAN", format!("price already ran {ran} of {full} ticks toward the target")));
    }
    // 3. Review.
    match review {
        ReviewRef::RulesOnly | ReviewRef::Take { .. } => {}
        ReviewRef::Skip { review_id } => why.push(r("REVIEW_SKIP", format!("review {review_id} said skip"))),
        ReviewRef::Missing => why.push(r("REVIEW_MISSING", "no review for this candidate")),
    }
    // 4. Calendar (L4–L7).
    match &ctx.window {
        None => why.push(r("L4_OUTSIDE_WINDOW", "not inside an enabled entry window")),
        Some(w) if !ctx.prep_done => why.push(r("L4_PREP_NOT_DONE", format!("the {} window's prep is not done", w.name))),
        Some(w) => {
            // The time exit closes everything this long before the window ends; no new entry after it.
            let mins = u64::from(rb.trade_management.time_exit_minutes_before_window_end);
            let cutoff = w.close_ns.saturating_sub(mins * 60 * NS_PER_SEC);
            if ctx.now >= cutoff {
                why.push(r("L4_AFTER_TIME_EXIT", format!("{mins} min before the {} window ends the time exit closes everything", w.name)));
            }
        }
    }
    if ctx.night_lock {
        why.push(r("L5_NIGHT_LOCK", "no new trades 23:00–05:00 Berlin"));
    }
    if ctx.weekend_or_holiday {
        why.push(r("L6_WEEKEND_HOLIDAY", "no trading on weekends and holidays"));
    }
    for b in &ctx.blackouts {
        why.push(r("L7_BLACKOUT", b.clone()));
    }
    // 5. Counters (L1–L3).
    if desk.trades_today >= rb.limits.trades_per_day {
        why.push(r("L1_TRADES_PER_DAY", format!("{} of {} trades today", desk.trades_today, rb.limits.trades_per_day)));
    }
    if desk.attempts_today >= rb.limits.entry_attempts_per_day {
        why.push(r("L1_ATTEMPTS", format!("{} of {} entry attempts today", desk.attempts_today, rb.limits.entry_attempts_per_day)));
    }
    if desk.open_positions >= rb.limits.open_positions {
        why.push(r("L2_OPEN_POSITION", format!("{} open position(s)", desk.open_positions)));
    }
    if rb.limits.stop_after_any_result_today && desk.result_today {
        why.push(r("L3_RESULT_TODAY", "a trade already closed today"));
    }
    // 6. Data health (L17).
    let stale = ctx.now.saturating_sub(ctx.last_trade_ts);
    if !ctx.data_ok {
        why.push(r("L17_DATA", "data health check failed"));
    }
    if stale > rb.data.max_trade_age_ms * NS_PER_MS {
        why.push(r("L17_STALE", format!("last trade {} ms old (limit {})", stale / NS_PER_MS, rb.data.max_trade_age_ms)));
    }
    // 7. Rebuild the ticket from code.
    let entry = ctx.last_price + s * rb.entry.offset_ticks;
    let buffer = rb.stop_buffer(&ctx.root);
    let stop = if cand.side == Side::Buy { cand.zone_low - buffer } else { cand.zone_high + buffer };
    let target = cand.target;
    let stop_ticks = (entry - stop) * s;
    let target_ticks = (target - entry) * s;
    // 8. Size (L9–L11).
    let table_lots = rb.lots_for(stop_ticks);
    let qty = capped_lots(rb, ctx, table_lots, stop_ticks);
    if table_lots == 0 {
        why.push(r("L9_LOT_TABLE", format!("tick range {stop_ticks} is above {} ticks: no trade", rb.stops.max_ticks)));
    } else if qty == 0 {
        why.push(r("L10_MONEY_AT_RISK", format!("even 1 lot risks more than {} % of the account", rb.sizing.money_at_risk_pct)));
    }
    // 9. Post-checks: sides, distance, R:R (L13, L14).
    if stop_ticks <= 0 {
        why.push(r("L13_STOP_SIDE", "the stop is not on the loss side"));
    } else if stop_ticks < rb.stops.min_ticks || stop_ticks > rb.stops.max_ticks {
        why.push(r("L13_STOP_DISTANCE", format!("stop {stop_ticks} ticks away (allowed {}–{})", rb.stops.min_ticks, rb.stops.max_ticks)));
    }
    let rr = if stop_ticks > 0 { target_ticks as f64 / stop_ticks as f64 } else { 0.0 };
    if target_ticks <= 0 {
        why.push(r("L14_TARGET_SIDE", "the target is not on the profit side"));
    } else if rr < rb.target.min_rr {
        why.push(r("L14_RR", format!("R:R {rr:.2} under {:.1} at the live price", rb.target.min_rr)));
    }
    // 10. Collar and whitelist (L15, L22).
    if (entry - ctx.last_price).abs() > rb.entry.collar_ticks {
        why.push(r("L15_COLLAR", format!("limit {} ticks from the last trade", (entry - ctx.last_price).abs())));
    }
    if !rb.instruments.contains(&ctx.root) {
        why.push(r("L22_INSTRUMENT", format!("{} is not on the rulebook's list", ctx.root)));
    }
    // 11. Drawdown and order rate (L19, L20).
    match ctx.month {
        MonthState::Ok => {}
        MonthState::Paused => why.push(r("L19_DRAWDOWN_PAUSE", format!("monthly drawdown past {} %: paused until reviewed", rb.drawdown.pause_pct))),
        MonthState::Locked => why.push(r("L19_DRAWDOWN_LOCK", format!("monthly drawdown past {} %: locked until next month", rb.drawdown.lock_pct))),
    }
    if desk.order_actions_last_minute + 3 > rb.order_rate.per_minute || desk.order_actions_today + 3 > rb.order_rate.per_day {
        why.push(r("L20_ORDER_RATE", "a bracket would exceed the order-action budget"));
    }
    // 12. Independent re-computation of size and stop.
    let (check_qty, check_stop) = self_check(rb, ctx, cand);
    if qty > 0 && (check_qty != qty || check_stop != stop) {
        why.push(r("GATE_SELF_CHECK", format!("size/stop {qty}/{stop} vs check {check_qty}/{check_stop}")));
    }
    let money_at_risk_cents = i64::from(qty) * (stop_ticks.max(0) * ctx.tick_value_cents + 2 * ctx.fee_per_side_cents);
    let ticket = Ticket {
        contract: ctx.contract.clone(),
        side: cand.side,
        qty,
        entry,
        stop,
        target,
        stop_ticks,
        target_ticks,
        money_at_risk_cents,
        rr,
        table_lots,
        expires: cand.ts + rb.entry.expiry_secs * NS_PER_SEC,
    };
    // 13. The verdict.
    let verdict = if why.is_empty() { Verdict::Pass } else { Verdict::Block };
    RiskVerdict { candidate_id: cand.id, verdict, reasons: why, ticket: Some(ticket), rulebook: rb.stamp() }
}

/// A second, deliberately plain computation of size and stop from the raw inputs (file 04 §4 step 12).
#[allow(clippy::cast_possible_truncation)]
fn self_check(rb: &Rulebook, ctx: &GateContext, cand: &SetupCandidate) -> (u32, Ticks) {
    let buffer = *rb.stops.buffer_ticks.get(&ctx.root).unwrap_or(&2);
    let (stop, dist) = match cand.side {
        Side::Buy => {
            let st = cand.zone_low - buffer;
            (st, ctx.last_price + rb.entry.offset_ticks - st)
        }
        Side::Sell => {
            let st = cand.zone_high + buffer;
            (st, st - (ctx.last_price - rb.entry.offset_ticks))
        }
    };
    let mut lots = 0;
    for step in &rb.lot_table {
        let fits = if step.inclusive { dist <= step.max_ticks } else { dist < step.max_ticks };
        if fits && dist >= 0 {
            lots = step.lots;
            break;
        }
    }
    if lots > rb.sizing.max_contracts {
        lots = rb.sizing.max_contracts;
    }
    let budget = rb.sizing.account_equity_cents / 100 * i64::from((rb.sizing.money_at_risk_pct * 100.0).round() as i32) / 100;
    while lots > 0 {
        let risk = i64::from(lots) * dist.max(0) * ctx.tick_value_cents + i64::from(lots) * 2 * ctx.fee_per_side_cents;
        if risk <= budget {
            break;
        }
        lots -= 1;
    }
    (lots, stop)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::calendar::{BERLIN, local_to_ns};
    use crate::synthetic::Rng;
    use chrono::{NaiveDate, NaiveTime};

    fn day() -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 12, 1).unwrap()
    }

    fn at(h: u32, m: u32) -> Ns {
        local_to_ns(BERLIN, day(), NaiveTime::from_hms_opt(h, m, 0).unwrap())
    }

    fn rb() -> Rulebook {
        Rulebook::builtin()
    }

    fn window() -> ResolvedWindow {
        rb().sessions.windows_on(day()).into_iter().find(|w| w.name == "newyork").unwrap()
    }

    fn ctx(now: Ns, last: Ticks) -> GateContext {
        GateContext {
            now,
            mode: Mode::AutoPaper,
            state: TradingState::Active,
            root: "MES".into(),
            contract: "MESZ6".into(),
            tick_value_cents: 125,
            fee_per_side_cents: 65,
            window: Some(window()),
            prep_done: true,
            night_lock: false,
            weekend_or_holiday: false,
            blackouts: vec![],
            month: MonthState::Ok,
            last_price: last,
            last_trade_ts: now - 200 * NS_PER_MS,
            data_ok: true,
            used: false,
        }
    }

    fn cand(side: Side, zone_low: Ticks, zone_high: Ticks, close: Ticks, target: Ticks) -> SetupCandidate {
        SetupCandidate {
            id: 1,
            ts: at(15, 45),
            ts_berlin: String::new(),
            zone_id: "Z3".into(),
            zone_low,
            zone_high,
            side,
            candle1_start: 0,
            candle2_start: 0,
            close,
            entry_ref: close + side.sign() * 2,
            stop: 0,
            target,
            target_kind: "zone Z5 near edge".into(),
            tick_range: 0,
            rr: 0.0,
            quality_rank: 1,
            htf_agrees: true,
            score: 1.0,
            cautions: vec![],
            skip: None,
            rulebook: String::new(),
        }
    }

    #[test]
    fn a_clean_long_passes_with_a_code_built_ticket() {
        // Zone 24000–24020, candle 2 closed at 24030, target 24140. Live price 24031.
        let c = cand(Side::Buy, 24_000, 24_020, 24_030, 24_140);
        let v = evaluate(&rb(), &ctx(at(15, 45) + 2 * NS_PER_SEC, 24_031), &DeskCounters::default(), &c, &ReviewRef::RulesOnly);
        assert_eq!(v.verdict, Verdict::Pass, "{:?}", v.reasons);
        let t = v.ticket.unwrap();
        // Entry 24033, stop 23998 (zone low − 2): 35 ticks → 4 lots; 4 × (35 × 1.25 + 1.30) = $180.20 ≤ $250.
        assert_eq!((t.entry, t.stop, t.target, t.stop_ticks, t.table_lots, t.qty), (24_033, 23_998, 24_140, 35, 4, 4));
        assert_eq!(t.money_at_risk_cents, 18_020);
        assert!((t.rr - 107.0 / 35.0).abs() < 1e-9);
    }

    #[test]
    fn money_at_risk_lowers_the_lots() {
        // 60-tick stop: table says 4, but 4 × (60 × 125 + 130) = $305 > $250 → 3 lots ($228.90).
        let c = cand(Side::Buy, 24_000, 24_045, 24_055, 24_300);
        let v = evaluate(&rb(), &ctx(at(15, 45), 24_056), &DeskCounters::default(), &c, &ReviewRef::RulesOnly);
        let t = v.ticket.unwrap();
        assert_eq!((t.stop_ticks, t.table_lots, t.qty), (60, 4, 3));
        assert_eq!(v.verdict, Verdict::Pass, "{:?}", v.reasons);
    }

    #[test]
    fn no_entry_after_the_time_exit() {
        // The New York window closes 17:30 and the time exit flattens at 17:10.
        let mut c = cand(Side::Buy, 24_000, 24_020, 24_030, 24_140);
        for (h, m, ok) in [(17, 5, true), (17, 10, false), (17, 25, false)] {
            c.ts = at(h, m);
            let v = evaluate(&rb(), &ctx(at(h, m) + NS_PER_SEC, 24_031), &DeskCounters::default(), &c, &ReviewRef::RulesOnly);
            assert_eq!(v.verdict == Verdict::Pass, ok, "{h}:{m} {:?}", v.reasons);
            assert_eq!(v.reasons.iter().any(|r| r.code == "L4_AFTER_TIME_EXIT"), !ok);
        }
    }

    #[test]
    fn every_failed_limit_is_listed() {
        let c = cand(Side::Sell, 24_000, 24_020, 23_990, 23_900);
        let mut x = ctx(at(23, 30), 23_989);
        x.window = None;
        x.night_lock = true;
        x.blackouts = vec!["CPI 14:30".into()];
        let desk = DeskCounters { trades_today: 1, attempts_today: 2, open_positions: 1, result_today: true, ..DeskCounters::default() };
        let v = evaluate(&rb(), &x, &desk, &c, &ReviewRef::Skip { review_id: "evt_1".into() });
        assert_eq!(v.verdict, Verdict::Block);
        let codes: Vec<&str> = v.reasons.iter().map(|r| r.code.as_str()).collect();
        for code in ["L16_EXPIRED", "REVIEW_SKIP", "L4_OUTSIDE_WINDOW", "L5_NIGHT_LOCK", "L7_BLACKOUT", "L1_TRADES_PER_DAY", "L1_ATTEMPTS", "L2_OPEN_POSITION", "L3_RESULT_TODAY"] {
            assert!(codes.contains(&code), "{code} missing from {codes:?}");
        }
    }

    #[test]
    fn price_run_and_wide_stops_block() {
        // Price already ran 30 of 110 ticks (≥ 25 %).
        let c = cand(Side::Buy, 24_000, 24_020, 24_030, 24_140);
        let v = evaluate(&rb(), &ctx(at(15, 45), 24_060), &DeskCounters::default(), &c, &ReviewRef::RulesOnly);
        assert!(v.reasons.iter().any(|r| r.code == "L16_PRICE_RAN"), "{:?}", v.reasons);
        // A 240-tick stop: the lot table says no trade.
        let wide = cand(Side::Buy, 23_800, 24_020, 24_030, 24_800);
        let v = evaluate(&rb(), &ctx(at(15, 45), 24_031), &DeskCounters::default(), &wide, &ReviewRef::RulesOnly);
        let codes: Vec<&str> = v.reasons.iter().map(|r| r.code.as_str()).collect();
        assert!(codes.contains(&"L9_LOT_TABLE") && codes.contains(&"L13_STOP_DISTANCE"), "{codes:?}");
    }

    /// Property test (file 04 §8): no input produces a PASS that breaks a hard limit.
    #[test]
    #[allow(clippy::cast_possible_wrap)]
    fn no_pass_ever_breaks_a_limit() {
        let rb = rb();
        let mut rng = Rng::new(2026);
        let mut passes = 0;
        for _ in 0..20_000 {
            let mut pick = |n: u64| (rng.next_u64() % n) as i64;
            let side = if pick(2) == 0 { Side::Buy } else { Side::Sell };
            let s = side.sign();
            let low = 24_000 + pick(200);
            let high = low + 4 + pick(60);
            let close = if side == Side::Buy { high + pick(40) } else { low - pick(40) };
            let target = close + s * (pick(400) - 50);
            let c = cand(side, low, high, close, target);
            let now = c.ts + (pick(90) as u64) * NS_PER_SEC;
            let mut x = ctx(now, close + pick(21) - 10);
            x.last_trade_ts = now.saturating_sub((pick(4000) as u64) * NS_PER_MS);
            x.window = (pick(5) > 0).then(window);
            x.night_lock = pick(10) == 0;
            x.state = if pick(8) == 0 { TradingState::Reducing } else { TradingState::Active };
            x.month = if pick(10) == 0 { MonthState::Paused } else { MonthState::Ok };
            let desk = DeskCounters { trades_today: u32::from(pick(6) == 0), attempts_today: u32::try_from(pick(3)).unwrap(), open_positions: u32::from(pick(6) == 0), result_today: pick(6) == 0, ..DeskCounters::default() };
            let v = evaluate(&rb, &x, &desk, &c, &ReviewRef::RulesOnly);
            if v.verdict != Verdict::Pass {
                assert!(!v.reasons.is_empty());
                continue;
            }
            passes += 1;
            let t = v.ticket.unwrap();
            assert!(t.qty >= 1 && t.qty <= rb.sizing.max_contracts);
            assert!(t.stop_ticks >= rb.stops.min_ticks && t.stop_ticks <= rb.stops.max_ticks);
            assert!((t.entry - t.stop) * s > 0 && (t.target - t.entry) * s > 0, "sides");
            assert!(t.rr >= rb.target.min_rr);
            assert!(t.money_at_risk_cents <= rb.sizing.account_equity_cents / 100);
            assert!(t.qty <= rb.lots_for(t.stop_ticks));
            assert!((t.entry - x.last_price).abs() <= rb.entry.collar_ticks);
            assert!(x.window.is_some() && !x.night_lock && x.state == TradingState::Active && x.month == MonthState::Ok);
            assert!(desk.trades_today == 0 && desk.open_positions == 0 && !desk.result_today && desk.attempts_today < 2);
            assert!(now - c.ts <= 60 * NS_PER_SEC && now - x.last_trade_ts <= 2000 * NS_PER_MS);
        }
        assert!(passes > 500, "the generator must reach PASS often enough to mean something: {passes}");
    }
}
