//! Zenith Paper: the fill simulator behind Auto-Paper and replay.
//!
//! It plays the broker and the exchange: orders arrive after a latency, bracket children wait at the
//! "broker" until the parent fills, OCA groups reduce and cancel each other server-side, and fills come
//! from the trade stream with conservative rules (patterns from hftbacktest, plan file 02 A1):
//!
//! - market orders and triggered stops fill at the **next** trade, plus slippage ticks;
//! - a limit that is marketable on its first trade fills at that trade's price (taker);
//! - a resting limit fills on a trade-through, or at its price once traded volume there exceeds the
//!   queue ahead of it (risk-averse queue model). Without a book, the queue ahead is unknown and only a
//!   trade-through fills it (the default, and the most conservative choice);
//! - fees per contract and side from the instrument file.
//!
//! Faults can be injected for the chaos tests (plan file 04 §8): rejected legs, rejected
//! modifications, duplicate fill reports and a lost connection.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use crate::broker::{AccountSummary, BrokerAdapter, BrokerError, BrokerEvent, BrokerOrderState, BrokerPosition, Health, Modify};
use crate::calendar::{HolidayCalendar, cme_session_bounds, cme_trade_date};
use crate::oms::{Leg, OrderSpec, OrderStatus, OrderType, Position, Tif};
use crate::types::{Aggressor, Env, NS_PER_MS, Ns, Quote, Side, Ticks, Trade};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StopFill {
    /// Fill at the trade after the one that triggered the stop (default, conservative).
    NextTrade,
    /// Fill at the triggering trade.
    TriggerTrade,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct PaperConfig {
    /// Submit → the order is live at the exchange.
    pub order_latency_ns: u64,
    pub cancel_latency_ns: u64,
    pub modify_latency_ns: u64,
    pub market_slippage_ticks: i64,
    pub stop_slippage_ticks: i64,
    pub stop_fill: StopFill,
    /// Queue ahead when no book is known. `None`: a resting limit fills only on a trade-through.
    pub unknown_queue_ahead: Option<u64>,
    pub fee_per_side_cents: i64,
    pub tick_value_cents: i64,
}

impl Default for PaperConfig {
    fn default() -> Self {
        Self {
            order_latency_ns: 120 * NS_PER_MS,
            cancel_latency_ns: 120 * NS_PER_MS,
            modify_latency_ns: 120 * NS_PER_MS,
            market_slippage_ticks: 0,
            stop_slippage_ticks: 1,
            stop_fill: StopFill::NextTrade,
            unknown_queue_ahead: None,
            fee_per_side_cents: 65,
            tick_value_cents: 125,
        }
    }
}

/// Faults for chaos tests. Each one fires once.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct PaperFaults {
    /// Reject the next order of this leg when it reaches the broker.
    pub reject_next: Option<Leg>,
    /// Reject this many of the next modifications.
    pub reject_modifies: u32,
    /// Report the next fill twice (same execution id).
    pub duplicate_next_fill: bool,
    /// The next entry fill is only this many contracts, and the rest of that entry finds no more
    /// liquidity (it keeps working until cancelled or expired).
    pub partial_entry_fill: Option<u32>,
}

#[derive(Debug, Clone)]
#[allow(clippy::struct_excessive_bools)] // independent flags of one simulated order, not a hidden state machine
struct PaperOrder {
    spec: OrderSpec,
    status: OrderStatus,
    active: bool,
    filled: u32,
    /// Trades before this time are not seen by the order.
    armed_at: Ns,
    /// The first trade after arming decides whether a limit is marketable.
    fresh: bool,
    queue_ahead: Option<u64>,
    triggered: bool,
    expire_at: Option<Ns>,
    /// Set by the `partial_entry_fill` fault: no more fills for this order.
    starved: bool,
}

impl PaperOrder {
    fn remaining(&self) -> u32 {
        self.spec.qty.saturating_sub(self.filled)
    }

    fn working(&self) -> bool {
        !self.status.is_terminal()
    }
}

#[derive(Debug, Clone)]
enum Action {
    Submit(Vec<OrderSpec>),
    Cancel(String),
    Modify(String, Modify),
}

#[derive(Debug, Clone)]
struct Pending {
    due: Ns,
    seq: u64,
    action: Action,
}

#[derive(Debug, Clone)]
pub struct ZenithPaper {
    cfg: PaperConfig,
    holidays: HolidayCalendar,
    connected: bool,
    pending: Vec<Pending>,
    seq: u64,
    orders: BTreeMap<String, PaperOrder>,
    /// Every client order id ever submitted (a reused id is refused, even after a rejection).
    known_ids: BTreeSet<String>,
    positions: BTreeMap<String, Position>,
    quote: Option<Quote>,
    last_trade: Option<Trade>,
    events: Vec<BrokerEvent>,
    executions: Vec<BrokerEvent>,
    exec_seq: u64,
    undelivered: u64,
    pub faults: PaperFaults,
}

impl ZenithPaper {
    pub fn new(cfg: PaperConfig) -> Self {
        Self {
            cfg,
            holidays: HolidayCalendar::default(),
            connected: true,
            pending: Vec::new(),
            seq: 0,
            orders: BTreeMap::new(),
            known_ids: BTreeSet::new(),
            positions: BTreeMap::new(),
            quote: None,
            last_trade: None,
            events: Vec::new(),
            executions: Vec::new(),
            exec_seq: 0,
            undelivered: 0,
            faults: PaperFaults::default(),
        }
    }

    #[must_use]
    pub fn with_holidays(mut self, holidays: HolidayCalendar) -> Self {
        self.holidays = holidays;
        self
    }

    pub fn config(&self) -> &PaperConfig {
        &self.cfg
    }

    /// Events the client never received because the link was down.
    pub fn undelivered(&self) -> u64 {
        self.undelivered
    }

    /// Simulates losing or regaining the API connection. Orders keep working at the broker meanwhile.
    pub fn set_connected(&mut self, connected: bool, now: Ns) {
        if self.connected == connected {
            return;
        }
        if connected {
            self.connected = true;
            self.events.push(BrokerEvent::Reconnected { ts: now });
        } else {
            self.events.push(BrokerEvent::Disconnected { ts: now });
            // The client sees the disconnect itself; everything after it is lost until reconciliation.
            self.connected = false;
        }
    }

    fn emit(&mut self, ev: BrokerEvent) {
        if matches!(ev, BrokerEvent::Fill { .. }) {
            self.executions.push(ev.clone());
        }
        if self.connected {
            self.events.push(ev);
        } else {
            self.undelivered += 1;
        }
    }

    fn schedule(&mut self, due: Ns, action: Action) {
        self.seq += 1;
        self.pending.push(Pending { due, seq: self.seq, action });
    }

    /// The next time something happens without a trade (an ack, a cancel, an expiry).
    pub fn next_wakeup(&self) -> Option<Ns> {
        let p = self.pending.iter().map(|p| p.due).min();
        let e = self.orders.values().filter(|o| o.working()).filter_map(|o| o.expire_at).min();
        match (p, e) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        }
    }

    /// Processes everything due up to `now`.
    pub fn advance(&mut self, now: Ns) {
        loop {
            let next = self
                .pending
                .iter()
                .enumerate()
                .filter(|(_, p)| p.due <= now)
                .min_by_key(|(_, p)| (p.due, p.seq))
                .map(|(i, _)| i);
            let Some(i) = next else { break };
            let p = self.pending.remove(i);
            match p.action {
                Action::Submit(specs) => self.arrive(specs, p.due),
                Action::Cancel(id) => self.do_cancel(&id, p.due, "requested"),
                Action::Modify(id, change) => self.do_modify(&id, &change, p.due),
            }
        }
        let expired: Vec<(String, Ns)> = self
            .orders
            .values()
            .filter(|o| o.working() && o.expire_at.is_some_and(|t| t <= now))
            .map(|o| (o.spec.id.clone(), o.expire_at.unwrap_or(now)))
            .collect();
        for (id, at) in expired {
            if let Some(o) = self.orders.get_mut(&id) {
                o.status = OrderStatus::Expired;
            }
            self.emit(BrokerEvent::Expired { id, ts: at });
        }
    }

    fn arrive(&mut self, specs: Vec<OrderSpec>, ts: Ns) {
        let mut rejected_parents: BTreeSet<String> = BTreeSet::new();
        for spec in specs {
            let id = spec.id.clone();
            if let Some(parent) = &spec.parent {
                if rejected_parents.contains(parent) {
                    self.emit(BrokerEvent::Canceled { id, ts, reason: "parent rejected".into() });
                    continue;
                }
            }
            if self.faults.reject_next == Some(spec.leg) {
                self.faults.reject_next = None;
                rejected_parents.insert(id.clone());
                self.emit(BrokerEvent::Rejected { id, ts, reason: "injected fault".into() });
                continue;
            }
            if spec.leg == Leg::Exit {
                let pos = self.positions.get(&spec.contract).map_or(0, |p| p.qty);
                if pos == 0 || pos.signum() == spec.side.sign() {
                    self.emit(BrokerEvent::Rejected { id, ts, reason: "reduce-only: nothing to reduce".into() });
                    continue;
                }
            }
            let active = spec.parent.is_none();
            let expire_at = (spec.tif == Tif::Day).then(|| cme_session_bounds(cme_trade_date(ts), &self.holidays).1);
            let mut o = PaperOrder { spec, status: OrderStatus::Accepted, active, filled: 0, armed_at: ts, fresh: true, queue_ahead: None, triggered: false, expire_at, starved: false };
            o.queue_ahead = self.initial_queue(&o);
            self.orders.insert(id.clone(), o);
            self.emit(BrokerEvent::Accepted { id: id.clone(), ts, active });
            if active {
                self.fill_on_arrival(&id, ts);
            }
        }
    }

    fn initial_queue(&self, o: &PaperOrder) -> Option<u64> {
        if o.spec.order_type != OrderType::Limit {
            return None;
        }
        let limit = o.spec.limit?;
        match self.quote {
            Some(q) => match o.spec.side {
                Side::Buy if limit > q.bid => Some(0),
                Side::Buy if limit == q.bid => Some(u64::from(q.bid_size)),
                Side::Sell if limit < q.ask => Some(0),
                Side::Sell if limit == q.ask => Some(u64::from(q.ask_size)),
                _ => self.cfg.unknown_queue_ahead,
            },
            None => self.cfg.unknown_queue_ahead,
        }
    }

    /// With a known book, market and marketable limit orders fill against it right away.
    fn fill_on_arrival(&mut self, id: &str, ts: Ns) {
        let Some(q) = self.quote else { return };
        let Some(o) = self.orders.get(id) else { return };
        let (side, ty, limit, qty) = (o.spec.side, o.spec.order_type, o.spec.limit, o.remaining());
        let touch = match side {
            Side::Buy => q.ask,
            Side::Sell => q.bid,
        };
        let px = match ty {
            OrderType::Market => Some(touch + side.sign() * self.cfg.market_slippage_ticks),
            OrderType::Limit => limit.filter(|&l| (l - touch) * side.sign() >= 0).map(|_| touch),
            OrderType::Stop => None,
        };
        if let Some(px) = px {
            self.do_fill(id, qty, px, ts);
        }
    }

    fn do_cancel(&mut self, id: &str, ts: Ns, reason: &str) {
        match self.orders.get_mut(id) {
            Some(o) if o.working() => {
                o.status = OrderStatus::Canceled;
                self.emit(BrokerEvent::Canceled { id: id.to_string(), ts, reason: reason.to_string() });
            }
            Some(_) => self.emit(BrokerEvent::CancelRejected { id: id.to_string(), ts, reason: "not working".into() }),
            None => self.emit(BrokerEvent::CancelRejected { id: id.to_string(), ts, reason: "unknown order".into() }),
        }
    }

    fn do_modify(&mut self, id: &str, change: &Modify, ts: Ns) {
        if self.faults.reject_modifies > 0 {
            self.faults.reject_modifies -= 1;
            self.emit(BrokerEvent::ModifyRejected { id: id.to_string(), ts, reason: "injected fault".into() });
            return;
        }
        let Some(o) = self.orders.get_mut(id).filter(|o| o.working()) else {
            self.emit(BrokerEvent::ModifyRejected { id: id.to_string(), ts, reason: "not working".into() });
            return;
        };
        if let Some(l) = change.limit {
            o.spec.limit = Some(l);
            o.fresh = true;
            o.armed_at = ts;
        }
        if let Some(t) = change.trigger {
            o.spec.trigger = Some(t);
        }
        if let Some(q) = change.qty {
            o.spec.qty = q.max(o.filled);
        }
        let ev = BrokerEvent::Modified { id: id.to_string(), ts, qty: change.qty, limit: change.limit, trigger: change.trigger };
        let requeue = change.limit.is_some();
        if requeue {
            let o = self.orders[id].clone();
            let q = self.initial_queue(&o);
            if let Some(o) = self.orders.get_mut(id) {
                o.queue_ahead = q;
            }
        }
        self.emit(ev);
    }

    pub fn on_quote(&mut self, q: &Quote) {
        self.advance(q.ts);
        self.quote = Some(*q);
        // Cancellations ahead of us shrink the queue (risk-averse model: never grows).
        for o in self.orders.values_mut().filter(|o| o.working() && o.active) {
            if o.spec.order_type != OrderType::Limit {
                continue;
            }
            let (level, size) = match o.spec.side {
                Side::Buy => (q.bid, q.bid_size),
                Side::Sell => (q.ask, q.ask_size),
            };
            if o.spec.limit == Some(level) {
                if let Some(ahead) = o.queue_ahead.as_mut() {
                    *ahead = (*ahead).min(u64::from(size));
                }
            }
        }
    }

    /// Runs one trade through every working order.
    pub fn on_trade(&mut self, t: &Trade) {
        self.advance(t.ts);
        self.last_trade = Some(*t);
        let ids: Vec<String> = self.orders.values().filter(|o| o.working() && o.active && o.armed_at <= t.ts).map(|o| o.spec.id.clone()).collect();
        for id in ids {
            let Some(o) = self.orders.get_mut(&id) else { continue };
            if !o.working() || !o.active || o.armed_at > t.ts || o.starved {
                continue;
            }
            let side = o.spec.side;
            let s = side.sign();
            let remaining = o.remaining();
            let mut fill: Option<(u32, Ticks)> = None;
            match o.spec.order_type {
                OrderType::Market => fill = Some((remaining, t.price + s * self.cfg.market_slippage_ticks)),
                OrderType::Stop => {
                    let trigger = o.spec.trigger.unwrap_or(t.price);
                    if o.triggered {
                        fill = Some((remaining, t.price + s * self.cfg.stop_slippage_ticks));
                    } else if (t.price - trigger) * s >= 0 {
                        o.triggered = true;
                        if self.cfg.stop_fill == StopFill::TriggerTrade {
                            fill = Some((remaining, t.price + s * self.cfg.stop_slippage_ticks));
                        }
                    }
                }
                OrderType::Limit => {
                    let l = o.spec.limit.unwrap_or(t.price);
                    // How far the trade is on our good side: > 0 means better than our limit.
                    let better = (l - t.price) * s;
                    if o.fresh {
                        o.fresh = false;
                        if better >= 0 {
                            fill = Some((remaining, t.price));
                        }
                    }
                    if fill.is_none() {
                        if better > 0 {
                            fill = Some((remaining, l));
                        } else if better == 0 {
                            let against = match side {
                                Side::Buy => t.aggressor == Aggressor::Buy,
                                Side::Sell => t.aggressor == Aggressor::Sell,
                            };
                            if against {
                                // Someone took the other side at our price: our order would have matched first.
                                fill = Some((remaining, l));
                            } else if let Some(ahead) = o.queue_ahead.as_mut() {
                                let traded = u64::from(t.size);
                                if traded > *ahead {
                                    let qty = u32::try_from((traded - *ahead).min(u64::from(remaining))).unwrap_or(remaining);
                                    *ahead = 0;
                                    fill = Some((qty, l));
                                } else {
                                    *ahead -= traded;
                                }
                            }
                        }
                    }
                }
            }
            if let Some((qty, px)) = fill {
                if qty > 0 {
                    self.do_fill(&id, qty, px, t.ts);
                }
            }
        }
    }

    fn do_fill(&mut self, id: &str, qty: u32, price: Ticks, ts: Ns) {
        let Some(o) = self.orders.get(id) else { return };
        let (contract, side, leg, oca) = (o.spec.contract.clone(), o.spec.side, o.spec.leg, o.spec.oca.clone());
        let mut qty = qty.min(o.remaining());
        if leg == Leg::Exit {
            let pos = self.positions.get(&contract).map_or(0, |p| p.qty);
            if pos == 0 || pos.signum() == side.sign() {
                self.do_cancel(id, ts, "reduce-only: nothing to reduce");
                return;
            }
            qty = qty.min(u32::try_from(pos.unsigned_abs()).unwrap_or(u32::MAX));
        }
        let mut starve = false;
        if leg == Leg::Entry && qty > 1 {
            if let Some(cap) = self.faults.partial_entry_fill.take() {
                qty = qty.min(cap.max(1));
                starve = true;
            }
        }
        if qty == 0 {
            return;
        }
        self.exec_seq += 1;
        let exec_id = format!("P{:07}", self.exec_seq);
        let fee_cents = self.cfg.fee_per_side_cents * i64::from(qty);
        let o = self.orders.get_mut(id).expect("checked above");
        o.filled += qty;
        o.starved |= starve;
        o.status = if o.filled >= o.spec.qty { OrderStatus::Filled } else { OrderStatus::PartiallyFilled };
        let parent_filled = o.filled;
        self.positions.entry(contract.clone()).or_insert_with(|| Position::new(&contract)).apply(side, qty, price, fee_cents);
        let ev = BrokerEvent::Fill { id: id.to_string(), exec_id, ts, side, qty, price, fee_cents };
        if std::mem::take(&mut self.faults.duplicate_next_fill) && self.connected {
            self.events.push(ev.clone());
        }
        self.emit(ev);

        // Bracket children follow the parent's filled quantity and go live after its first fill.
        let children: Vec<String> = self.orders.values().filter(|c| c.spec.parent.as_deref() == Some(id) && c.working()).map(|c| c.spec.id.clone()).collect();
        for cid in children {
            let c = self.orders.get_mut(&cid).expect("listed above");
            let resized = c.spec.qty != parent_filled;
            c.spec.qty = parent_filled;
            let activate = !c.active;
            if activate {
                c.active = true;
                c.armed_at = ts + 1;
                c.fresh = true;
            }
            let c = self.orders[&cid].clone();
            let q = self.initial_queue(&c);
            if let Some(c) = self.orders.get_mut(&cid) {
                if activate {
                    c.queue_ahead = q;
                }
            }
            if activate {
                self.emit(BrokerEvent::Accepted { id: cid.clone(), ts, active: true });
            }
            if resized {
                self.emit(BrokerEvent::Modified { id: cid.clone(), ts, qty: Some(parent_filled), limit: None, trigger: None });
            }
        }

        // OCA: the other members shrink by what filled here; at zero they are cancelled.
        if let Some(group) = oca {
            let others: Vec<String> = self.orders.values().filter(|x| x.spec.oca.as_deref() == Some(group.as_str()) && x.spec.id != id && x.working()).map(|x| x.spec.id.clone()).collect();
            for xid in others {
                let x = self.orders.get_mut(&xid).expect("listed above");
                let new_qty = x.spec.qty.saturating_sub(qty).max(x.filled);
                x.spec.qty = new_qty;
                if x.remaining() == 0 {
                    x.status = OrderStatus::Canceled;
                    self.emit(BrokerEvent::Canceled { id: xid, ts, reason: "oca".into() });
                } else {
                    self.emit(BrokerEvent::Modified { id: xid, ts, qty: Some(new_qty), limit: None, trigger: None });
                }
            }
        }
    }

    fn check_new_ids(&self, ids: &[&str]) -> Result<(), BrokerError> {
        match ids.iter().find(|id| self.known_ids.contains(**id)) {
            Some(id) => Err(BrokerError::DuplicateId((*id).to_string())),
            None => Ok(()),
        }
    }
}

impl BrokerAdapter for ZenithPaper {
    fn name(&self) -> &'static str {
        "zenith_paper"
    }

    fn env(&self) -> Env {
        Env::Paper
    }

    fn submit_bracket(&mut self, orders: &[OrderSpec], now: Ns) -> Result<(), BrokerError> {
        if !self.connected {
            return Err(BrokerError::NotConnected);
        }
        let ids: Vec<&str> = orders.iter().map(|o| o.id.as_str()).collect();
        self.check_new_ids(&ids)?;
        if orders.iter().any(|o| o.env != Env::Paper) {
            return Err(BrokerError::Refused("Zenith Paper only takes paper orders".into()));
        }
        self.known_ids.extend(ids.iter().map(|id| (*id).to_string()));
        self.schedule(now + self.cfg.order_latency_ns, Action::Submit(orders.to_vec()));
        Ok(())
    }

    fn submit(&mut self, order: &OrderSpec, now: Ns) -> Result<(), BrokerError> {
        self.submit_bracket(std::slice::from_ref(order), now)
    }

    fn modify(&mut self, id: &str, change: &Modify, now: Ns) -> Result<(), BrokerError> {
        if !self.connected {
            return Err(BrokerError::NotConnected);
        }
        self.schedule(now + self.cfg.modify_latency_ns, Action::Modify(id.to_string(), change.clone()));
        Ok(())
    }

    fn cancel(&mut self, id: &str, now: Ns) -> Result<(), BrokerError> {
        if !self.connected {
            return Err(BrokerError::NotConnected);
        }
        self.schedule(now + self.cfg.cancel_latency_ns, Action::Cancel(id.to_string()));
        Ok(())
    }

    fn positions(&self) -> BTreeMap<String, BrokerPosition> {
        self.positions.iter().map(|(c, p)| (c.clone(), BrokerPosition { qty: p.qty, avg_price: p.avg_price().unwrap_or(0) })).collect()
    }

    fn orders(&self) -> Vec<BrokerOrderState> {
        self.orders
            .values()
            .map(|o| BrokerOrderState { id: o.spec.id.clone(), status: o.status, active: o.active, qty: o.spec.qty, filled: o.filled, limit: o.spec.limit, trigger: o.spec.trigger })
            .collect()
    }

    fn executions(&self) -> Vec<BrokerEvent> {
        self.executions.clone()
    }

    fn account(&self) -> AccountSummary {
        let realized: i64 = self.positions.values().map(|p| p.realized_ticks).sum();
        AccountSummary {
            env: Env::Paper,
            account_id: "ZENITH-PAPER".into(),
            currency: "USD".into(),
            realized_cents: realized * self.cfg.tick_value_cents,
            fees_cents: self.positions.values().map(|p| p.fees_cents).sum(),
        }
    }

    fn health(&self) -> Health {
        Health { connected: self.connected, env: Env::Paper, detail: if self.connected { "simulated".into() } else { "simulated disconnect".into() } }
    }

    fn poll_events(&mut self, now: Ns) -> Vec<BrokerEvent> {
        self.advance(now);
        std::mem::take(&mut self.events)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::oms::{BracketRequest, BrokerCommand, EntryType, Oms, OmsConfig};

    const MS: u64 = NS_PER_MS;

    fn tr(ts: Ns, price: Ticks, size: u32, aggressor: Aggressor) -> Trade {
        Trade { ts, price, size, aggressor }
    }

    fn bracket(entry: EntryType, stop: Ticks, target: Ticks, qty: u32) -> (Oms, Vec<OrderSpec>) {
        let mut oms = Oms::new(Env::Paper, OmsConfig::default());
        let req = BracketRequest {
            strategy: "t".into(),
            day: "20261201".into(),
            candidate: 1,
            attempt: 1,
            contract: "MESZ6".into(),
            side: Side::Buy,
            qty,
            entry,
            stop,
            target,
            entry_tif: Tif::Gtc,
        };
        oms.place_bracket(&req, 0).unwrap();
        let BrokerCommand::SubmitBracket { orders } = oms.take_commands().remove(0) else { panic!() };
        (oms, orders)
    }

    fn fills(evs: &[BrokerEvent]) -> Vec<(String, u32, Ticks)> {
        evs.iter().filter_map(|e| match e {
            BrokerEvent::Fill { id, qty, price, .. } => Some((id.clone(), *qty, *price)),
            _ => None,
        }).collect()
    }

    #[test]
    fn latency_then_marketable_limit_and_target_fill() {
        let (_, orders) = bracket(EntryType::Limit(102), 90, 110, 1);
        let mut p = ZenithPaper::new(PaperConfig::default());
        p.submit_bracket(&orders, 0).unwrap();
        // A trade before the order arrives is not seen.
        p.on_trade(&tr(50 * MS, 100, 1, Aggressor::Buy));
        assert!(fills(&p.poll_events(50 * MS)).is_empty());
        // First trade after arrival at 101 ≤ 102 → taker fill at 101.
        p.on_trade(&tr(130 * MS, 101, 1, Aggressor::Buy));
        let evs = p.poll_events(130 * MS);
        assert_eq!(fills(&evs), vec![(orders[0].id.clone(), 1, 101)]);
        assert!(evs.iter().any(|e| matches!(e, BrokerEvent::Accepted { id, active: true, .. } if id == &orders[2].id)));
        // Target 110 rests; a print at 110 by a buyer does not fill it without a trade-through...
        p.on_trade(&tr(200 * MS, 109, 1, Aggressor::Buy));
        p.on_trade(&tr(210 * MS, 110, 5, Aggressor::Buy));
        assert!(fills(&p.poll_events(210 * MS)).is_empty());
        // ...a trade at 111 does, at the limit price; the stop is cancelled through OCA.
        p.on_trade(&tr(220 * MS, 111, 1, Aggressor::Buy));
        let evs = p.poll_events(220 * MS);
        assert_eq!(fills(&evs), vec![(orders[2].id.clone(), 1, 110)]);
        assert!(evs.iter().any(|e| matches!(e, BrokerEvent::Canceled { id, reason, .. } if id == &orders[1].id && reason == "oca")));
        let acct = p.account();
        assert_eq!((acct.realized_cents, acct.fees_cents), (9 * 125, 130));
    }

    #[test]
    fn stop_fills_at_the_next_trade_with_slippage() {
        let (_, orders) = bracket(EntryType::Market { reference: 100 }, 95, 120, 2);
        let mut p = ZenithPaper::new(PaperConfig::default());
        p.submit_bracket(&orders, 0).unwrap();
        p.on_trade(&tr(200 * MS, 100, 3, Aggressor::Buy));
        p.on_trade(&tr(300 * MS, 95, 1, Aggressor::Sell)); // triggers
        p.on_trade(&tr(310 * MS, 94, 1, Aggressor::Sell)); // fills here − 1 tick
        let evs = p.poll_events(310 * MS);
        assert_eq!(fills(&evs), vec![(orders[0].id.clone(), 2, 100), (orders[1].id.clone(), 2, 93)]);
        assert_eq!(p.positions()["MESZ6"].qty, 0);
    }

    #[test]
    fn queue_model_with_a_book() {
        let (_, orders) = bracket(EntryType::Limit(100), 90, 120, 3);
        let mut p = ZenithPaper::new(PaperConfig::default());
        p.on_quote(&Quote { ts: 0, bid: 100, ask: 101, bid_size: 10, ask_size: 8 });
        p.submit_bracket(&orders, 0).unwrap();
        p.advance(200 * MS);
        // 6 of the 10 ahead trade; then the queue shrinks to 2 by cancellations; then 4 trade → 2 for us.
        p.on_trade(&tr(300 * MS, 101, 1, Aggressor::Buy)); // fresh check: not marketable
        p.on_trade(&tr(310 * MS, 100, 6, Aggressor::Sell));
        p.on_quote(&Quote { ts: 320 * MS, bid: 100, ask: 101, bid_size: 2, ask_size: 8 });
        p.on_trade(&tr(330 * MS, 100, 4, Aggressor::Sell));
        let evs = p.poll_events(330 * MS);
        assert_eq!(fills(&evs), vec![(orders[0].id.clone(), 2, 100)]);
        // Children are resized to the filled quantity.
        assert!(evs.iter().any(|e| matches!(e, BrokerEvent::Modified { id, qty: Some(2), .. } if id == &orders[1].id)));
    }

    #[test]
    fn faults_and_reduce_only_exits() {
        let (_, orders) = bracket(EntryType::Limit(100), 90, 120, 1);
        let mut p = ZenithPaper::new(PaperConfig::default());
        p.faults.reject_next = Some(Leg::Stop);
        p.submit_bracket(&orders, 0).unwrap();
        let evs = p.poll_events(200 * MS);
        assert!(evs.iter().any(|e| matches!(e, BrokerEvent::Rejected { id, .. } if id == &orders[1].id)));
        // An exit with no position is refused.
        let mut exit = orders[0].clone();
        exit.id = "X1".into();
        exit.leg = Leg::Exit;
        exit.side = Side::Sell;
        exit.order_type = OrderType::Market;
        exit.parent = None;
        p.submit(&exit, 300 * MS).unwrap();
        let evs = p.poll_events(500 * MS);
        assert!(evs.iter().any(|e| matches!(e, BrokerEvent::Rejected { id, .. } if id == "X1")));
        assert_eq!(p.submit(&exit, 600 * MS), Err(BrokerError::DuplicateId("X1".into())));
    }

    #[test]
    fn disconnect_hides_events_but_orders_keep_working() {
        let (_, orders) = bracket(EntryType::Limit(102), 90, 110, 1);
        let mut p = ZenithPaper::new(PaperConfig::default());
        p.submit_bracket(&orders, 0).unwrap();
        p.advance(150 * MS);
        p.poll_events(150 * MS);
        p.set_connected(false, 160 * MS);
        p.on_trade(&tr(200 * MS, 101, 1, Aggressor::Buy));
        let evs = p.poll_events(200 * MS);
        assert_eq!(evs, vec![BrokerEvent::Disconnected { ts: 160 * MS }]);
        assert!(p.undelivered() > 0);
        assert_eq!(p.positions()["MESZ6"].qty, 1);
        assert_eq!(p.cancel("x", 210 * MS), Err(BrokerError::NotConnected));
        p.set_connected(true, 300 * MS);
        let snap = p.snapshot(300 * MS);
        assert_eq!(snap.executions.len(), 1);
    }
}
