//! Replay: one time-ordered event loop that runs a stored day through bars, profiles, the trade manager,
//! the OMS and Zenith Paper, with a virtual clock (hftbacktest's single-stream design).
//!
//! The loop always picks the earliest of: the next trade or quote, a broker ack, an OMS deadline, a
//! bar close, a trade-manager time or a scheduled action. Same input → same audit log, byte for byte.
//! Pacing ("60× speed") lives outside: callers step the clock by wall time × speed.
//!
//! Faults (feed loss, broker disconnect, rejected legs, rejected modifications, duplicate fills) can be
//! scheduled to run the chaos tests of plan file 04 §8 in replay.

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

use chrono::{Datelike, Weekday};
use serde::{Deserialize, Serialize};

use crate::audit::AuditLog;
use crate::bars::{Bar, BarSet, ClosedBar, Footprint, Timeframe};
use crate::broker::{BrokerAdapter, BrokerError, BrokerEvent};
use crate::calendar::{HolidayCalendar, berlin_date, berlin_string, cme_trade_date};
use crate::features::fvg::Fvg;
use crate::features::levels::Level;
use crate::features::zones::Zone;
use crate::instruments::Instrument;
use crate::manager::{ManagerConfig, TradeManager};
use crate::oms::{BracketRequest, BrokerCommand, EntryType, Leg, Oms, OmsConfig, OmsEvent, Tif, TradingState};
use crate::paper::{PaperConfig, ZenithPaper};
use crate::profile::DailyProfiles;
use crate::risk::{self, DeskCounters, GateContext, Mode, MonthState, ReviewRef, RiskVerdict, Ticket, Verdict};
use crate::rulebook::Rulebook;
use crate::rules::{self, RulesEngine, SetupCandidate, SetupEvent};
use crate::types::{Env, NS_PER_MS, Ns, Quote, Side, Trade};

/// The market data of one run.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ReplayInput {
    pub label: String,
    pub contract: String,
    pub source: String,
    pub synthetic: bool,
    pub trades: Vec<Trade>,
    #[serde(default)]
    pub quotes: Vec<Quote>,
}

/// Something that happens at a set time in the run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum ScheduledAction {
    /// A bracket priced from the last seen trade: entry = last + `entry_offset_ticks` in the trade's
    /// direction (a marketable limit), or a market order when `None`.
    Bracket {
        at: Ns,
        side: Side,
        qty: u32,
        #[serde(default)]
        entry_offset_ticks: Option<i64>,
        stop_ticks: i64,
        target_ticks: i64,
        #[serde(default = "one")]
        candidate: u32,
    },
    Flatten { at: Ns },
    Kill { at: Ns },
    Disconnect { at: Ns, duration_ms: u64 },
    FeedLoss { at: Ns, duration_ms: u64 },
    RejectNext { at: Ns, leg: Leg },
    RejectModifies { at: Ns, count: u32 },
    DuplicateNextFill { at: Ns },
    /// The next entry fill is only `qty` contracts and the rest finds no more liquidity.
    PartialEntryFill { at: Ns, qty: u32 },
}

fn one() -> u32 {
    1
}

impl ScheduledAction {
    pub fn at(&self) -> Ns {
        match self {
            Self::Bracket { at, .. }
            | Self::Flatten { at }
            | Self::Kill { at }
            | Self::Disconnect { at, .. }
            | Self::FeedLoss { at, .. }
            | Self::RejectNext { at, .. }
            | Self::RejectModifies { at, .. }
            | Self::DuplicateNextFill { at }
            | Self::PartialEntryFill { at, .. } => *at,
        }
    }
}

/// The rules engine and risk gate for a run (roadmap phase 2: rules-only, no agents yet).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RulesSetup {
    pub rulebook: Rulebook,
    pub zones: Vec<Zone>,
    pub mode: Mode,
    /// Fixed levels for the day (the prior day's POC, high and low).
    #[serde(default)]
    pub levels: Vec<Level>,
    /// Closed bars from before the run (the prior day and today's earlier session), oldest first, that
    /// warm up ATR, EMA, FVGs and the zones' sides. Derived from the same source, so not logged.
    #[serde(default, skip_serializing)]
    pub warm_up: Vec<Bar>,
    /// Hold a gate PASS until `decide` (the desk's Signal Reviewer and, in Propose mode, the user). The
    /// replay clock stands still while a decision is pending (roadmap phase 3, the desk loop).
    #[serde(default)]
    pub hold: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ReplayOptions {
    pub timeframes: Vec<Timeframe>,
    pub footprint: Vec<Timeframe>,
    /// Closed bars of these timeframes go into the audit log.
    pub audit_bars: Vec<Timeframe>,
    pub paper: PaperConfig,
    pub oms: OmsConfig,
    pub manager: Option<ManagerConfig>,
    pub actions: Vec<ScheduledAction>,
    pub audit_path: Option<PathBuf>,
    /// Keep closed bars and footprints in memory for the UI.
    pub keep_bars: bool,
    pub strategy: String,
    /// Berlin trade day used in client order ids (`YYYYMMDD`).
    pub day: String,
    /// Run the rules engine and the risk gate on closed bars.
    pub rules: Option<RulesSetup>,
}

impl Default for ReplayOptions {
    fn default() -> Self {
        Self {
            timeframes: Timeframe::ALL.to_vec(),
            footprint: vec![Timeframe::M5, Timeframe::M15],
            audit_bars: vec![Timeframe::M5, Timeframe::M15],
            paper: PaperConfig::default(),
            oms: OmsConfig::default(),
            manager: None,
            actions: Vec::new(),
            audit_path: None,
            keep_bars: true,
            strategy: "manual".into(),
            day: "00000000".into(),
            rules: None,
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReplaySummary {
    pub label: String,
    pub contract: String,
    pub source: String,
    pub synthetic: bool,
    pub code_version: String,
    pub done: bool,
    pub clock: Ns,
    pub clock_berlin: String,
    pub trades_total: u64,
    pub trades_processed: u64,
    pub trades_hidden_by_feed_loss: u64,
    pub late_trades: u64,
    pub bars: BTreeMap<String, u64>,
    pub orders: u64,
    pub fills: u64,
    pub position: i64,
    pub realized_ticks: i64,
    pub realized_cents: i64,
    pub fees_cents: i64,
    pub net_cents: i64,
    pub state: String,
    pub alarms: Vec<String>,
    pub denials: Vec<String>,
    pub audit_path: Option<String>,
    pub audit_lines: u64,
    pub audit_last_hash: String,
    pub undelivered_broker_events: u64,
    /// Rules mode: setups found, and the gate's PASS / BLOCK counts.
    pub setups: u64,
    pub gate_pass: u64,
    pub gate_block: u64,
}

/// What one step produced, for the UI.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct StepReport {
    pub clock: Ns,
    pub done: bool,
    pub bars: Vec<Bar>,
    pub events: Vec<serde_json::Value>,
    /// A held gate PASS waiting for the desk's decision (the clock stops until `decide`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub waiting: Option<serde_json::Value>,
}

#[derive(Debug, Serialize)]
struct RunHeader<'a> {
    label: &'a str,
    contract: &'a str,
    source: &'a str,
    synthetic: bool,
    code_version: &'a str,
    instrument: &'a str,
    tick_size: &'a str,
    trades: usize,
    quotes: usize,
    options: &'a ReplayOptions,
}

#[derive(Debug)]
pub struct Replay {
    input: ReplayInput,
    instrument: Instrument,
    opts: ReplayOptions,
    idx: usize,
    qidx: usize,
    clock: Ns,
    done: bool,
    bars: BarSet,
    profiles: DailyProfiles,
    paper: ZenithPaper,
    oms: Oms,
    manager: TradeManager,
    audit: AuditLog,
    actions: Vec<ScheduledAction>,
    feed_down_until: Option<Ns>,
    reconnect_at: Option<Ns>,
    last_price: Option<i64>,
    kept: BTreeMap<Timeframe, Vec<Bar>>,
    footprints: Vec<Footprint>,
    step_bars: Vec<Bar>,
    step_events: Vec<serde_json::Value>,
    stats: Stats,
    io_error: Option<String>,
    rules: Option<RulesRuntime>,
    last_trade_ts: Ns,
}

#[derive(Debug)]
struct RulesRuntime {
    engine: RulesEngine,
    mode: Mode,
    levels: Vec<Level>,
    used: BTreeSet<u32>,
    attempts: u32,
    pending_entry: Option<(String, Ns)>,
    candidates: Vec<SetupCandidate>,
    verdicts: Vec<RiskVerdict>,
    hold: bool,
    awaiting: Option<Awaiting>,
}

/// A gate PASS held for the desk's decision.
#[derive(Debug, Clone)]
struct Awaiting {
    cand: SetupCandidate,
    verdict: RiskVerdict,
    at: Ns,
}

/// What the rules engine knows, for the UI and later the Chart Brief.
#[derive(Debug, Clone, Serialize)]
pub struct RulesView<'a> {
    pub rulebook: String,
    pub proposed: Vec<&'a str>,
    pub mode: Mode,
    pub zones: &'a [Zone],
    pub levels: &'a [Level],
    pub fvgs: &'a [Fvg],
    pub candidates: &'a [SetupCandidate],
    pub verdicts: &'a [RiskVerdict],
    pub atr5: Option<f64>,
    pub atr15: Option<f64>,
    pub sideways: bool,
    /// The setup waiting for the desk's decision, if any.
    pub awaiting: Option<u32>,
}

#[derive(Debug, Default)]
struct Stats {
    processed: u64,
    hidden: u64,
    bars: BTreeMap<String, u64>,
    fills: u64,
    alarms: Vec<String>,
    denials: Vec<String>,
}

impl Replay {
    pub fn new(input: ReplayInput, instrument: Instrument, mut opts: ReplayOptions) -> std::io::Result<Self> {
        let mut actions = std::mem::take(&mut opts.actions);
        actions.sort_by_key(ScheduledAction::at);
        let audit = match &opts.audit_path {
            Some(p) => AuditLog::create(p, Env::Paper, None)?,
            None => AuditLog::memory(Env::Paper),
        };
        let mut paper_cfg = opts.paper.clone();
        paper_cfg.tick_value_cents = instrument.tick_value_cents;
        let manager = TradeManager::new(opts.manager.clone().unwrap_or_default());
        let clock = input.trades.first().map_or(0, |t| t.ts.saturating_sub(1));
        let rules = opts.rules.as_ref().map(|rs| {
            let mut engine = RulesEngine::new(rs.rulebook.clone(), instrument.clone(), rs.zones.clone());
            engine.warm_up(&rs.warm_up);
            RulesRuntime {
                engine, mode: rs.mode, levels: rs.levels.clone(), used: BTreeSet::new(), attempts: 0, pending_entry: None,
                candidates: Vec::new(), verdicts: Vec::new(), hold: rs.hold, awaiting: None,
            }
        });
        let warm_up_bars = opts.rules.as_ref().map_or(0, |rs| rs.warm_up.len());
        let mut r = Self {
            bars: BarSet::new(&opts.timeframes, &opts.footprint),
            profiles: DailyProfiles::default(),
            paper: ZenithPaper::new(paper_cfg),
            oms: Oms::new(Env::Paper, opts.oms.clone()),
            manager,
            audit,
            actions,
            feed_down_until: None,
            reconnect_at: None,
            last_price: None,
            kept: BTreeMap::new(),
            footprints: Vec::new(),
            step_bars: Vec::new(),
            step_events: Vec::new(),
            stats: Stats::default(),
            io_error: None,
            rules,
            last_trade_ts: 0,
            idx: 0,
            qidx: 0,
            clock,
            done: false,
            input,
            instrument,
            opts,
        };
        let mut header_opts = r.opts.clone();
        header_opts.actions.clone_from(&r.actions);
        // Where the log is written is not part of the run: the same input must hash the same anywhere.
        header_opts.audit_path = None;
        let header = RunHeader {
            label: &r.input.label,
            contract: &r.input.contract,
            source: &r.input.source,
            synthetic: r.input.synthetic,
            code_version: crate::CODE_VERSION,
            instrument: &r.instrument.root,
            tick_size: &r.instrument.tick_size,
            trades: r.input.trades.len(),
            quotes: r.input.quotes.len(),
            options: &header_opts,
        };
        let header = serde_json::to_value(&header).unwrap_or_default();
        r.log(clock, "run", &header);
        if let Some(rt) = &r.rules {
            let rb = rt.engine.rulebook();
            let info = serde_json::json!({
                "rulebook": rb.stamp(), "proposed": rb.proposed().len(), "mode": rt.mode,
                "zones": rt.engine.memory.zones.len(), "warm_up_bars": warm_up_bars,
                "atr5": rt.engine.atr5(), "atr15": rt.engine.atr15(),
            });
            r.log(clock, "rules", &info);
        }
        Ok(r)
    }

    fn log<T: Serialize>(&mut self, ts: Ns, kind: &str, data: &T) {
        if let Err(e) = self.audit.append(ts, kind, data) {
            self.io_error.get_or_insert_with(|| e.to_string());
        }
    }

    fn record<T: Serialize>(&mut self, ts: Ns, kind: &str, data: &T) {
        self.log(ts, kind, data);
        if self.step_events.len() < 500 {
            let mut v = serde_json::to_value(data).unwrap_or_default();
            if let Some(o) = v.as_object_mut() {
                o.insert("_kind".into(), serde_json::Value::String(kind.to_string()));
                o.insert("_ts".into(), serde_json::Value::from(ts));
            }
            self.step_events.push(v);
        }
    }

    pub fn clock(&self) -> Ns {
        self.clock
    }

    pub fn is_done(&self) -> bool {
        self.done
    }

    pub fn oms(&self) -> &Oms {
        &self.oms
    }

    pub fn instrument(&self) -> &Instrument {
        &self.instrument
    }

    /// The last trade price the replay has seen.
    pub fn last_price(&self) -> Option<i64> {
        self.last_price
    }

    pub fn paper(&self) -> &ZenithPaper {
        &self.paper
    }

    pub fn bars(&self, tf: Timeframe) -> &[Bar] {
        self.kept.get(&tf).map_or(&[], Vec::as_slice)
    }

    pub fn footprints(&self) -> &[Footprint] {
        &self.footprints
    }

    pub fn profiles(&self) -> &DailyProfiles {
        &self.profiles
    }

    pub fn audit(&self) -> &AuditLog {
        &self.audit
    }

    pub fn first_ts(&self) -> Option<Ns> {
        self.input.trades.first().map(|t| t.ts)
    }

    pub fn last_ts(&self) -> Option<Ns> {
        self.input.trades.last().map(|t| t.ts)
    }

    /// Adds an action (for example a bracket the user clicked) at `at` (never before the clock).
    pub fn schedule(&mut self, mut action: ScheduledAction) {
        let now = self.clock;
        match &mut action {
            ScheduledAction::Bracket { at, .. }
            | ScheduledAction::Flatten { at }
            | ScheduledAction::Kill { at }
            | ScheduledAction::Disconnect { at, .. }
            | ScheduledAction::FeedLoss { at, .. }
            | ScheduledAction::RejectNext { at, .. }
            | ScheduledAction::RejectModifies { at, .. }
            | ScheduledAction::DuplicateNextFill { at }
            | ScheduledAction::PartialEntryFill { at, .. } => *at = (*at).max(now),
        }
        let pos = self.actions.partition_point(|a| a.at() <= action.at());
        self.actions.insert(pos, action);
    }

    fn next_time(&self) -> Option<Ns> {
        [
            self.input.trades.get(self.idx).map(|t| t.ts),
            self.input.quotes.get(self.qidx).map(|q| q.ts),
            self.paper.next_wakeup(),
            self.oms.next_deadline(),
            self.bars.next_close(),
            self.manager.next_wakeup(),
            self.actions.first().map(ScheduledAction::at),
            self.feed_down_until,
            self.reconnect_at,
            self.rules.as_ref().and_then(|r| r.pending_entry.as_ref().map(|p| p.1)),
        ]
        .into_iter()
        .flatten()
        .min()
    }

    /// Runs until the clock reaches `until` (or the data ends).
    pub fn step_until(&mut self, until: Ns) -> StepReport {
        let mut stuck = 0u32;
        let mut last_t = None;
        while !self.done && !self.is_waiting() {
            let Some(t) = self.next_time() else {
                self.finish();
                break;
            };
            if t > until {
                break;
            }
            if last_t == Some(t) {
                stuck += 1;
                if stuck > 10_000 {
                    self.io_error.get_or_insert_with(|| format!("replay made no progress at {t}"));
                    self.finish();
                    break;
                }
            } else {
                stuck = 0;
                last_t = Some(t);
            }
            self.clock = self.clock.max(t);
            self.tick(t);
        }
        if !self.done && !self.is_waiting() && until != Ns::MAX && until > self.clock {
            self.clock = until;
        }
        StepReport {
            clock: self.clock,
            done: self.done,
            bars: std::mem::take(&mut self.step_bars),
            events: std::mem::take(&mut self.step_events),
            waiting: self.waiting(),
        }
    }

    /// True while a held gate PASS waits for `decide`.
    pub fn is_waiting(&self) -> bool {
        self.rules.as_ref().is_some_and(|r| r.awaiting.is_some())
    }

    /// The held setup, its verdict and ticket, for the desk.
    pub fn waiting(&self) -> Option<serde_json::Value> {
        let w = self.rules.as_ref()?.awaiting.as_ref()?;
        Some(serde_json::json!({ "candidate": w.cand, "verdict": w.verdict, "at": w.at }))
    }

    /// The desk's decision on the held PASS. A take runs the gate once more (the final check, now with the
    /// review behind it) and places the bracket; a skip ends the setup. `by` says who decided (reviewer, user,
    /// rules, plan, deadline, kill) and goes into the audit log with the note.
    pub fn decide(&mut self, take: bool, by: &str, note: &str, review_id: Option<&str>) -> Result<serde_json::Value, String> {
        let mut rt = self.rules.take().ok_or("not a rules replay")?;
        let out = self.decide_in(&mut rt, take, by, note, review_id);
        self.rules = Some(rt);
        out
    }

    fn decide_in(&mut self, rt: &mut RulesRuntime, take: bool, by: &str, note: &str, review_id: Option<&str>) -> Result<serde_json::Value, String> {
        let Some(w) = rt.awaiting.take() else { return Err("no setup is waiting for a decision".into()) };
        let t = self.clock;
        let id = w.cand.id;
        let by: String = by.chars().take(40).collect();
        let note: String = note.chars().take(600).collect();
        let review_id: Option<String> = review_id.map(|r| r.chars().take(80).collect());
        if !take {
            rt.used.insert(id);
            let d = serde_json::json!({ "candidate_id": id, "take": false, "by": by, "note": note, "review_id": review_id, "outcome": "skipped" });
            self.record(t, "decision", &d);
            return Ok(d);
        }
        let review = review_id.clone().map_or(ReviewRef::RulesOnly, |r| ReviewRef::Take { review_id: r });
        let ctx = self.gate_context(rt, &w.cand, t);
        let desk = self.desk_counters(rt);
        let v = risk::evaluate(rt.engine.rulebook(), &ctx, &desk, &w.cand, &review);
        let ticket = if v.verdict == Verdict::Pass { v.ticket.clone() } else { None };
        let Some(tk) = ticket else {
            self.record(t, "risk_verdict", &v);
            rt.verdicts.push(v.clone());
            rt.used.insert(id);
            let d = serde_json::json!({ "candidate_id": id, "take": true, "by": by, "note": note, "review_id": review_id, "outcome": "blocked", "reasons": v.reasons });
            self.record(t, "decision", &d);
            return Ok(d);
        };
        let d = serde_json::json!({ "candidate_id": id, "take": true, "by": by, "note": note, "review_id": review_id, "outcome": "sent", "held_from": w.at });
        self.record(t, "decision", &d);
        let placed = self.place_ticket(rt, &w.cand, &tk, t);
        let mut d = d;
        if !placed {
            d["outcome"] = serde_json::json!("denied");
        }
        Ok(d)
    }

    /// Steps by `virtual_ms` of market time.
    pub fn step_by(&mut self, virtual_ms: u64) -> StepReport {
        let until = self.clock.saturating_add(virtual_ms.saturating_mul(NS_PER_MS));
        self.step_until(until)
    }

    pub fn run_to_end(&mut self) -> StepReport {
        self.step_until(Ns::MAX)
    }

    fn tick(&mut self, t: Ns) {
        // 1. Scheduled actions.
        while self.actions.first().is_some_and(|a| a.at() <= t) {
            let a = self.actions.remove(0);
            self.run_action(&a, t);
        }
        // 2. Feed and link recovery.
        if self.feed_down_until.is_some_and(|u| u <= t) {
            self.feed_down_until = None;
            let hidden = self.stats.hidden;
            self.record(t, "data_health", &serde_json::json!({ "status": "feed_restored", "trades_missed": hidden }));
        }
        if self.reconnect_at.is_some_and(|u| u <= t) {
            self.reconnect_at = None;
            self.paper.set_connected(true, t);
            self.pump(t);
            let snap = self.paper.snapshot(t);
            let fixes = self.oms.reconcile(&snap, t);
            self.record(t, "reconcile", &serde_json::json!({ "fixes": fixes }));
        }
        // 3. Timers (the entry of a rules signal expires 60 s after the bar close).
        self.expire_entry(t);
        self.oms.on_timer(t);
        let mev = self.manager.on_time(&mut self.oms, t);
        for e in &mev {
            self.record(t, "manager", e);
        }
        self.pump(t);
        // 4. Bars that close by the clock.
        let closed = self.bars.on_time(t);
        self.on_closed(closed);
        // 5. Market data at t (one record per tick keeps the order deterministic).
        let next_q = self.input.quotes.get(self.qidx).map(|q| q.ts);
        let next_t = self.input.trades.get(self.idx).map(|x| x.ts);
        if next_q.is_some_and(|q| q <= t && next_t.is_none_or(|x| q <= x)) {
            let q = self.input.quotes[self.qidx];
            self.qidx += 1;
            self.paper.on_quote(&q);
            self.pump(t);
        } else if next_t.is_some_and(|x| x <= t) {
            let tr = self.input.trades[self.idx];
            self.idx += 1;
            self.paper.on_trade(&tr);
            if self.feed_down_until.is_some() {
                self.stats.hidden += 1;
            } else {
                self.stats.processed += 1;
                let closed = self.bars.on_trade(&tr);
                self.on_closed(closed);
                self.profiles.add(&tr);
                self.last_price = Some(tr.price);
                self.last_trade_ts = tr.ts;
                let contract = self.input.contract.clone();
                self.oms.on_price(&contract, tr.price);
                let mev = self.manager.on_trade(&mut self.oms, &contract, tr.price, tr.ts);
                for e in &mev {
                    self.record(t, "manager", e);
                }
            }
            self.pump(t);
        }
    }

    fn on_closed(&mut self, closed: Vec<ClosedBar>) {
        for c in closed {
            *self.stats.bars.entry(c.bar.tf.label().to_string()).or_default() += 1;
            if self.opts.audit_bars.contains(&c.bar.tf) {
                self.log(c.bar.end, "bar", &c.bar);
            }
            if let Some(mut rt) = self.rules.take() {
                let t = self.clock.max(c.bar.end);
                self.rules_on_bar(&mut rt, &c.bar, t);
                self.rules = Some(rt);
            }
            self.step_bars.push(c.bar.clone());
            if self.opts.keep_bars {
                if let Some(fp) = c.footprint {
                    if c.bar.tf == Timeframe::M5 {
                        self.footprints.push(fp);
                    }
                }
                self.kept.entry(c.bar.tf).or_default().push(c.bar);
            }
        }
    }

    /// One closed bar through the rules engine; the clear best candidate of a 5-minute close goes to the
    /// risk gate, and in Auto-Paper a PASS becomes a bracket with the gate's ticket.
    fn rules_on_bar(&mut self, rt: &mut RulesRuntime, bar: &Bar, t: Ns) {
        let mut cands = Vec::new();
        for ev in rt.engine.on_bar(bar) {
            match ev {
                SetupEvent::Candidate(c) => {
                    self.record(t, "candidate", &c);
                    cands.push(c);
                }
                other => self.record(t, "setup", &other),
            }
        }
        if cands.is_empty() {
            return;
        }
        rt.candidates.extend(cands.iter().cloned());
        let ranking = rules::rank(&cands, rt.engine.rulebook().ranking.tie_frac);
        if cands.len() > 1 {
            self.record(t, "ranking", &ranking);
        }
        let Some(cand) = ranking.winner.and_then(|id| cands.into_iter().find(|c| c.id == id)) else { return };
        let ctx = self.gate_context(rt, &cand, t);
        let desk = self.desk_counters(rt);
        let v = risk::evaluate(rt.engine.rulebook(), &ctx, &desk, &cand, &ReviewRef::RulesOnly);
        self.record(t, "risk_verdict", &v);
        rt.verdicts.push(v.clone());
        if v.verdict != Verdict::Pass || rt.mode == Mode::Observe {
            return;
        }
        if rt.hold {
            self.record(t, "awaiting_decision", &serde_json::json!({ "candidate_id": cand.id, "ticket": v.ticket, "at": t }));
            rt.awaiting = Some(Awaiting { cand, verdict: v, at: t });
            return;
        }
        if rt.mode != Mode::AutoPaper {
            return;
        }
        let Some(tk) = v.ticket else { return };
        self.place_ticket(rt, &cand, &tk, t);
    }

    /// Sends the gate's ticket as a bracket; the entry expires with the signal (no chasing).
    fn place_ticket(&mut self, rt: &mut RulesRuntime, cand: &SetupCandidate, tk: &Ticket, t: Ns) -> bool {
        rt.attempts += 1;
        rt.used.insert(cand.id);
        let req = BracketRequest {
            strategy: self.opts.strategy.clone(),
            day: self.opts.day.clone(),
            candidate: cand.id,
            attempt: rt.attempts,
            contract: self.input.contract.clone(),
            side: tk.side,
            qty: tk.qty,
            entry: EntryType::Limit(tk.entry),
            stop: tk.stop,
            target: tk.target,
            entry_tif: Tif::Day,
        };
        let placed = match self.oms.place_bracket(&req, t) {
            Ok(ids) => {
                rt.pending_entry = Some((ids.entry, tk.expires.max(t)));
                true
            }
            Err(d) => {
                self.stats.denials.push(format!("{}: {}", d.code, d.detail));
                false
            }
        };
        self.pump(t);
        placed
    }

    fn gate_context(&self, rt: &RulesRuntime, cand: &SetupCandidate, t: Ns) -> GateContext {
        let sessions = &rt.engine.rulebook().sessions;
        let weekend = !sessions.weekends && matches!(berlin_date(t).weekday(), Weekday::Sat | Weekday::Sun);
        let holiday = HolidayCalendar::default().closed.contains(&cme_trade_date(t));
        let window = sessions.active_window(t);
        GateContext {
            now: t,
            mode: rt.mode,
            state: self.oms.state(),
            root: self.instrument.root.clone(),
            contract: self.input.contract.clone(),
            tick_value_cents: self.instrument.tick_value_cents,
            fee_per_side_cents: self.instrument.fee_per_side_cents,
            prep_done: window.is_some(),
            window,
            night_lock: sessions.in_night_lock(t),
            weekend_or_holiday: weekend || holiday,
            blackouts: Vec::new(),
            month: MonthState::Ok,
            last_price: self.last_price.unwrap_or(cand.close),
            last_trade_ts: self.last_trade_ts,
            data_ok: self.feed_down_until.is_none(),
            used: rt.used.contains(&cand.id),
        }
    }

    fn desk_counters(&self, rt: &RulesRuntime) -> DeskCounters {
        let filled = self.oms.orders().filter(|o| o.spec.leg == Leg::Entry && o.filled > 0).count();
        let open = self.oms.positions().filter(|p| p.qty != 0).count();
        DeskCounters {
            trades_today: u32::try_from(filled).unwrap_or(u32::MAX),
            attempts_today: rt.attempts,
            open_positions: u32::try_from(open).unwrap_or(u32::MAX),
            result_today: filled > 0 && open == 0,
            ..DeskCounters::default()
        }
    }

    /// No chasing: an entry still unfilled when its signal expires is cancelled (plan file 03 section 7).
    fn expire_entry(&mut self, t: Ns) {
        let Some(rt) = self.rules.as_mut() else { return };
        let Some((id, at)) = rt.pending_entry.clone() else { return };
        if t < at {
            return;
        }
        rt.pending_entry = None;
        let unfilled = self.oms.order(&id).is_some_and(|o| o.filled == 0 && o.status.is_working());
        if unfilled {
            self.record(t, "signal_expired", &serde_json::json!({ "entry": id }));
            let _ = self.oms.cancel(&id, t);
            self.pump(t);
        }
    }

    /// The rules engine's state (rules mode only).
    pub fn rules_view(&self) -> Option<RulesView<'_>> {
        let rt = self.rules.as_ref()?;
        let rb = rt.engine.rulebook();
        Some(RulesView {
            rulebook: rb.stamp(),
            proposed: rb.proposed(),
            mode: rt.mode,
            zones: &rt.engine.memory.zones,
            levels: &rt.levels,
            fvgs: &rt.engine.fvgs.gaps,
            candidates: &rt.candidates,
            verdicts: &rt.verdicts,
            awaiting: rt.awaiting.as_ref().map(|w| w.cand.id),
            atr5: rt.engine.atr5(),
            atr15: rt.engine.atr15(),
            sideways: rt.engine.sideways(),
        })
    }

    fn run_action(&mut self, a: &ScheduledAction, t: Ns) {
        self.record(t, "action", a);
        match *a {
            ScheduledAction::Bracket { side, qty, entry_offset_ticks, stop_ticks, target_ticks, candidate, .. } => {
                let Some(last) = self.last_price else {
                    self.record(t, "action_skipped", &serde_json::json!({ "reason": "no price yet" }));
                    return;
                };
                let s = side.sign();
                let (entry, reference) = match entry_offset_ticks {
                    Some(off) => (EntryType::Limit(last + s * off), last + s * off),
                    None => (EntryType::Market { reference: last }, last),
                };
                let req = BracketRequest {
                    strategy: self.opts.strategy.clone(),
                    day: self.opts.day.clone(),
                    candidate,
                    attempt: 1,
                    contract: self.input.contract.clone(),
                    side,
                    qty,
                    entry,
                    stop: reference - s * stop_ticks.abs(),
                    target: reference + s * target_ticks.abs(),
                    entry_tif: Tif::Day,
                };
                if let Err(d) = self.oms.place_bracket(&req, t) {
                    self.stats.denials.push(format!("{}: {}", d.code, d.detail));
                }
            }
            ScheduledAction::Flatten { .. } => {
                let c = self.input.contract.clone();
                self.oms.flatten(&c, "flatten requested", t);
            }
            ScheduledAction::Kill { .. } => self.oms.kill("kill switch", t),
            ScheduledAction::Disconnect { duration_ms, .. } => {
                self.paper.set_connected(false, t);
                self.reconnect_at = Some(t + duration_ms.max(1) * NS_PER_MS);
            }
            ScheduledAction::FeedLoss { duration_ms, .. } => {
                self.feed_down_until = Some(t + duration_ms.max(1) * NS_PER_MS);
                // No new entries without a feed (file 03 §4: data health fail → window closed).
                self.oms.set_state(TradingState::Reducing.max(self.oms.state()), "market data feed lost", t);
                self.record(t, "data_health", &serde_json::json!({ "status": "feed_lost", "for_ms": duration_ms }));
            }
            ScheduledAction::RejectNext { leg, .. } => self.paper.faults.reject_next = Some(leg),
            ScheduledAction::RejectModifies { count, .. } => self.paper.faults.reject_modifies = count,
            ScheduledAction::DuplicateNextFill { .. } => self.paper.faults.duplicate_next_fill = true,
            ScheduledAction::PartialEntryFill { qty, .. } => self.paper.faults.partial_entry_fill = Some(qty),
        }
        self.pump(t);
    }

    /// Moves broker events into the OMS and OMS commands to the broker until both are quiet.
    fn pump(&mut self, t: Ns) {
        for _ in 0..64 {
            let evs = self.paper.poll_events(t);
            for ev in &evs {
                if matches!(ev, BrokerEvent::Fill { .. }) {
                    self.stats.fills += 1;
                }
                self.log(ev.ts().max(t), "broker", ev);
                self.oms.on_event(ev, t);
            }
            let cmds = self.oms.take_commands();
            for cmd in &cmds {
                self.log(t, "command", cmd);
                let result = match cmd {
                    BrokerCommand::SubmitBracket { orders } => self.paper.submit_bracket(orders, t),
                    BrokerCommand::Submit { order } => self.paper.submit(order, t),
                    BrokerCommand::Modify { id, change } => self.paper.modify(id, change, t),
                    BrokerCommand::Cancel { id } => self.paper.cancel(id, t),
                };
                if let Err(e) = result {
                    self.on_send_error(cmd, &e, t);
                }
            }
            let oevs = self.oms.take_events();
            for e in &oevs {
                match e {
                    OmsEvent::Alarm { code, detail, .. } => self.stats.alarms.push(format!("{code}: {detail}")),
                    OmsEvent::ProtectionFailed { contract, reason, .. } => self.stats.alarms.push(format!("PROTECTION_FAILED {contract}: {reason}")),
                    OmsEvent::Denied { code, detail, .. } => self.stats.denials.push(format!("{code}: {detail}")),
                    _ => {}
                }
                self.record(t, "oms", e);
            }
            if evs.is_empty() && cmds.is_empty() {
                break;
            }
        }
    }

    /// A request that never reached the broker becomes the matching refusal for the OMS.
    fn on_send_error(&mut self, cmd: &BrokerCommand, e: &BrokerError, t: Ns) {
        let reason = e.to_string();
        let evs: Vec<BrokerEvent> = match cmd {
            BrokerCommand::SubmitBracket { orders } => orders.iter().map(|o| BrokerEvent::Rejected { id: o.id.clone(), ts: t, reason: reason.clone() }).collect(),
            BrokerCommand::Submit { order } => vec![BrokerEvent::Rejected { id: order.id.clone(), ts: t, reason: reason.clone() }],
            BrokerCommand::Modify { id, .. } => vec![BrokerEvent::ModifyRejected { id: id.clone(), ts: t, reason: reason.clone() }],
            BrokerCommand::Cancel { id } => vec![BrokerEvent::CancelRejected { id: id.clone(), ts: t, reason: reason.clone() }],
        };
        for ev in evs {
            self.log(t, "send_failed", &ev);
            self.oms.on_event(&ev, t);
        }
    }

    fn finish(&mut self) {
        if self.done {
            return;
        }
        let t = self.clock;
        let closed = self.bars.flush();
        self.on_closed(closed);
        self.done = true;
        let mut summary = self.summary();
        // As in the header: the file location stays out of the hashed content.
        summary.audit_path = None;
        self.log(t, "end", &summary);
        if let Err(e) = self.audit.flush() {
            self.io_error.get_or_insert_with(|| e.to_string());
        }
    }

    pub fn io_error(&self) -> Option<&str> {
        self.io_error.as_deref()
    }

    pub fn summary(&self) -> ReplaySummary {
        let pos = self.oms.position(&self.input.contract);
        let realized_ticks = pos.map_or(0, |p| p.realized_ticks);
        let fees_cents = pos.map_or(0, |p| p.fees_cents);
        let realized_cents = realized_ticks * self.instrument.tick_value_cents;
        ReplaySummary {
            label: self.input.label.clone(),
            contract: self.input.contract.clone(),
            source: self.input.source.clone(),
            synthetic: self.input.synthetic,
            code_version: crate::CODE_VERSION.to_string(),
            done: self.done,
            clock: self.clock,
            clock_berlin: berlin_string(self.clock),
            trades_total: self.input.trades.len() as u64,
            trades_processed: self.stats.processed,
            trades_hidden_by_feed_loss: self.stats.hidden,
            late_trades: self.bars.late_trades(),
            bars: self.stats.bars.clone(),
            orders: self.oms.orders().count() as u64,
            fills: self.stats.fills,
            position: pos.map_or(0, |p| p.qty),
            realized_ticks,
            realized_cents,
            fees_cents,
            net_cents: realized_cents - fees_cents,
            state: format!("{:?}", self.oms.state()).to_uppercase(),
            alarms: self.stats.alarms.clone(),
            denials: self.stats.denials.clone(),
            audit_path: self.audit.path().map(|p| p.display().to_string()),
            audit_lines: self.audit.lines_written(),
            audit_last_hash: self.audit.last_hash().to_string(),
            undelivered_broker_events: self.paper.undelivered(),
            setups: self.rules.as_ref().map_or(0, |r| r.candidates.len() as u64),
            gate_pass: self.rules.as_ref().map_or(0, |r| r.verdicts.iter().filter(|v| v.verdict == Verdict::Pass).count() as u64),
            gate_block: self.rules.as_ref().map_or(0, |r| r.verdicts.iter().filter(|v| v.verdict == Verdict::Block).count() as u64),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::calendar::{BERLIN, HolidayCalendar, local_to_ns};
    use crate::instruments::InstrumentFile;
    use crate::oms::OrderStatus;
    use crate::synthetic::{SyntheticSpec, day};
    use crate::types::NS_PER_SEC;
    use chrono::{NaiveDate, NaiveTime};

    fn mes() -> Instrument {
        InstrumentFile::builtin().get("MES").unwrap().clone()
    }

    fn date() -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 12, 1).unwrap()
    }

    fn at(h: u32, m: u32) -> Ns {
        local_to_ns(BERLIN, date(), NaiveTime::from_hms_opt(h, m, 0).unwrap())
    }

    fn input() -> ReplayInput {
        let spec = SyntheticSpec { trade_date: date(), seed: 11, start_price: 24_000, rth_rate: 2.0, from: Some(at(14, 0)), to: Some(at(18, 30)) };
        ReplayInput { label: "test".into(), contract: "MESZ6".into(), source: "synthetic:11".into(), synthetic: true, trades: day(&spec, &HolidayCalendar::default()), quotes: vec![] }
    }

    fn opts(actions: Vec<ScheduledAction>) -> ReplayOptions {
        ReplayOptions {
            actions,
            manager: Some(ManagerConfig { fee_ticks: mes().round_trip_fee_ticks(), time_exit_at: Some(at(17, 10)), ..ManagerConfig::default() }),
            strategy: "test".into(),
            day: "20261201".into(),
            ..ReplayOptions::default()
        }
    }

    fn bracket_at(t: Ns) -> ScheduledAction {
        ScheduledAction::Bracket { at: t, side: Side::Buy, qty: 2, entry_offset_ticks: Some(2), stop_ticks: 12, target_ticks: 24, candidate: 1 }
    }

    #[test]
    fn same_input_same_audit_log() {
        let run = || {
            let mut r = Replay::new(input(), mes(), opts(vec![bracket_at(at(15, 35))])).unwrap();
            r.run_to_end();
            (r.audit().memory_lines().to_vec(), r.summary())
        };
        let (a, sa) = run();
        let (b, sb) = run();
        assert_eq!(a, b);
        assert_eq!(sa, sb);
        assert!(sa.done);
        assert_eq!(sa.position, 0, "time exit or bracket leaves the run flat: {sa:?}");
        assert!(sa.fills >= 2, "{sa:?}");
        assert!(sa.alarms.is_empty(), "{:?}", sa.alarms);
        let bars_5m = sa.bars["5m"];
        assert!(bars_5m >= 50, "{bars_5m}");
        let report = crate::audit::verify_lines(a.into_iter().map(Ok)).unwrap();
        assert!(report.ok);
    }

    #[test]
    fn stepping_matches_a_single_run() {
        let mut whole = Replay::new(input(), mes(), opts(vec![bracket_at(at(15, 35))])).unwrap();
        whole.run_to_end();
        let mut stepped = Replay::new(input(), mes(), opts(vec![bracket_at(at(15, 35))])).unwrap();
        let mut steps = 0;
        while !stepped.is_done() {
            stepped.step_by(60_000);
            steps += 1;
        }
        assert!(steps > 100);
        assert_eq!(whole.audit().last_hash(), stepped.audit().last_hash());
    }

    #[test]
    fn chaos_rejected_stop_keeps_the_book_flat() {
        let mut r = Replay::new(input(), mes(), opts(vec![ScheduledAction::RejectNext { at: at(15, 34), leg: Leg::Stop }, bracket_at(at(15, 35))])).unwrap();
        r.run_to_end();
        let s = r.summary();
        assert_eq!(s.position, 0);
        // The entry was cancelled before it could fill, or flattened at once if it had filled.
        let entry = r.oms().order("test-20261201-c1-a1-E").unwrap();
        assert!(matches!(entry.status, OrderStatus::Canceled | OrderStatus::Filled), "{:?}", entry.status);
        assert!(s.alarms.iter().any(|a| a.contains("ENTRY_WITHOUT_STOP") || a.contains("PROTECTION")), "{:?}", s.alarms);
    }

    #[test]
    fn chaos_disconnect_reconciles_and_stays_protected() {
        let mut r = Replay::new(
            input(),
            mes(),
            opts(vec![bracket_at(at(15, 35)), ScheduledAction::Disconnect { at: at(15, 35) + 50 * NS_PER_MS, duration_ms: 90_000 }]),
        )
        .unwrap();
        r.step_until(at(15, 36) + 30 * NS_PER_SEC);
        // During the outage the OMS refuses new entries.
        assert_eq!(r.oms().state(), TradingState::Reducing);
        r.step_until(at(15, 40));
        let s = r.summary();
        assert!(s.undelivered_broker_events > 0, "{s:?}");
        // After reconciliation the local position equals the broker's.
        let broker = r.paper().positions().get("MESZ6").map_or(0, |p| p.qty);
        assert_eq!(r.oms().position_qty("MESZ6"), broker);
        r.run_to_end();
        assert_eq!(r.summary().position, 0);
    }

    #[test]
    fn chaos_feed_loss_blocks_entries_but_broker_keeps_working() {
        let mut r = Replay::new(
            input(),
            mes(),
            opts(vec![ScheduledAction::FeedLoss { at: at(15, 30), duration_ms: 60_000 }, bracket_at(at(15, 30) + NS_PER_SEC)]),
        )
        .unwrap();
        r.run_to_end();
        let s = r.summary();
        assert!(s.trades_hidden_by_feed_loss > 0);
        assert!(s.denials.iter().any(|d| d.starts_with("REDUCING")), "{:?}", s.denials);
        assert_eq!(s.position, 0);
    }

    #[test]
    fn chaos_duplicate_fill_and_rejected_modifications() {
        let mut r = Replay::new(
            input(),
            mes(),
            opts(vec![ScheduledAction::DuplicateNextFill { at: at(15, 34) }, ScheduledAction::RejectModifies { at: at(15, 34), count: 3 }, bracket_at(at(15, 35))]),
        )
        .unwrap();
        r.run_to_end();
        let s = r.summary();
        assert_eq!(s.position, 0);
        let dup = r.audit().memory_lines().iter().any(|l| l.contains("\"duplicate_execution\""));
        assert!(dup, "duplicate fill was reported and ignored");
    }

    #[test]
    fn chaos_partial_entry_keeps_protection_sized_and_cancels_the_rest() {
        let entry_id = "test-20261201-c1-a1-E";
        let mut r = Replay::new(input(), mes(), opts(vec![ScheduledAction::PartialEntryFill { at: at(15, 34), qty: 1 }, bracket_at(at(15, 35))])).unwrap();
        // Shortly after the entry: one of two contracts filled, and stop and target cover exactly that one.
        r.step_until(at(15, 35) + 5 * NS_PER_SEC);
        let entry = r.oms().order(entry_id).unwrap();
        assert_eq!((entry.status, entry.filled), (OrderStatus::PartiallyFilled, 1), "{entry:?}");
        assert_eq!(r.oms().position_qty("MESZ6"), 1);
        for leg in ["S", "T"] {
            let child = r.paper().orders().into_iter().find(|o| o.id == format!("test-20261201-c1-a1-{leg}")).unwrap();
            assert_eq!(child.qty, 1, "{leg} follows the filled quantity: {child:?}");
        }
        // Ten seconds after the partial fill the unfilled rest is cancelled; the position stays protected.
        r.step_until(at(15, 35) + 15 * NS_PER_SEC);
        assert_eq!(r.oms().order(entry_id).unwrap().status, OrderStatus::Canceled);
        assert_eq!(r.oms().state(), TradingState::Active);
        r.run_to_end();
        let s = r.summary();
        assert_eq!(s.position, 0);
        assert!(s.alarms.iter().any(|a| a.contains("ENTRY_REMAINDER")), "{:?}", s.alarms);
        assert!(!s.alarms.iter().any(|a| a.contains("PROTECTION")), "{:?}", s.alarms);
    }

    /// A hand-made tape: price comes down into zone Z1 (1100–1119), candle 1 closes inside, candle 2
    /// leaves strongly upward. The limit (close + 2 = 1137) rests because price holds 2–4 ticks above it.
    fn rules_tape() -> (ReplayInput, RulesSetup) {
        use crate::types::Aggressor;
        let n5 = Timeframe::M5.nanos();
        let warm_up: Vec<Bar> = (0..16u64)
            .map(|i| {
                let start = at(14, 15) + i * n5;
                Bar { tf: Timeframe::M5, start, end: start + n5, open: 1200, high: 1210, low: 1190, close: 1200, volume: 10, buy_volume: 5, sell_volume: 5, trades: 10 }
            })
            .collect();
        let s = NS_PER_SEC;
        let mut tape = vec![(at(15, 35) + s, 1180), (at(15, 36), 1185), (at(15, 37), 1105), (at(15, 40) - s / 2, 1110)];
        tape.extend([(at(15, 40) + s, 1110), (at(15, 41), 1106), (at(15, 43), 1136), (at(15, 45) - s / 2, 1135)]);
        tape.extend((0..90).map(|k| (at(15, 45) + s / 2 + k * s, 1139 + i64::try_from(k % 3).unwrap())));
        tape.extend((0..20).map(|k| (at(15, 47) + k * 10 * s, 1140)));
        let trades = tape.into_iter().map(|(ts, price)| Trade { ts, price, size: 1, aggressor: Aggressor::Buy }).collect();
        let zone = |id: &str, low, high| Zone { id: id.into(), low, high, origin: date(), peak: (low + high) / 2, height_ticks: high - low + 1, volume: 1, density_x_median: 2.0, contrast: 0.5, quality_rank: 1, merged: 0, touches: 0 };
        let input = ReplayInput { label: "rules tape".into(), contract: "MESZ6".into(), source: "test".into(), synthetic: true, trades, quotes: vec![] };
        let setup = RulesSetup { rulebook: Rulebook::builtin(), zones: vec![zone("Z1", 1100, 1119), zone("Z2", 1300, 1310)], mode: Mode::AutoPaper, levels: vec![], warm_up, hold: false };
        (input, setup)
    }

    #[test]
    fn a_rules_entry_that_does_not_fill_expires_after_a_minute() {
        let (input, setup) = rules_tape();
        let mut o = opts(vec![]);
        o.rules = Some(setup);
        let mut r = Replay::new(input, mes(), o).unwrap();
        r.run_to_end();
        let view = r.rules_view().unwrap();
        assert_eq!(view.candidates.len(), 1);
        let c = &view.candidates[0];
        assert_eq!((c.side, c.entry_ref, c.stop, c.target, c.skip.as_deref()), (Side::Buy, 1137, 1098, 1300, None));
        assert_eq!(view.verdicts[0].verdict, Verdict::Pass, "{:?}", view.verdicts[0].reasons);
        let s = r.summary();
        assert_eq!((s.fills, s.orders, s.gate_pass, s.position), (0, 3, 1, 0), "{s:?}");
        assert!(r.oms().orders().all(|o| o.status == OrderStatus::Canceled), "no chasing: the whole bracket is gone");
        let expired = r.audit().memory_lines().iter().find(|l| l.contains("\"signal_expired\"")).expect("a signal_expired line");
        assert!(expired.contains("test-20261201-c1-a1-E"), "{expired}");
    }

    #[test]
    fn the_same_rules_tape_with_a_marketable_price_fills() {
        // Price trades back down to the limit within the minute: the entry fills, stop and target go live.
        let (mut input, setup) = rules_tape();
        let t = at(15, 45) + 30 * NS_PER_SEC + NS_PER_SEC / 4;
        let pos = input.trades.partition_point(|x| x.ts < t);
        input.trades.insert(pos, Trade { ts: t, price: 1136, size: 1, aggressor: crate::types::Aggressor::Sell });
        let mut o = opts(vec![]);
        o.rules = Some(setup);
        let mut r = Replay::new(input, mes(), o).unwrap();
        r.run_to_end();
        let s = r.summary();
        assert_eq!((s.fills, s.position), (1, 4), "{s:?}");
        assert!(!r.audit().memory_lines().iter().any(|l| l.contains("\"signal_expired\"")));
    }
    #[test]
    fn a_held_pass_stops_the_clock_until_the_desk_decides() {
        let (input, mut setup) = rules_tape();
        setup.hold = true;
        setup.mode = Mode::Propose;
        let mut o = opts(vec![]);
        o.rules = Some(setup);
        let mut r = Replay::new(input, mes(), o).unwrap();
        let rep = r.run_to_end();
        let w = rep.waiting.expect("the PASS waits for the desk");
        assert_eq!(w["candidate"]["id"], 1);
        assert_eq!(w["verdict"]["verdict"], "PASS");
        assert!(!rep.done);
        assert_eq!(r.clock(), at(15, 45), "the clock stops at the bar close");
        let again = r.step_by(600_000);
        assert!(again.waiting.is_some() && again.events.is_empty() && r.clock() == at(15, 45), "nothing moves while it waits");
        assert_eq!(r.rules_view().unwrap().awaiting, Some(1));
        assert_eq!(r.summary().orders, 0);
        let d = r.decide(true, "user", "looks fine", Some("rev_1")).unwrap();
        assert_eq!(d["outcome"], "sent");
        assert!(r.decide(true, "user", "", None).is_err(), "only one decision per hold");
        assert_eq!(r.summary().orders, 3, "the bracket goes out at the held time");
        let rest = r.run_to_end();
        assert!(rest.done && rest.waiting.is_none());
        let lines = r.audit().memory_lines();
        assert!(lines.iter().any(|l| l.contains("\"awaiting_decision\"")));
        assert!(lines.iter().any(|l| l.contains("\"decision\"") && l.contains("rev_1")));
    }

    #[test]
    fn a_skipped_hold_sends_nothing() {
        let (input, mut setup) = rules_tape();
        setup.hold = true;
        let mut o = opts(vec![]);
        o.rules = Some(setup);
        let mut r = Replay::new(input, mes(), o).unwrap();
        assert!(r.run_to_end().waiting.is_some());
        let d = r.decide(false, "reviewer", "bear case: trend down", Some("rev_2")).unwrap();
        assert_eq!(d["outcome"], "skipped");
        let rest = r.run_to_end();
        assert!(rest.done);
        assert_eq!((r.summary().orders, r.summary().fills), (0, 0));
    }

    #[test]
    fn observe_never_holds() {
        let (input, mut setup) = rules_tape();
        setup.hold = true;
        setup.mode = Mode::Observe;
        let mut o = opts(vec![]);
        o.rules = Some(setup);
        let mut r = Replay::new(input, mes(), o).unwrap();
        let rep = r.run_to_end();
        assert!(rep.done && rep.waiting.is_none());
        assert_eq!(r.summary().orders, 0);
    }
}
