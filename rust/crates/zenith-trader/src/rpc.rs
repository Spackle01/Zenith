//! The `trader.*` operations `zenith-backend` exposes to the app (over the rust-bridge).
//!
//! These are for the Trader Studio UI and, later, the trading harness's typed tools. None of them can
//! reach a live account: the only broker in this build is Zenith Paper.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use chrono::{Datelike, NaiveDate, Weekday};
use serde_json::{Value, json};

use crate::audit::verify_file;
use crate::bars::{Bar, Timeframe, build_bars};
use crate::calendar::{HolidayCalendar, SessionRules, berlin_string, cme_session_bounds, ny_berlin_gap_minutes};
use crate::data;
use crate::features::{levels, zones};
use crate::instruments::{Instrument, InstrumentFile};
use crate::manager::ManagerConfig;
use crate::profile::DailyProfiles;
use crate::replay::{Replay, ReplayInput, ReplayOptions, RulesSetup, ScheduledAction};
use crate::risk::Mode;
use crate::rulebook::Rulebook;
use crate::synthetic::{self, SyntheticSpec};
use crate::types::{NS_PER_SEC, Ns, Side, Ticks, Trade};

/// Open replay sessions, keyed by id.
#[derive(Debug, Default)]
pub struct TraderState {
    sessions: BTreeMap<u64, Replay>,
    next_id: u64,
}

type R = Result<Value, String>;

fn s<'a>(p: &'a Value, key: &str) -> Result<&'a str, String> {
    p.get(key).and_then(Value::as_str).filter(|v| !v.trim().is_empty()).ok_or_else(|| format!("missing string parameter `{key}`"))
}

fn opt_s<'a>(p: &'a Value, key: &str) -> Option<&'a str> {
    p.get(key).and_then(Value::as_str).filter(|v| !v.trim().is_empty())
}

fn opt_u64(p: &Value, key: &str) -> Option<u64> {
    p.get(key).and_then(Value::as_u64)
}

fn date_param(p: &Value, key: &str) -> Result<NaiveDate, String> {
    let raw = s(p, key)?;
    NaiveDate::parse_from_str(raw, "%Y-%m-%d").map_err(|_| format!("`{key}` must be YYYY-MM-DD, got {raw:?}"))
}

fn to_value<T: serde::Serialize>(v: &T) -> R {
    serde_json::to_value(v).map_err(|e| e.to_string())
}

fn instruments(p: &Value) -> Result<InstrumentFile, String> {
    match opt_s(p, "instrumentsPath") {
        Some(path) => {
            let raw = std::fs::read_to_string(path).map_err(|e| format!("{path}: {e}"))?;
            InstrumentFile::from_json(&raw).map_err(|e| format!("{path}: {e}"))
        }
        None => Ok(InstrumentFile::builtin()),
    }
}

fn instrument(p: &Value, symbol_hint: Option<&str>) -> Result<Instrument, String> {
    let file = instruments(p)?;
    let found = match (opt_s(p, "root"), symbol_hint) {
        (Some(root), _) => file.get(root),
        (None, Some(sym)) => file.for_symbol(sym),
        (None, None) => file.get("MES"),
    };
    found.cloned().ok_or_else(|| "unknown instrument; pass `root` (MES, MGC or MBT)".to_string())
}

fn rules(p: &Value) -> Result<SessionRules, String> {
    match p.get("rules") {
        Some(v) if !v.is_null() => serde_json::from_value(v.clone()).map_err(|e| format!("rules: {e}")),
        _ => Ok(SessionRules::default()),
    }
}

/// Handles one `trader.*` operation.
#[allow(clippy::too_many_lines)] // one flat match over the ops, like `zenith-backend`'s dispatch
pub fn dispatch(state: &mut TraderState, op: &str, p: &Value) -> R {
    match op {
        "trader.status" => Ok(json!({
            "codeVersion": crate::CODE_VERSION,
            "env": "paper",
            "brokers": [
                { "name": "zenith_paper", "env": "paper", "state": "ready" },
                { "name": "ibkr", "env": "paper", "state": "not built yet", "detail": "needs the IBKR paper login and IB Gateway on port 4002 (roadmap phase 0)" }
            ],
            "feeds": [
                { "name": "databento_files", "state": "ready", "detail": "DBN history files (plain or .zst)" },
                { "name": "databento_live", "state": "not built yet", "detail": "needs a Databento API key" }
            ],
            "replaySessions": state.sessions.len(),
        })),
        "trader.instruments" => to_value(&instruments(p)?),
        "trader.contracts" => {
            let inst = instrument(p, None)?;
            let date = date_param(p, "date")?;
            let none = BTreeSet::default();
            let list: Vec<Value> = inst
                .contracts_from(date, 4, &none)
                .into_iter()
                .map(|c| json!({
                    "symbol": c.symbol(),
                    "lastTrade": inst.last_trade_date(&c, &none),
                    "firstNotice": inst.first_notice_date(&c, &none),
                    "roll": inst.roll_date(&c, &none),
                }))
                .collect();
            Ok(json!({ "root": inst.root, "date": date, "front": inst.front_by_calendar(date, &none).map(|c| c.symbol()), "contracts": list }))
        }
        "trader.calendar.windows" => {
            let date = date_param(p, "date")?;
            let rules = rules(p)?;
            let holidays = HolidayCalendar::default();
            // Saturday, Sunday and full holidays are no CME trade date; Sunday evening opens Monday's.
            let trading = !matches!(date.weekday(), Weekday::Sat | Weekday::Sun) && !holidays.closed.contains(&date);
            let cme = trading.then(|| {
                let (open, close) = cme_session_bounds(date, &holidays);
                json!({ "open": open, "close": close, "openBerlin": berlin_string(open), "closeBerlin": berlin_string(close) })
            });
            Ok(json!({
                "date": date,
                "nyBerlinGapMinutes": ny_berlin_gap_minutes(date),
                "windows": rules.windows_on(date),
                "cmeSession": cme,
            }))
        }
        "trader.data.inspect" => to_value(&data::inspect(Path::new(s(p, "path")?)).map_err(|e| e.to_string())?),
        "trader.data.check_bars" => {
            let symbol = s(p, "symbol")?;
            let inst = instrument(p, Some(symbol))?;
            let trades = data::load_trades(Path::new(s(p, "tradesPath")?), Some(symbol), inst.tick_nanos).map_err(|e| e.to_string())?;
            let ohlcv = data::load_ohlcv(Path::new(s(p, "ohlcvPath")?), symbol).map_err(|e| e.to_string())?;
            let check = data::check_bars(symbol, &trades.trades, &ohlcv, inst.tick_nanos);
            let mut v = to_value(&check)?;
            v["allMatch"] = json!(check.all_match());
            v["offTick"] = json!(trades.off_tick);
            Ok(v)
        }
        "trader.data.import" => {
            let out = data::import_trades(Path::new(s(p, "path")?), Path::new(s(p, "cacheDir")?), p.get("replace").and_then(Value::as_bool).unwrap_or(false)).map_err(|e| e.to_string())?;
            to_value(&out)
        }
        "trader.data.front_by_volume" => {
            let inst = instrument(p, None)?;
            let daily = data::daily_volume(Path::new(s(p, "path")?)).map_err(|e| e.to_string())?;
            Ok(json!({ "front": data::front_by_volume(&daily, &inst), "daily": daily }))
        }
        "trader.audit.verify" => to_value(&verify_file(Path::new(s(p, "path")?)).map_err(|e| e.to_string())?),
        "trader.replay.open" => open_replay(state, p),
        "trader.replay.demo" => {
            let mut q = p.clone();
            q["demo"] = json!(true);
            let opened = open_replay(state, &q)?;
            let id = opened["id"].as_u64().unwrap_or(0);
            let r = state.sessions.get_mut(&id).ok_or("demo session vanished")?;
            r.run_to_end();
            let summary = to_value(&r.summary())?;
            if p.get("keep").and_then(Value::as_bool) != Some(true) {
                state.sessions.remove(&id);
            }
            Ok(json!({ "id": id, "summary": summary, "plan": opened["plan"] }))
        }
        "trader.replay.step" => {
            let r = session(state, p)?;
            let report = match (opt_u64(p, "until"), opt_u64(p, "byMs")) {
                (Some(until), _) => r.step_until(until),
                (None, Some(ms)) => r.step_by(ms),
                (None, None) => r.run_to_end(),
            };
            Ok(json!({ "step": to_value(&report)?, "summary": to_value(&r.summary())?, "error": r.io_error() }))
        }
        "trader.replay.decide" => {
            // The desk's decision on a held gate PASS (rules replays opened with `hold`).
            let r = session(state, p)?;
            let take = p.get("take").and_then(Value::as_bool).ok_or("missing `take`")?;
            let decision = r.decide(take, opt_s(p, "by").unwrap_or("desk"), opt_s(p, "note").unwrap_or(""), opt_s(p, "reviewId"))?;
            Ok(json!({ "decision": decision, "clock": r.clock() }))
        }
        "trader.replay.schedule" => {
            let r = session(state, p)?;
            let action: ScheduledAction = serde_json::from_value(p.get("action").cloned().unwrap_or(Value::Null)).map_err(|e| format!("action: {e}"))?;
            r.schedule(action);
            Ok(json!({ "ok": true, "clock": r.clock() }))
        }
        "trader.replay.bracket" => {
            let r = session(state, p)?;
            let side = Side::parse(s(p, "side")?).ok_or("side must be buy or sell")?;
            let qty = u32::try_from(opt_u64(p, "qty").unwrap_or(1)).map_err(|_| "qty too large")?;
            let stop_ticks = p.get("stopTicks").and_then(Value::as_i64).ok_or("missing `stopTicks`")?;
            let target_ticks = p.get("targetTicks").and_then(Value::as_i64).ok_or("missing `targetTicks`")?;
            let candidate = u32::try_from(opt_u64(p, "candidate").unwrap_or(1)).unwrap_or(1);
            let at = r.clock();
            r.schedule(ScheduledAction::Bracket { at, side, qty, entry_offset_ticks: p.get("entryOffsetTicks").and_then(Value::as_i64), stop_ticks, target_ticks, candidate });
            Ok(json!({ "ok": true, "at": at }))
        }
        "trader.replay.state" => {
            let r = session(state, p)?;
            let orders: Vec<Value> = r.oms().orders().map(|o| json!({
                "id": o.spec.id, "leg": o.spec.leg, "side": o.spec.side, "type": o.spec.order_type, "qty": o.spec.qty,
                "filled": o.filled, "limit": o.spec.limit, "trigger": o.spec.trigger, "status": o.status, "active": o.active,
                "avgFill": o.avg_fill_price(),
            })).collect();
            Ok(json!({ "summary": to_value(&r.summary())?, "orders": orders, "state": r.oms().state() }))
        }
        "trader.replay.bars" => {
            let r = session(state, p)?;
            let tf = opt_s(p, "tf").and_then(Timeframe::parse).unwrap_or(Timeframe::M5);
            let all = r.bars(tf);
            let from = usize::try_from(opt_u64(p, "from").unwrap_or(0)).unwrap_or(0).min(all.len());
            let profile = r.profiles().days().last().map(|pr| json!({
                "tradeDate": pr.trade_date, "poc": pr.poc(), "valueArea": pr.value_area(70), "total": pr.total,
                "low": pr.low(), "high": pr.high(),
            }));
            Ok(json!({ "tf": tf, "from": from, "bars": to_value(&all[from..].to_vec())?, "total": all.len(), "profile": profile }))
        }
        "trader.replay.rules" => {
            // Opens a rules-mode replay and runs it to the end (the phase 2 counterpart of the demo).
            let mut q = p.clone();
            q["strategy"] = json!("rules");
            let opened = open_replay(state, &q)?;
            let id = opened["id"].as_u64().unwrap_or(0);
            let r = state.sessions.get_mut(&id).ok_or("rules session vanished")?;
            r.run_to_end();
            let summary = to_value(&r.summary())?;
            let features = features(r)?;
            if p.get("keep").and_then(Value::as_bool) != Some(true) {
                state.sessions.remove(&id);
            }
            Ok(json!({ "id": id, "summary": summary, "plan": opened["plan"], "features": features }))
        }
        "trader.replay.features" => features(session(state, p)?),
        "trader.replay.close" => {
            let id = opt_u64(p, "id").ok_or("missing `id`")?;
            Ok(json!({ "closed": state.sessions.remove(&id).is_some() }))
        }
        _ => Err(format!("Unknown trader operation: {op}")),
    }
}

/// Zones, levels, FVGs, setups and gate verdicts of a rules-mode replay, plus the round levels
/// around the last price.
fn features(r: &Replay) -> R {
    let view = r.rules_view().ok_or("this replay has no rules engine (open it with `strategy: \"rules\"`)")?;
    let mut v = to_value(&view)?;
    let inst = r.instrument();
    let round = match (r.last_price(), levels::round_steps(inst)) {
        (Some(px), Some((_, major))) => levels::round_levels(inst, px, major),
        _ => Vec::new(),
    };
    v["round"] = to_value(&round)?;
    v["lastPrice"] = json!(r.last_price());
    v["clock"] = json!(r.clock());
    Ok(v)
}

/// Synthetic prior days for the rules mode: their volume profiles (the zones' market memory), the
/// last one's trades (warm-up bars) and the price the next day starts from.
struct History {
    profiles: DailyProfiles,
    prior_day: Vec<Trade>,
    last_price: Ticks,
}

fn synthetic_history(date: NaiveDate, seed: u64, start_price: Ticks, rate: f64, days: usize) -> History {
    let holidays = HolidayCalendar::default();
    let mut dates = Vec::new();
    let mut d = date;
    while dates.len() < days {
        let Some(prev) = d.pred_opt() else { break };
        d = prev;
        if !matches!(d.weekday(), Weekday::Sat | Weekday::Sun) && !holidays.closed.contains(&d) {
            dates.push(d);
        }
    }
    dates.reverse();
    let mut profiles = DailyProfiles::default();
    let mut price = start_price;
    let mut prior_day = Vec::new();
    for (i, d) in dates.iter().enumerate() {
        let spec = SyntheticSpec { trade_date: *d, seed: seed.wrapping_mul(1_000).wrapping_add(i as u64 + 1), start_price: price, rth_rate: rate, from: None, to: None };
        let trades = synthetic::day(&spec, &holidays);
        for t in &trades {
            profiles.add(t);
        }
        if let Some(last) = trades.last() {
            price = last.price;
        }
        prior_day = trades;
    }
    History { profiles, prior_day, last_price: price }
}

/// Closed 5m, 15m and 1h bars of `trades`, merged in close order (5m before 15m before 1h at the same
/// close, as the replay's bar set closes them).
fn warm_up_bars(trades: &[Trade]) -> Vec<Bar> {
    let mut bars: Vec<Bar> = [Timeframe::M5, Timeframe::M15, Timeframe::H1].into_iter().flat_map(|tf| build_bars(trades, tf)).collect();
    bars.sort_by_key(|b| (b.end, b.tf.nanos()));
    bars
}

fn session<'a>(state: &'a mut TraderState, p: &Value) -> Result<&'a mut Replay, String> {
    let id = opt_u64(p, "id").ok_or("missing `id`")?;
    state.sessions.get_mut(&id).ok_or_else(|| format!("no replay session {id}"))
}

/// Opens a replay from a DBN file or a synthetic day. `demo: true` adds the scripted phase 1 demo:
/// a bracket after the first 5-minute close of the New York window, break-even and lock moves, and
/// the time exit 20 minutes before the window ends.
#[allow(clippy::too_many_lines)]
fn open_replay(state: &mut TraderState, p: &Value) -> R {
    let source = p.get("source").cloned().unwrap_or_else(|| json!({ "kind": "synthetic" }));
    let kind = source.get("kind").and_then(Value::as_str).unwrap_or("synthetic");
    let mut opts: ReplayOptions = match p.get("options") {
        Some(v) if !v.is_null() => serde_json::from_value(v.clone()).map_err(|e| format!("options: {e}"))?,
        _ => ReplayOptions::default(),
    };
    let demo = p.get("demo").and_then(Value::as_bool).unwrap_or(false);
    let rules_mode = opt_s(p, "strategy") == Some("rules");
    let rules = rules(p)?;
    let rulebook = match p.get("rulebook") {
        Some(v) if !v.is_null() => serde_json::from_value(v.clone()).map_err(|e| format!("rulebook: {e}"))?,
        _ => Rulebook::builtin(),
    };
    let mut setup: Option<RulesSetup> = None;
    let (input, inst, date) = match kind {
        "dbn" => {
            let path = s(&source, "path")?;
            let symbol = opt_s(&source, "symbol");
            let file = instruments(p)?;
            // The instrument comes from `root`, else from the symbol, else from the file's main symbol.
            let probe;
            let inst = match (opt_s(p, "root"), symbol) {
                (Some(root), _) => file.get(root).cloned(),
                (None, Some(sym)) => file.for_symbol(sym).cloned(),
                (None, None) => {
                    probe = data::inspect(Path::new(path)).map_err(|e| e.to_string())?;
                    probe.symbols.values().find_map(|s| file.for_symbol(s)).cloned()
                }
            }
            .ok_or("could not tell the instrument; pass `root`")?;
            let load = data::load_trades(Path::new(path), symbol, inst.tick_nanos).map_err(|e| e.to_string())?;
            let date = load.trades.first().map(|t| crate::calendar::cme_trade_date(t.ts));
            let quotes = match opt_s(&source, "quotesPath") {
                Some(qp) => data::load_quotes(Path::new(qp), &load.symbol, inst.tick_nanos).map_err(|e| e.to_string())?,
                None => Vec::new(),
            };
            let input = ReplayInput { label: format!("{} {}", load.symbol, date.map(|d| d.to_string()).unwrap_or_default()), contract: load.symbol.clone(), source: path.to_string(), synthetic: false, trades: load.trades, quotes };
            (input, inst, date)
        }
        "synthetic" => {
            let inst = instrument(p, None)?;
            let date = match opt_s(&source, "date") {
                Some(_) => date_param(&source, "date")?,
                None => NaiveDate::from_ymd_opt(2026, 12, 1).expect("valid date"),
            };
            let seed = opt_u64(&source, "seed").unwrap_or(1);
            let start_price = source.get("startPrice").and_then(Value::as_i64).unwrap_or(match inst.root.as_str() {
                "MGC" => 40_000,
                "MBT" => 18_000,
                _ => 24_000,
            });
            let ny = rules.windows_on(date).into_iter().find(|w| w.name == "newyork");
            let (from, to) = match (&ny, demo || rules_mode) {
                (Some(w), true) => (Some(w.prep_ns.saturating_sub(3600 * NS_PER_SEC)), Some(w.hard_close_ns.unwrap_or(w.close_ns) + 1800 * NS_PER_SEC)),
                _ => (opt_u64(&source, "from"), opt_u64(&source, "to")),
            };
            let rate = source.get("rate").and_then(Value::as_f64).unwrap_or(2.0);
            let trades = if rules_mode {
                // The day is generated whole and cut at `from`: the earlier part (and the prior day)
                // warms up the indicators, the prior days give the zones.
                let days = usize::try_from(opt_u64(&source, "historyDays").unwrap_or(20)).unwrap_or(20).clamp(1, 120);
                let hist = synthetic_history(date, seed, start_price, rate, days);
                let spec = SyntheticSpec { trade_date: date, seed, start_price: hist.last_price, rth_rate: rate, from: None, to };
                let mut all = synthetic::day(&spec, &HolidayCalendar::default());
                let cut = from.map_or(0, |f| all.partition_point(|t| t.ts < f));
                let today = all.split_off(cut);
                let mut before = hist.prior_day;
                before.extend(all);
                let found = zones::detect(hist.profiles.days(), &rulebook.zones);
                let prior = hist.profiles.days().last().map(levels::prior_day).unwrap_or_default();
                let mode = match opt_s(p, "mode") {
                    Some(m) => serde_json::from_value(json!(m)).map_err(|e| format!("mode: {e}"))?,
                    None => Mode::AutoPaper,
                };
                let hold = p.get("hold").and_then(Value::as_bool).unwrap_or(false);
                setup = Some(RulesSetup { rulebook: rulebook.clone(), zones: found, mode, levels: prior, warm_up: warm_up_bars(&before), hold });
                today
            } else {
                let spec = SyntheticSpec { trade_date: date, seed, start_price, rth_rate: rate, from, to };
                synthetic::day(&spec, &HolidayCalendar::default())
            };
            let none = BTreeSet::default();
            let contract = inst.front_by_calendar(date, &none).map_or_else(|| inst.root.clone(), |c| c.symbol());
            let input = ReplayInput { label: format!("synthetic {contract} {date} seed {seed}"), contract, source: format!("synthetic:{seed}"), synthetic: true, trades, quotes: Vec::new() };
            (input, inst, Some(date))
        }
        other => return Err(format!("unknown source kind {other:?} (dbn or synthetic)")),
    };
    if input.trades.is_empty() {
        return Err("the source has no trades".into());
    }
    let mut plan = Value::Null;
    if let Some(d) = date {
        opts.day = d.format("%Y%m%d").to_string();
    }
    if demo {
        let d = date.ok_or("no date for the demo")?;
        let ny = rules.windows_on(d).into_iter().find(|w| w.name == "newyork").ok_or("no New York window on that day (weekend?)")?;
        let first_close = ny.open_ns + Timeframe::M5.nanos();
        let entry_at = first_close + NS_PER_SEC;
        let time_exit = ny.close_ns - 20 * 60 * NS_PER_SEC;
        let stop_ticks = opt_u64(p, "stopTicks").map_or(12, |v| i64::try_from(v).unwrap_or(12));
        let target_ticks = opt_u64(p, "targetTicks").map_or(24, |v| i64::try_from(v).unwrap_or(24));
        let side = opt_s(p, "side").and_then(Side::parse).unwrap_or(Side::Buy);
        opts.strategy = "demo".into();
        opts.manager = Some(ManagerConfig { fee_ticks: inst.round_trip_fee_ticks(), time_exit_at: Some(time_exit), ..ManagerConfig::default() });
        opts.actions.push(ScheduledAction::Bracket { at: entry_at, side, qty: 1, entry_offset_ticks: Some(2), stop_ticks, target_ticks, candidate: 1 });
        plan = json!({
            "window": ny,
            "entryAt": entry_at, "entryAtBerlin": berlin_string(entry_at),
            "timeExitAt": time_exit, "timeExitAtBerlin": berlin_string(time_exit),
            "side": side, "stopTicks": stop_ticks, "targetTicks": target_ticks,
            "note": "Hand-written test order, not a strategy signal.",
        });
    }
    if rules_mode {
        let rs = setup.take().ok_or("the rules mode needs a synthetic source for now (DBN history comes with phase 0 data)")?;
        let d = date.ok_or("no date for the rules mode")?;
        let ny = rules.windows_on(d).into_iter().find(|w| w.name == "newyork").ok_or("no New York window on that day (weekend?)")?;
        let tm = &rs.rulebook.trade_management;
        let time_exit = ny.close_ns.saturating_sub(u64::from(tm.time_exit_minutes_before_window_end) * 60 * NS_PER_SEC);
        opts.strategy = "rules".into();
        opts.manager = Some(ManagerConfig { breakeven_at: tm.breakeven_at, lock_at: tm.lock_at, lock_keep: tm.lock_keep, fee_ticks: inst.round_trip_fee_ticks(), time_exit_at: Some(time_exit) });
        plan = json!({
            "window": ny,
            "timeExitAt": time_exit, "timeExitAtBerlin": berlin_string(time_exit),
            "rulebook": rs.rulebook.stamp(), "proposed": rs.rulebook.proposed(), "mode": rs.mode,
            "zones": rs.zones.len(), "warmUpBars": rs.warm_up.len(),
            "hold": rs.hold, "note": if rs.hold { "Rules engine and risk gate; each PASS waits for the desk (plan check, Signal Reviewer, your approval in Propose mode). Synthetic data." } else { "Rules only: the setup state machine and the risk gate, no agents. Synthetic data." },
        });
        opts.rules = Some(rs);
    }
    if opts.manager.is_none() {
        opts.manager = Some(ManagerConfig { fee_ticks: inst.round_trip_fee_ticks(), ..ManagerConfig::default() });
    }
    opts.paper.fee_per_side_cents = inst.fee_per_side_cents;
    state.next_id += 1;
    let id = state.next_id;
    if let Some(dir) = opt_s(p, "auditDir") {
        let name = format!("replay-{}-{id}.jsonl", input.label.replace([' ', ':', '/', '\\'], "_"));
        opts.audit_path = Some(PathBuf::from(dir).join(name));
    }
    let replay = Replay::new(input, inst, opts).map_err(|e| e.to_string())?;
    let first: Option<Ns> = replay.first_ts();
    let last: Option<Ns> = replay.last_ts();
    let summary = to_value(&replay.summary())?;
    state.sessions.insert(id, replay);
    Ok(json!({ "id": id, "firstTs": first, "lastTs": last, "summary": summary, "plan": plan }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn demo_runs_and_reports() {
        let mut st = TraderState::default();
        let out = dispatch(&mut st, "trader.replay.demo", &json!({ "source": { "kind": "synthetic", "date": "2026-12-01", "seed": 3 } })).unwrap();
        let s = &out["summary"];
        assert_eq!(s["done"], json!(true));
        assert_eq!(s["synthetic"], json!(true));
        assert_eq!(s["position"], json!(0));
        assert!(s["fills"].as_u64().unwrap() >= 2, "{s}");
        assert!(out["plan"]["entryAtBerlin"].as_str().unwrap().contains("15:35:01"));
        assert!(st.sessions.is_empty());
    }

    #[test]
    fn open_step_bracket_state() {
        let mut st = TraderState::default();
        let opened = dispatch(&mut st, "trader.replay.open", &json!({ "source": { "kind": "synthetic", "date": "2026-12-01", "seed": 5, "from": 1_796_133_600_000_000_000u64, "to": 1_796_140_800_000_000_000u64 } })).unwrap();
        let id = opened["id"].as_u64().unwrap();
        let step = dispatch(&mut st, "trader.replay.step", &json!({ "id": id, "byMs": 600_000 })).unwrap();
        assert!(!step["step"]["bars"].as_array().unwrap().is_empty());
        dispatch(&mut st, "trader.replay.bracket", &json!({ "id": id, "side": "buy", "qty": 1, "entryOffsetTicks": 2, "stopTicks": 10, "targetTicks": 20 })).unwrap();
        dispatch(&mut st, "trader.replay.step", &json!({ "id": id, "byMs": 5_000 })).unwrap();
        let state = dispatch(&mut st, "trader.replay.state", &json!({ "id": id })).unwrap();
        assert_eq!(state["orders"].as_array().unwrap().len(), 3);
        let bars = dispatch(&mut st, "trader.replay.bars", &json!({ "id": id, "tf": "1m" })).unwrap();
        assert!(bars["total"].as_u64().unwrap() >= 10);
        assert_eq!(dispatch(&mut st, "trader.replay.close", &json!({ "id": id })).unwrap()["closed"], json!(true));
        assert!(dispatch(&mut st, "trader.replay.step", &json!({ "id": id })).is_err());
    }

    #[test]
    fn windows_contracts_status() {
        let mut st = TraderState::default();
        let w = dispatch(&mut st, "trader.calendar.windows", &json!({ "date": "2027-03-15" })).unwrap();
        let sunday = dispatch(&mut st, "trader.calendar.windows", &json!({ "date": "2026-11-29" })).unwrap();
        assert!(sunday["cmeSession"].is_null() && sunday["windows"] == json!([]), "{sunday}");
        assert_eq!(w["nyBerlinGapMinutes"], json!(-60));
        let c = dispatch(&mut st, "trader.contracts", &json!({ "root": "MES", "date": "2026-12-11" })).unwrap();
        assert_eq!(c["front"], json!("MESH7"));
        let status = dispatch(&mut st, "trader.status", &json!({})).unwrap();
        assert_eq!(status["brokers"][0]["state"], json!("ready"));
        assert!(dispatch(&mut st, "trader.nope", &json!({})).is_err());
    }

    #[test]
    fn rules_mode_finds_a_setup_and_trades_it() {
        let mut st = TraderState::default();
        // Seed 67: the one PASS among the first 120 synthetic seeds (most setups are skipped for R:R).
        let q = json!({ "source": { "kind": "synthetic", "date": "2026-12-01", "seed": 67 } });
        let out = dispatch(&mut st, "trader.replay.rules", &q).unwrap();
        let (s, f) = (&out["summary"], &out["features"]);
        assert_eq!((s["setups"].as_u64(), s["gate_pass"].as_u64(), s["fills"].as_u64(), s["position"].as_i64()), (Some(1), Some(1), Some(2), Some(0)), "{s}");
        let v = &f["verdicts"][0];
        assert_eq!((v["verdict"].as_str(), v["ticket"]["qty"].as_u64(), v["ticket"]["stop_ticks"].as_i64()), (Some("PASS"), Some(4), Some(35)), "{v}");
        assert!(f["candidates"][0]["target_kind"].as_str().unwrap().starts_with("zone"), "{}", f["candidates"][0]);
        assert!(f["zones"].as_array().unwrap().len() > 10);
        assert!(!f["fvgs"].as_array().unwrap().is_empty());
        assert_eq!(f["levels"].as_array().unwrap().len(), 3, "prior day POC, high, low");
        assert!(!f["round"].as_array().unwrap().is_empty());
        assert!(out["plan"]["rulebook"].as_str().unwrap().starts_with("derneff-v1.0#"));
        assert!(out["plan"]["timeExitAtBerlin"].as_str().unwrap().contains("17:10"));
        let again = dispatch(&mut st, "trader.replay.rules", &q).unwrap();
        assert_eq!(again["summary"]["audit_last_hash"], s["audit_last_hash"], "same seed, same run");
        assert!(st.sessions.is_empty());
        let observe = dispatch(&mut st, "trader.replay.rules", &json!({ "source": q["source"], "mode": "observe" })).unwrap();
        assert_eq!((observe["summary"]["gate_block"].as_u64(), observe["summary"]["fills"].as_u64()), (Some(1), Some(0)), "observe never orders");
        assert_eq!(observe["features"]["verdicts"][0]["reasons"][0]["code"], json!("MODE_OBSERVE"));
    }

    #[test]
    fn rules_mode_needs_a_synthetic_source_for_now() {
        let mut st = TraderState::default();
        assert!(dispatch(&mut st, "trader.replay.rules", &json!({ "source": { "kind": "dbn", "path": "nope.dbn" } })).is_err());
        assert!(dispatch(&mut st, "trader.replay.rules", &json!({ "source": { "kind": "synthetic", "date": "2026-11-29" } })).is_err(), "Sunday: no window");
    }
}
