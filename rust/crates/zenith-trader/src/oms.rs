//! Order management: the order state machine, brackets, positions, the protection watchdog and
//! reconciliation (plan file 04 §5).
//!
//! The OMS never talks to a broker itself. It turns intents into [`BrokerCommand`]s, takes
//! [`BrokerEvent`]s back, and writes everything it decides as [`OmsEvent`]s for the audit log. That keeps
//! it deterministic and lets the same code run against Zenith Paper, IBKR paper and later live.
//!
//! Safety rules enforced here, whatever the caller wants:
//! - every entry is a bracket (stop and target at the broker, linked as an OCA group);
//! - client order ids are deterministic (`strategy-date-candidate-attempt`), and a reused id is refused;
//! - stop and target changes only in the profit direction; three failed changes → flatten;
//! - after the first fill, stop and target must be active within 2 s, else flatten and `REDUCING`;
//! - a partially filled entry has its rest cancelled after 10 s;
//! - after a disconnect the state is `REDUCING` until a reconciliation against the broker's snapshot.

use std::collections::{BTreeMap, BTreeSet, VecDeque};

use serde::{Deserialize, Serialize};

use crate::broker::{BrokerEvent, BrokerSnapshot, Modify};
use crate::types::{Env, NS_PER_SEC, Ns, Side, Ticks};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OrderType {
    Market,
    Limit,
    Stop,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Tif {
    Day,
    Gtc,
}

/// What an order is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Leg {
    Entry,
    Stop,
    Target,
    /// Flatten and other exits that only reduce a position.
    Exit,
    /// Found at the broker during reconciliation, not placed by this OMS.
    External,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OrderSpec {
    pub id: String,
    pub env: Env,
    pub contract: String,
    pub side: Side,
    pub qty: u32,
    pub order_type: OrderType,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<Ticks>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trigger: Option<Ticks>,
    pub tif: Tif,
    pub leg: Leg,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub oca: Option<String>,
    pub created: Ns,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OrderStatus {
    Initialized,
    Submitted,
    Accepted,
    PartiallyFilled,
    PendingUpdate,
    PendingCancel,
    Filled,
    Canceled,
    Rejected,
    Expired,
}

impl OrderStatus {
    pub fn is_terminal(self) -> bool {
        matches!(self, Self::Filled | Self::Canceled | Self::Rejected | Self::Expired)
    }

    /// Working at the broker (can still fill).
    pub fn is_working(self) -> bool {
        matches!(self, Self::Accepted | Self::PartiallyFilled | Self::PendingUpdate | Self::PendingCancel)
    }
}

/// Strict transitions (the `NautilusTrader` model). Anything else is logged as an invalid transition and
/// marks the OMS as needing reconciliation.
pub fn can_transition(from: OrderStatus, to: OrderStatus) -> bool {
    use OrderStatus as S;
    match from {
        S::Initialized => matches!(to, S::Submitted | S::Rejected | S::Canceled),
        S::Submitted => matches!(to, S::Accepted | S::Rejected | S::Canceled | S::PartiallyFilled | S::Filled | S::PendingCancel),
        S::Accepted => matches!(to, S::Accepted | S::PartiallyFilled | S::Filled | S::PendingUpdate | S::PendingCancel | S::Canceled | S::Expired),
        S::PartiallyFilled => matches!(to, S::PartiallyFilled | S::Filled | S::PendingUpdate | S::PendingCancel | S::Canceled | S::Expired),
        S::PendingUpdate => matches!(to, S::Accepted | S::PartiallyFilled | S::Filled | S::PendingCancel | S::Canceled | S::Expired),
        S::PendingCancel => matches!(to, S::Canceled | S::PartiallyFilled | S::Filled | S::Accepted | S::Expired),
        S::Filled | S::Canceled | S::Rejected | S::Expired => false,
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Fill {
    pub exec_id: String,
    pub order_id: String,
    pub ts: Ns,
    pub side: Side,
    pub qty: u32,
    pub price: Ticks,
    pub fee_cents: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Order {
    pub spec: OrderSpec,
    pub status: OrderStatus,
    /// Children of a bracket are inactive until the parent fills.
    pub active: bool,
    pub filled: u32,
    pub fills: Vec<Fill>,
    pub modify_failures: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    pub updated: Ns,
}

impl Order {
    pub fn remaining(&self) -> u32 {
        self.spec.qty.saturating_sub(self.filled)
    }

    /// Volume-weighted fill price, rounded to the nearest tick.
    pub fn avg_fill_price(&self) -> Option<Ticks> {
        let qty: i64 = self.fills.iter().map(|f| i64::from(f.qty)).sum();
        if qty == 0 {
            return None;
        }
        let notional: i64 = self.fills.iter().map(|f| f.price * i64::from(f.qty)).sum();
        Some((2 * notional + qty).div_euclid(2 * qty))
    }
}

/// Open lots (FIFO) keep realized P&L exact in ticks.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Position {
    pub contract: String,
    /// Signed contracts (long > 0).
    pub qty: i64,
    lots: VecDeque<(i64, Ticks)>,
    /// Realized P&L in ticks × contracts.
    pub realized_ticks: i64,
    pub fees_cents: i64,
}

impl Position {
    pub(crate) fn new(contract: &str) -> Self {
        Self { contract: contract.to_string(), ..Self::default() }
    }

    pub(crate) fn apply(&mut self, side: Side, qty: u32, price: Ticks, fee_cents: i64) {
        self.fees_cents += fee_cents;
        let mut signed = side.sign() * i64::from(qty);
        while signed != 0 {
            match self.lots.front_mut() {
                Some((lot_qty, lot_px)) if lot_qty.signum() != signed.signum() => {
                    let closing = signed.abs().min(lot_qty.abs());
                    // A long lot closed by a sell earns (price − lot price) per contract, and vice versa.
                    self.realized_ticks += closing * (price - *lot_px) * lot_qty.signum();
                    *lot_qty -= closing * lot_qty.signum();
                    signed -= closing * signed.signum();
                    if *lot_qty == 0 {
                        self.lots.pop_front();
                    }
                }
                _ => {
                    self.lots.push_back((signed, price));
                    signed = 0;
                }
            }
        }
        self.qty = self.lots.iter().map(|(q, _)| q).sum();
    }

    /// Average open price rounded to the nearest tick.
    pub fn avg_price(&self) -> Option<Ticks> {
        let qty: i64 = self.lots.iter().map(|(q, _)| q.abs()).sum();
        if qty == 0 {
            return None;
        }
        let notional: i64 = self.lots.iter().map(|(q, p)| q.abs() * p).sum();
        Some((2 * notional + qty).div_euclid(2 * qty))
    }

    fn reset_to(&mut self, qty: i64, avg_price: Ticks) {
        self.lots.clear();
        if qty != 0 {
            self.lots.push_back((qty, avg_price));
        }
        self.qty = qty;
    }
}

/// Trading states as in `NautilusTrader` (plan file 02 B1, file 04 §6).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum TradingState {
    Active,
    /// Only orders that shrink a position.
    Reducing,
    /// Everything denied except cancels.
    Halted,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EntryType {
    /// Marketable or resting limit at this price.
    Limit(Ticks),
    /// Market order; `reference` is the price used to check the stop and target sides.
    Market { reference: Ticks },
}

/// A bracket request: one entry with its stop and target.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BracketRequest {
    pub strategy: String,
    /// Berlin trade day as `YYYYMMDD`.
    pub day: String,
    pub candidate: u32,
    pub attempt: u32,
    pub contract: String,
    pub side: Side,
    pub qty: u32,
    pub entry: EntryType,
    pub stop: Ticks,
    pub target: Ticks,
    #[serde(default = "default_tif")]
    pub entry_tif: Tif,
}

fn default_tif() -> Tif {
    Tif::Day
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BracketIds {
    pub entry: String,
    pub stop: String,
    pub target: String,
}

/// Why the OMS refused something. Codes are stable for the journal and the UI.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, thiserror::Error)]
#[error("{code}: {detail}")]
pub struct Denial {
    pub code: String,
    pub detail: String,
}

fn deny(code: &str, detail: impl Into<String>) -> Denial {
    Denial { code: code.to_string(), detail: detail.into() }
}

/// What the OMS asks the broker adapter to do.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
pub enum BrokerCommand {
    SubmitBracket { orders: Vec<OrderSpec> },
    Submit { order: OrderSpec },
    Modify { id: String, change: Modify },
    Cancel { id: String },
}

/// Everything the OMS decides or learns, for the audit log.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum OmsEvent {
    OrderSubmitted { order: OrderSpec },
    OrderStatus { id: String, ts: Ns, from: OrderStatus, to: OrderStatus, #[serde(default, skip_serializing_if = "Option::is_none")] reason: Option<String> },
    OrderActivated { id: String, ts: Ns },
    OrderModified { id: String, ts: Ns, change: Modify },
    Fill { fill: Fill, position_after: i64 },
    Denied { ts: Ns, code: String, detail: String },
    StateChanged { ts: Ns, from: TradingState, to: TradingState, reason: String },
    ProtectionConfirmed { contract: String, ts: Ns, after_ms: u64 },
    ProtectionFailed { contract: String, ts: Ns, reason: String },
    Flatten { contract: String, ts: Ns, reason: String, position: i64 },
    InvalidTransition { id: String, ts: Ns, from: OrderStatus, to: OrderStatus },
    DuplicateExecution { exec_id: String, ts: Ns },
    UnknownOrderEvent { id: String, ts: Ns },
    Disconnected { ts: Ns },
    Reconciled { ts: Ns, fixes: Vec<String> },
    Alarm { ts: Ns, code: String, detail: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OmsConfig {
    /// Stop and target must be active this long after the first fill (file 04 §5.2: 2 s).
    pub protection_timeout_ns: u64,
    /// The rest of a partially filled entry is cancelled after this (file 04 §5.3: 10 s).
    pub entry_remainder_timeout_ns: u64,
    /// Failed stop/target modifications before flattening (file 04 §5.6: 3).
    pub max_modify_failures: u32,
}

impl Default for OmsConfig {
    fn default() -> Self {
        Self { protection_timeout_ns: 2 * NS_PER_SEC, entry_remainder_timeout_ns: 10 * NS_PER_SEC, max_modify_failures: 3 }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
struct ProtectionWatch {
    deadline: Option<Ns>,
    since: Option<Ns>,
    confirmed: bool,
}

#[derive(Debug, Clone)]
pub struct Oms {
    env: Env,
    cfg: OmsConfig,
    state: TradingState,
    /// Set when only a disconnect moved the state down, so a clean reconciliation may restore `ACTIVE`.
    restore_after_reconcile: bool,
    connected: bool,
    orders: BTreeMap<String, Order>,
    positions: BTreeMap<String, Position>,
    seen_exec: BTreeSet<String>,
    protection: BTreeMap<String, ProtectionWatch>,
    remainder_cancel: BTreeMap<String, Ns>,
    flattening: BTreeSet<String>,
    exit_seq: u32,
    last_price: BTreeMap<String, Ticks>,
    commands: Vec<BrokerCommand>,
    events: Vec<OmsEvent>,
}

impl Oms {
    pub fn new(env: Env, cfg: OmsConfig) -> Self {
        Self {
            env,
            cfg,
            state: TradingState::Active,
            restore_after_reconcile: false,
            connected: true,
            orders: BTreeMap::new(),
            positions: BTreeMap::new(),
            seen_exec: BTreeSet::new(),
            protection: BTreeMap::new(),
            remainder_cancel: BTreeMap::new(),
            flattening: BTreeSet::new(),
            exit_seq: 0,
            last_price: BTreeMap::new(),
            commands: Vec::new(),
            events: Vec::new(),
        }
    }

    pub fn env(&self) -> Env {
        self.env
    }

    pub fn state(&self) -> TradingState {
        self.state
    }

    pub fn order(&self, id: &str) -> Option<&Order> {
        self.orders.get(id)
    }

    pub fn orders(&self) -> impl Iterator<Item = &Order> {
        self.orders.values()
    }

    pub fn position(&self, contract: &str) -> Option<&Position> {
        self.positions.get(contract)
    }

    pub fn positions(&self) -> impl Iterator<Item = &Position> {
        self.positions.values()
    }

    pub fn position_qty(&self, contract: &str) -> i64 {
        self.positions.get(contract).map_or(0, |p| p.qty)
    }

    pub fn take_commands(&mut self) -> Vec<BrokerCommand> {
        std::mem::take(&mut self.commands)
    }

    pub fn take_events(&mut self) -> Vec<OmsEvent> {
        std::mem::take(&mut self.events)
    }

    pub fn on_price(&mut self, contract: &str, price: Ticks) {
        self.last_price.insert(contract.to_string(), price);
    }

    /// Moves the trading state. Moving up (towards `ACTIVE`) is the caller's decision; the OMS itself
    /// only ever moves down.
    pub fn set_state(&mut self, to: TradingState, reason: &str, now: Ns) {
        if self.state != to {
            self.events.push(OmsEvent::StateChanged { ts: now, from: self.state, to, reason: reason.to_string() });
            self.state = to;
        }
    }

    fn lower_state(&mut self, to: TradingState, reason: &str, now: Ns) {
        // Anything but a disconnect keeps the lower state until the user raises it.
        self.restore_after_reconcile = false;
        if to > self.state {
            self.set_state(to, reason, now);
        }
    }

    fn deny_and_log(&mut self, now: Ns, d: Denial) -> Denial {
        self.events.push(OmsEvent::Denied { ts: now, code: d.code.clone(), detail: d.detail.clone() });
        d
    }

    fn exposed(&self, contract: &str) -> bool {
        self.position_qty(contract) != 0
            || self.orders.values().any(|o| {
                o.spec.contract == contract && o.spec.leg == Leg::Entry && !o.status.is_terminal()
            })
    }

    /// Places a bracket. All checks happen before anything is sent.
    pub fn place_bracket(&mut self, req: &BracketRequest, now: Ns) -> Result<BracketIds, Denial> {
        let base = format!("{}-{}-c{}-a{}", req.strategy, req.day, req.candidate, req.attempt);
        let ids = BracketIds { entry: format!("{base}-E"), stop: format!("{base}-S"), target: format!("{base}-T") };
        let check = || -> Result<(), Denial> {
            match self.state {
                TradingState::Halted => return Err(deny("HALTED", "trading is halted")),
                TradingState::Reducing => return Err(deny("REDUCING", "only orders that reduce a position are allowed")),
                TradingState::Active => {}
            }
            if !self.connected {
                return Err(deny("NOT_CONNECTED", "broker link is down"));
            }
            if req.qty == 0 {
                return Err(deny("QTY_ZERO", "quantity must be at least 1"));
            }
            if [&ids.entry, &ids.stop, &ids.target].iter().any(|id| self.orders.contains_key(id.as_str())) {
                return Err(deny("DUPLICATE_ID", format!("{base} was already used")));
            }
            if self.exposed(&req.contract) {
                return Err(deny("ALREADY_EXPOSED", format!("{} has a position or a working entry", req.contract)));
            }
            let reference = match req.entry {
                EntryType::Limit(px) => px,
                EntryType::Market { reference } => reference,
            };
            let s = req.side.sign();
            if (req.stop - reference) * s >= 0 {
                return Err(deny("STOP_WRONG_SIDE", format!("stop {} must be on the losing side of {reference}", req.stop)));
            }
            if (req.target - reference) * s <= 0 {
                return Err(deny("TARGET_WRONG_SIDE", format!("target {} must be on the winning side of {reference}", req.target)));
            }
            Ok(())
        };
        if let Err(d) = check() {
            return Err(self.deny_and_log(now, d));
        }
        let (order_type, limit) = match req.entry {
            EntryType::Limit(px) => (OrderType::Limit, Some(px)),
            EntryType::Market { .. } => (OrderType::Market, None),
        };
        let mk = |id: &str, side, order_type, limit, trigger, tif, leg, parent: Option<&str>, oca: Option<&str>| OrderSpec {
            id: id.to_string(),
            env: self.env,
            contract: req.contract.clone(),
            side,
            qty: req.qty,
            order_type,
            limit,
            trigger,
            tif,
            leg,
            parent: parent.map(str::to_string),
            oca: oca.map(str::to_string),
            created: now,
        };
        let exit_side = req.side.opposite();
        let specs = vec![
            mk(&ids.entry, req.side, order_type, limit, None, req.entry_tif, Leg::Entry, None, None),
            mk(&ids.stop, exit_side, OrderType::Stop, None, Some(req.stop), Tif::Gtc, Leg::Stop, Some(&ids.entry), Some(&base)),
            mk(&ids.target, exit_side, OrderType::Limit, Some(req.target), None, Tif::Gtc, Leg::Target, Some(&ids.entry), Some(&base)),
        ];
        for spec in &specs {
            self.track_new(spec.clone(), now);
        }
        self.commands.push(BrokerCommand::SubmitBracket { orders: specs });
        Ok(ids)
    }

    fn track_new(&mut self, spec: OrderSpec, now: Ns) {
        self.events.push(OmsEvent::OrderSubmitted { order: spec.clone() });
        let id = spec.id.clone();
        let active = spec.parent.is_none();
        self.orders.insert(
            id,
            Order { spec, status: OrderStatus::Submitted, active, filled: 0, fills: Vec::new(), modify_failures: 0, reason: None, updated: now },
        );
    }

    fn working_leg(&self, id: &str, leg: Leg) -> Result<&Order, Denial> {
        let o = self.orders.get(id).ok_or_else(|| deny("UNKNOWN_ORDER", id.to_string()))?;
        if o.spec.leg != leg {
            return Err(deny("WRONG_LEG", format!("{id} is not a {leg:?} order")));
        }
        if o.status.is_terminal() {
            return Err(deny("NOT_WORKING", format!("{id} is {:?}", o.status)));
        }
        if o.status == OrderStatus::PendingUpdate || o.status == OrderStatus::PendingCancel {
            return Err(deny("PENDING", format!("{id} has a change in flight")));
        }
        Ok(o)
    }

    /// Moves a stop, only towards profit (file 04 §5.6), never through the last price.
    pub fn modify_stop(&mut self, id: &str, new_trigger: Ticks, now: Ns) -> Result<(), Denial> {
        let result = (|| {
            let o = self.working_leg(id, Leg::Stop)?;
            let old = o.spec.trigger.ok_or_else(|| deny("NO_TRIGGER", id.to_string()))?;
            // A sell stop protects a long: it may only move up. A buy stop protects a short: only down.
            let toward_profit = match o.spec.side {
                Side::Sell => new_trigger >= old,
                Side::Buy => new_trigger <= old,
            };
            if !toward_profit {
                return Err(deny("STOP_WIDENS", format!("{id}: {old} → {new_trigger} would widen the risk")));
            }
            if let Some(&last) = self.last_price.get(&o.spec.contract) {
                let through = match o.spec.side {
                    Side::Sell => new_trigger >= last,
                    Side::Buy => new_trigger <= last,
                };
                if through {
                    return Err(deny("STOP_THROUGH_MARKET", format!("{id}: {new_trigger} is through the last price {last}")));
                }
            }
            Ok(())
        })();
        match result {
            Ok(()) => {
                self.begin_update(id, Modify { trigger: Some(new_trigger), ..Modify::default() }, now);
                Ok(())
            }
            Err(d) => Err(self.deny_and_log(now, d)),
        }
    }

    /// Moves a target, only closer to the price (never away).
    pub fn modify_target(&mut self, id: &str, new_limit: Ticks, now: Ns) -> Result<(), Denial> {
        let result = (|| {
            let o = self.working_leg(id, Leg::Target)?;
            let old = o.spec.limit.ok_or_else(|| deny("NO_LIMIT", id.to_string()))?;
            let closer = match o.spec.side {
                Side::Sell => new_limit <= old,
                Side::Buy => new_limit >= old,
            };
            if closer { Ok(()) } else { Err(deny("TARGET_AWAY", format!("{id}: {old} → {new_limit} moves the target away"))) }
        })();
        match result {
            Ok(()) => {
                self.begin_update(id, Modify { limit: Some(new_limit), ..Modify::default() }, now);
                Ok(())
            }
            Err(d) => Err(self.deny_and_log(now, d)),
        }
    }

    fn begin_update(&mut self, id: &str, change: Modify, now: Ns) {
        self.transition(id, OrderStatus::PendingUpdate, None, now);
        self.commands.push(BrokerCommand::Modify { id: id.to_string(), change });
    }

    /// Cancels one order (always allowed, even when halted).
    pub fn cancel(&mut self, id: &str, now: Ns) -> Result<(), Denial> {
        let Some(o) = self.orders.get(id) else {
            return Err(self.deny_and_log(now, deny("UNKNOWN_ORDER", id.to_string())));
        };
        if o.status.is_terminal() || o.status == OrderStatus::PendingCancel {
            return Ok(());
        }
        self.transition(id, OrderStatus::PendingCancel, None, now);
        self.commands.push(BrokerCommand::Cancel { id: id.to_string() });
        Ok(())
    }

    /// Cancels every working order on the contract and closes the position at market.
    pub fn flatten(&mut self, contract: &str, reason: &str, now: Ns) {
        let position = self.position_qty(contract);
        self.events.push(OmsEvent::Flatten { contract: contract.to_string(), ts: now, reason: reason.to_string(), position });
        let ids: Vec<String> = self
            .orders
            .values()
            .filter(|o| o.spec.contract == contract && !o.status.is_terminal() && o.spec.leg != Leg::Exit)
            .map(|o| o.spec.id.clone())
            .collect();
        for id in ids {
            let _ = self.cancel(&id, now);
        }
        let orders = &self.orders;
        self.remainder_cancel.retain(|id, _| orders.get(id).is_none_or(|o| o.spec.contract != contract));
        let exit_working = self
            .orders
            .values()
            .any(|o| o.spec.contract == contract && o.spec.leg == Leg::Exit && !o.status.is_terminal());
        if position != 0 && !exit_working {
            self.exit_seq += 1;
            let spec = OrderSpec {
                id: format!("{contract}-X{}-{}", self.exit_seq, self.env.as_str()),
                env: self.env,
                contract: contract.to_string(),
                side: if position > 0 { Side::Sell } else { Side::Buy },
                qty: u32::try_from(position.unsigned_abs()).unwrap_or(u32::MAX),
                order_type: OrderType::Market,
                limit: None,
                trigger: None,
                tif: Tif::Day,
                leg: Leg::Exit,
                parent: None,
                oca: None,
                created: now,
            };
            self.track_new(spec.clone(), now);
            self.commands.push(BrokerCommand::Submit { order: spec });
        }
        if position != 0 {
            self.flattening.insert(contract.to_string());
        }
    }

    /// Flattens everything and halts (the kill switch's Flatten and Lockout levels).
    pub fn kill(&mut self, reason: &str, now: Ns) {
        self.set_state(TradingState::Halted, reason, now);
        let mut contracts: BTreeSet<String> = self.positions.iter().filter(|(_, p)| p.qty != 0).map(|(c, _)| c.clone()).collect();
        contracts.extend(self.orders.values().filter(|o| !o.status.is_terminal()).map(|o| o.spec.contract.clone()));
        for c in contracts {
            self.flatten(&c, reason, now);
        }
    }

    fn transition(&mut self, id: &str, to: OrderStatus, reason: Option<String>, now: Ns) -> bool {
        let Some(o) = self.orders.get_mut(id) else {
            self.events.push(OmsEvent::UnknownOrderEvent { id: id.to_string(), ts: now });
            return false;
        };
        let from = o.status;
        if from == to && to != OrderStatus::PartiallyFilled {
            return true;
        }
        if !can_transition(from, to) {
            self.events.push(OmsEvent::InvalidTransition { id: id.to_string(), ts: now, from, to });
            return false;
        }
        o.status = to;
        o.updated = now;
        if reason.is_some() {
            o.reason.clone_from(&reason);
        }
        self.events.push(OmsEvent::OrderStatus { id: id.to_string(), ts: now, from, to, reason });
        true
    }

    pub fn mark_disconnected(&mut self, now: Ns) {
        if !self.connected {
            return;
        }
        self.connected = false;
        self.events.push(OmsEvent::Disconnected { ts: now });
        if self.state == TradingState::Active {
            self.set_state(TradingState::Reducing, "broker disconnected: unreconciled", now);
            self.restore_after_reconcile = true;
        }
    }

    /// Applies one broker event.
    pub fn on_event(&mut self, ev: &BrokerEvent, now: Ns) {
        match ev {
            BrokerEvent::Disconnected { ts } => self.mark_disconnected(*ts),
            BrokerEvent::Reconnected { .. } => {}
            BrokerEvent::Accepted { id, ts, active } => {
                let was_active = self.orders.get(id).is_some_and(|o| o.active);
                let status = self.orders.get(id).map(|o| o.status);
                match status {
                    Some(OrderStatus::Submitted | OrderStatus::PendingUpdate | OrderStatus::PendingCancel) => {
                        if status != Some(OrderStatus::PendingCancel) {
                            self.transition(id, OrderStatus::Accepted, None, *ts);
                        }
                    }
                    Some(_) | None => {
                        if status.is_none() {
                            self.events.push(OmsEvent::UnknownOrderEvent { id: id.clone(), ts: *ts });
                        }
                    }
                }
                if *active && !was_active {
                    if let Some(o) = self.orders.get_mut(id) {
                        o.active = true;
                    }
                    self.events.push(OmsEvent::OrderActivated { id: id.clone(), ts: *ts });
                }
            }
            BrokerEvent::Rejected { id, ts, reason } => {
                self.transition(id, OrderStatus::Rejected, Some(reason.clone()), *ts);
                self.after_leg_lost(id, &format!("rejected: {reason}"), *ts);
            }
            BrokerEvent::Canceled { id, ts, reason } => {
                self.transition(id, OrderStatus::Canceled, Some(reason.clone()), *ts);
                if reason != "oca" {
                    self.after_leg_lost(id, &format!("canceled: {reason}"), *ts);
                }
            }
            BrokerEvent::Expired { id, ts } => {
                self.transition(id, OrderStatus::Expired, None, *ts);
                self.after_leg_lost(id, "expired", *ts);
            }
            BrokerEvent::Modified { id, ts, qty, limit, trigger } => {
                let change = Modify { limit: *limit, trigger: *trigger, qty: *qty };
                if let Some(o) = self.orders.get_mut(id) {
                    if let Some(q) = qty {
                        o.spec.qty = *q;
                    }
                    if limit.is_some() {
                        o.spec.limit = *limit;
                    }
                    if trigger.is_some() {
                        o.spec.trigger = *trigger;
                    }
                    o.modify_failures = 0;
                }
                self.events.push(OmsEvent::OrderModified { id: id.clone(), ts: *ts, change });
                if self.orders.get(id).map(|o| o.status) == Some(OrderStatus::PendingUpdate) {
                    let back = if self.orders[id].filled > 0 { OrderStatus::PartiallyFilled } else { OrderStatus::Accepted };
                    self.transition(id, back, None, *ts);
                }
            }
            BrokerEvent::ModifyRejected { id, ts, reason } => {
                let mut flatten_contract = None;
                if let Some(o) = self.orders.get_mut(id) {
                    o.modify_failures += 1;
                    if o.modify_failures >= self.cfg.max_modify_failures {
                        flatten_contract = Some(o.spec.contract.clone());
                    }
                }
                if self.orders.get(id).map(|o| o.status) == Some(OrderStatus::PendingUpdate) {
                    let back = if self.orders[id].filled > 0 { OrderStatus::PartiallyFilled } else { OrderStatus::Accepted };
                    self.transition(id, back, Some(format!("modify rejected: {reason}")), *ts);
                }
                if let Some(c) = flatten_contract {
                    self.lower_state(TradingState::Reducing, "repeated modification failures", *ts);
                    self.flatten(&c, "three failed stop/target modifications", *ts);
                }
            }
            BrokerEvent::CancelRejected { id, ts, reason } => {
                if self.orders.get(id).map(|o| o.status) == Some(OrderStatus::PendingCancel) {
                    let back = if self.orders[id].filled > 0 { OrderStatus::PartiallyFilled } else { OrderStatus::Accepted };
                    self.transition(id, back, Some(format!("cancel rejected: {reason}")), *ts);
                }
            }
            BrokerEvent::Fill { id, exec_id, ts, side, qty, price, fee_cents } => {
                self.apply_fill(id, exec_id, *ts, *side, *qty, *price, *fee_cents);
            }
        }
        self.check_protection(now);
    }

    #[allow(clippy::too_many_arguments)]
    fn apply_fill(&mut self, id: &str, exec_id: &str, ts: Ns, side: Side, qty: u32, price: Ticks, fee_cents: i64) {
        if !self.seen_exec.insert(exec_id.to_string()) {
            self.events.push(OmsEvent::DuplicateExecution { exec_id: exec_id.to_string(), ts });
            return;
        }
        let Some(o) = self.orders.get_mut(id) else {
            self.events.push(OmsEvent::UnknownOrderEvent { id: id.to_string(), ts });
            return;
        };
        let fill = Fill { exec_id: exec_id.to_string(), order_id: id.to_string(), ts, side, qty, price, fee_cents };
        o.filled += qty;
        o.fills.push(fill.clone());
        let contract = o.spec.contract.clone();
        let leg = o.spec.leg;
        let done = o.filled >= o.spec.qty;
        let first_entry_fill = leg == Leg::Entry && o.filled == qty;
        let before = self.position_qty(&contract);
        let pos = self.positions.entry(contract.clone()).or_insert_with(|| Position::new(&contract));
        pos.apply(side, qty, price, fee_cents);
        let after = pos.qty;
        self.events.push(OmsEvent::Fill { fill, position_after: after });
        self.transition(id, if done { OrderStatus::Filled } else { OrderStatus::PartiallyFilled }, None, ts);

        if leg == Leg::Entry {
            if first_entry_fill && !done {
                self.remainder_cancel.insert(id.to_string(), ts + self.cfg.entry_remainder_timeout_ns);
            }
            if done {
                self.remainder_cancel.remove(id);
            }
            // The entry filled although a stop or target is already gone (for example rejected while the
            // cancel of the entry was in flight): flatten at once, don't wait for the 2 s check.
            let lost_child = self.orders.values().find(|c| {
                c.spec.parent.as_deref() == Some(id) && matches!(c.spec.leg, Leg::Stop | Leg::Target) && c.status.is_terminal() && c.filled == 0
            });
            if let Some(c) = lost_child {
                if after != 0 && !self.flattening.contains(&contract) {
                    let why = format!("{} is {:?}", c.spec.id, c.status);
                    self.events.push(OmsEvent::ProtectionFailed { contract: contract.clone(), ts, reason: why.clone() });
                    self.lower_state(TradingState::Reducing, "entry filled without protection", ts);
                    self.flatten(&contract, &format!("entry filled without protection: {why}"), ts);
                }
            }
        }
        // An exit leg that flips the position (stop and flatten racing) must never leave a new exposure.
        if leg != Leg::Entry && before != 0 && after != 0 && before.signum() != after.signum() {
            self.events.push(OmsEvent::Alarm { ts, code: "OVERFILL".into(), detail: format!("{contract}: {before} → {after} after {id}") });
            self.lower_state(TradingState::Reducing, "an exit overfilled the position", ts);
            self.flattening.remove(&contract);
            self.flatten(&contract, "close the overfill", ts);
        }
        if after == 0 && leg != Leg::Entry {
            self.flattening.remove(&contract);
            self.protection.remove(&contract);
            // Anything still working on a flat contract is stale: the other bracket child, or the unfilled
            // rest of an entry that must not open a new position.
            let stale: Vec<String> = self
                .orders
                .values()
                .filter(|o| o.spec.contract == contract && !o.status.is_terminal() && o.status != OrderStatus::PendingCancel)
                .map(|o| o.spec.id.clone())
                .collect();
            for sid in stale {
                let _ = self.cancel(&sid, ts);
            }
        }
    }

    /// A stop or target that is gone while a position is open, or before the entry fills.
    fn after_leg_lost(&mut self, id: &str, why: &str, ts: Ns) {
        let Some(o) = self.orders.get(id) else { return };
        let (leg, contract, parent) = (o.spec.leg, o.spec.contract.clone(), o.spec.parent.clone());
        if !matches!(leg, Leg::Stop | Leg::Target) {
            if leg == Leg::Entry {
                self.remainder_cancel.remove(id);
                // An entry that never filled leaves its children with nothing to protect.
                if self.orders.get(id).is_some_and(|o| o.filled == 0) {
                    let kids: Vec<String> = self
                        .orders
                        .values()
                        .filter(|k| k.spec.parent.as_deref() == Some(id) && !k.status.is_terminal())
                        .map(|k| k.spec.id.clone())
                        .collect();
                    for k in kids {
                        let _ = self.cancel(&k, ts);
                    }
                }
            }
            return;
        }
        if self.position_qty(&contract) != 0 {
            if self.flattening.contains(&contract) {
                return;
            }
            self.events.push(OmsEvent::ProtectionFailed { contract: contract.clone(), ts, reason: format!("{id} {why}") });
            self.lower_state(TradingState::Reducing, "protection lost", ts);
            self.flatten(&contract, &format!("protection lost: {id} {why}"), ts);
        } else if let Some(p) = parent {
            // Before the fill: without its stop the entry may not stay at the broker.
            let entry_open = self.orders.get(&p).is_some_and(|e| !e.status.is_terminal() && e.filled == 0);
            if entry_open && leg == Leg::Stop {
                self.events.push(OmsEvent::Alarm { ts, code: "ENTRY_WITHOUT_STOP".into(), detail: format!("{id} {why}; cancelling {p}") });
                let _ = self.cancel(&p, ts);
            }
        }
    }

    fn is_protected(&self, contract: &str, qty: i64) -> bool {
        let need = qty.unsigned_abs();
        let exit_side = if qty > 0 { Side::Sell } else { Side::Buy };
        let covered = |leg: Leg| {
            self.orders.values().any(|o| {
                o.spec.contract == contract
                    && o.spec.leg == leg
                    && o.spec.side == exit_side
                    && o.active
                    && o.status.is_working()
                    && o.status != OrderStatus::PendingCancel
                    && u64::from(o.remaining()) >= need
            })
        };
        covered(Leg::Stop) && covered(Leg::Target)
    }

    fn check_protection(&mut self, now: Ns) {
        let open: Vec<(String, i64)> = self.positions.iter().filter(|(_, p)| p.qty != 0).map(|(c, p)| (c.clone(), p.qty)).collect();
        for (contract, qty) in open {
            if self.flattening.contains(&contract) {
                continue;
            }
            let protected = self.is_protected(&contract, qty);
            let timeout = self.cfg.protection_timeout_ns;
            let w = self.protection.entry(contract.clone()).or_default();
            if protected {
                w.deadline = None;
                if !w.confirmed {
                    let since = w.since.unwrap_or(now);
                    w.confirmed = true;
                    let after_ms = now.saturating_sub(since) / crate::types::NS_PER_MS;
                    self.events.push(OmsEvent::ProtectionConfirmed { contract, ts: now, after_ms });
                }
            } else if w.deadline.is_none() {
                w.confirmed = false;
                w.since = Some(now);
                w.deadline = Some(now + timeout);
            }
        }
    }

    /// The next time [`Oms::on_timer`] has something to do.
    pub fn next_deadline(&self) -> Option<Ns> {
        let p = self.protection.values().filter_map(|w| w.deadline).min();
        let r = self.remainder_cancel.values().copied().min();
        match (p, r) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        }
    }

    pub fn on_timer(&mut self, now: Ns) {
        let due: Vec<String> = self.remainder_cancel.iter().filter(|(_, t)| **t <= now).map(|(id, _)| id.clone()).collect();
        for id in due {
            self.remainder_cancel.remove(&id);
            if self.orders.get(&id).is_some_and(|o| o.status.is_working()) {
                self.events.push(OmsEvent::Alarm { ts: now, code: "ENTRY_REMAINDER".into(), detail: format!("cancelling the unfilled rest of {id}") });
                let _ = self.cancel(&id, now);
            }
        }
        self.check_protection(now);
        let expired: Vec<String> = self
            .protection
            .iter()
            .filter(|(_, w)| w.deadline.is_some_and(|d| d <= now))
            .map(|(c, _)| c.clone())
            .collect();
        for contract in expired {
            if let Some(w) = self.protection.get_mut(&contract) {
                w.deadline = None;
            }
            if self.position_qty(&contract) == 0 || self.flattening.contains(&contract) {
                continue;
            }
            self.events.push(OmsEvent::ProtectionFailed {
                contract: contract.clone(),
                ts: now,
                reason: format!("stop and target not active within {} ms", self.cfg.protection_timeout_ns / crate::types::NS_PER_MS),
            });
            self.lower_state(TradingState::Reducing, "protection not confirmed", now);
            self.flatten(&contract, "protection not confirmed in time", now);
        }
    }

    /// Rebuilds local state from the broker's snapshot (file 04 §5.3). The broker is right.
    pub fn reconcile(&mut self, snap: &BrokerSnapshot, now: Ns) -> Vec<String> {
        let mut fixes = Vec::new();
        // 1. Executions we missed.
        for ev in &snap.executions {
            if let BrokerEvent::Fill { id, exec_id, ts, side, qty, price, fee_cents } = ev {
                if !self.seen_exec.contains(exec_id) && self.orders.contains_key(id) {
                    fixes.push(format!("missed fill {exec_id} on {id}: {qty} @ {price}"));
                    self.apply_fill(id, exec_id, *ts, *side, *qty, *price, *fee_cents);
                }
            }
        }
        // 2. Orders.
        let broker: BTreeMap<&str, &crate::broker::BrokerOrderState> = snap.orders.iter().map(|o| (o.id.as_str(), o)).collect();
        let local_open: Vec<String> = self.orders.values().filter(|o| !o.status.is_terminal()).map(|o| o.spec.id.clone()).collect();
        for id in local_open {
            match broker.get(id.as_str()) {
                None => {
                    fixes.push(format!("{id} unknown at the broker → canceled"));
                    self.force_status(&id, OrderStatus::Canceled, now);
                }
                Some(b) => {
                    let o = self.orders.get_mut(&id).expect("listed above");
                    if o.status != b.status || o.active != b.active || o.spec.qty != b.qty {
                        fixes.push(format!("{id}: {:?}/{} → {:?}/{}", o.status, o.active, b.status, b.active));
                    }
                    o.active = b.active;
                    o.spec.qty = b.qty;
                    if b.limit.is_some() {
                        o.spec.limit = b.limit;
                    }
                    if b.trigger.is_some() {
                        o.spec.trigger = b.trigger;
                    }
                    let status = b.status;
                    self.force_status(&id, status, now);
                }
            }
        }
        for b in &snap.orders {
            if !self.orders.contains_key(&b.id) && !b.status.is_terminal() {
                fixes.push(format!("{} found at the broker, adopted as external", b.id));
                self.events.push(OmsEvent::Alarm { ts: now, code: "EXTERNAL_ORDER".into(), detail: b.id.clone() });
                self.orders.insert(
                    b.id.clone(),
                    Order {
                        spec: OrderSpec {
                            id: b.id.clone(),
                            env: self.env,
                            contract: String::new(),
                            side: Side::Buy,
                            qty: b.qty,
                            order_type: if b.trigger.is_some() { OrderType::Stop } else { OrderType::Limit },
                            limit: b.limit,
                            trigger: b.trigger,
                            tif: Tif::Gtc,
                            leg: Leg::External,
                            parent: None,
                            oca: None,
                            created: now,
                        },
                        status: b.status,
                        active: b.active,
                        filled: b.filled,
                        fills: Vec::new(),
                        modify_failures: 0,
                        reason: Some("adopted during reconciliation".into()),
                        updated: now,
                    },
                );
            }
        }
        // 3. Positions.
        let mut contracts: BTreeSet<String> = self.positions.keys().cloned().collect();
        contracts.extend(snap.positions.keys().cloned());
        for c in contracts {
            let theirs = snap.positions.get(&c).copied().unwrap_or(crate::broker::BrokerPosition { qty: 0, avg_price: 0 });
            let ours = self.position_qty(&c);
            if ours != theirs.qty {
                fixes.push(format!("position {c}: {ours} → {}", theirs.qty));
                self.positions.entry(c.clone()).or_insert_with(|| Position::new(&c)).reset_to(theirs.qty, theirs.avg_price);
            }
            if theirs.qty == 0 {
                self.flattening.remove(&c);
            }
        }
        self.connected = true;
        self.events.push(OmsEvent::Reconciled { ts: now, fixes: fixes.clone() });
        if std::mem::take(&mut self.restore_after_reconcile) && self.state == TradingState::Reducing {
            self.set_state(TradingState::Active, "reconciled after reconnect", now);
        }
        for w in self.protection.values_mut() {
            w.deadline = None;
            w.confirmed = false;
        }
        self.check_protection(now);
        fixes
    }

    fn force_status(&mut self, id: &str, to: OrderStatus, now: Ns) {
        if let Some(o) = self.orders.get_mut(id) {
            let from = o.status;
            if from != to {
                o.status = to;
                o.updated = now;
                self.events.push(OmsEvent::OrderStatus { id: id.to_string(), ts: now, from, to, reason: Some("reconciled".into()) });
            }
        }
        if to.is_terminal() {
            self.remainder_cancel.remove(id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const S: u64 = NS_PER_SEC;

    fn req(side: Side, entry: Ticks, stop: Ticks, target: Ticks) -> BracketRequest {
        BracketRequest {
            strategy: "derneff".into(),
            day: "20261201".into(),
            candidate: 1,
            attempt: 1,
            contract: "MESZ6".into(),
            side,
            qty: 2,
            entry: EntryType::Limit(entry),
            stop,
            target,
            entry_tif: Tif::Day,
        }
    }

    fn accept_all(oms: &mut Oms, ids: &BracketIds, ts: Ns) {
        oms.on_event(&BrokerEvent::Accepted { id: ids.entry.clone(), ts, active: true }, ts);
        oms.on_event(&BrokerEvent::Accepted { id: ids.stop.clone(), ts, active: false }, ts);
        oms.on_event(&BrokerEvent::Accepted { id: ids.target.clone(), ts, active: false }, ts);
    }

    fn fill(id: &str, exec: &str, ts: Ns, side: Side, qty: u32, price: Ticks) -> BrokerEvent {
        BrokerEvent::Fill { id: id.into(), exec_id: exec.into(), ts, side, qty, price, fee_cents: 65 * i64::from(qty) }
    }

    #[test]
    fn transitions_are_strict() {
        assert!(can_transition(OrderStatus::Submitted, OrderStatus::Accepted));
        assert!(can_transition(OrderStatus::PendingCancel, OrderStatus::Filled));
        assert!(!can_transition(OrderStatus::Filled, OrderStatus::Canceled));
        assert!(!can_transition(OrderStatus::Initialized, OrderStatus::Filled));
    }

    #[test]
    fn bracket_checks_and_ids() {
        let mut oms = Oms::new(Env::Paper, OmsConfig::default());
        let d = oms.place_bracket(&req(Side::Buy, 100, 101, 120), 0).unwrap_err();
        assert_eq!(d.code, "STOP_WRONG_SIDE");
        let d = oms.place_bracket(&req(Side::Sell, 100, 110, 101), 0).unwrap_err();
        assert_eq!(d.code, "TARGET_WRONG_SIDE");
        let ids = oms.place_bracket(&req(Side::Buy, 100, 90, 120), 0).unwrap();
        assert_eq!(ids.entry, "derneff-20261201-c1-a1-E");
        let cmds = oms.take_commands();
        let BrokerCommand::SubmitBracket { orders } = &cmds[0] else { panic!("bracket") };
        assert_eq!(orders.len(), 3);
        assert_eq!(orders[1].oca.as_deref(), Some("derneff-20261201-c1-a1"));
        assert_eq!(orders[1].parent.as_deref(), Some(ids.entry.as_str()));
        // Same id again, and a second entry while one is working, are both refused.
        assert_eq!(oms.place_bracket(&req(Side::Buy, 100, 90, 120), 0).unwrap_err().code, "DUPLICATE_ID");
        let mut other = req(Side::Buy, 100, 90, 120);
        other.candidate = 2;
        assert_eq!(oms.place_bracket(&other, 0).unwrap_err().code, "ALREADY_EXPOSED");
        oms.set_state(TradingState::Reducing, "test", 0);
        other.contract = "MGCG7".into();
        assert_eq!(oms.place_bracket(&other, 0).unwrap_err().code, "REDUCING");
    }

    #[test]
    fn protection_confirmed_and_round_trip_pnl() {
        let mut oms = Oms::new(Env::Paper, OmsConfig::default());
        let ids = oms.place_bracket(&req(Side::Buy, 100, 90, 120), 0).unwrap();
        accept_all(&mut oms, &ids, S / 10);
        oms.on_event(&fill(&ids.entry, "e1", S, Side::Buy, 2, 100), S);
        assert_eq!(oms.position_qty("MESZ6"), 2);
        assert_eq!(oms.next_deadline(), Some(3 * S));
        oms.on_event(&BrokerEvent::Accepted { id: ids.stop.clone(), ts: S, active: true }, S);
        oms.on_event(&BrokerEvent::Accepted { id: ids.target.clone(), ts: S, active: true }, S);
        assert!(oms.take_events().iter().any(|e| matches!(e, OmsEvent::ProtectionConfirmed { after_ms: 0, .. })));
        assert_eq!(oms.next_deadline(), None);
        // Target fills; the broker cancels the stop through OCA.
        oms.on_event(&fill(&ids.target, "t1", 5 * S, Side::Sell, 2, 120), 5 * S);
        oms.on_event(&BrokerEvent::Canceled { id: ids.stop.clone(), ts: 5 * S, reason: "oca".into() }, 5 * S);
        let p = oms.position("MESZ6").unwrap();
        assert_eq!((p.qty, p.realized_ticks, p.fees_cents), (0, 40, 260));
        assert_eq!(oms.state(), TradingState::Active);
    }

    #[test]
    fn missing_protection_flattens_after_two_seconds() {
        let mut oms = Oms::new(Env::Paper, OmsConfig::default());
        let ids = oms.place_bracket(&req(Side::Buy, 100, 90, 120), 0).unwrap();
        accept_all(&mut oms, &ids, 0);
        oms.take_commands();
        oms.on_event(&fill(&ids.entry, "e1", S, Side::Buy, 2, 100), S);
        oms.on_timer(S + S / 2);
        assert!(oms.take_commands().is_empty());
        oms.on_timer(3 * S);
        assert_eq!(oms.state(), TradingState::Reducing);
        let cmds = oms.take_commands();
        assert!(cmds.iter().any(|c| matches!(c, BrokerCommand::Submit { order } if order.leg == Leg::Exit && order.qty == 2 && order.side == Side::Sell)));
        assert!(cmds.iter().any(|c| matches!(c, BrokerCommand::Cancel { id } if id == &ids.stop)));
    }

    #[test]
    fn stop_rejected_before_fill_cancels_the_entry() {
        let mut oms = Oms::new(Env::Paper, OmsConfig::default());
        let ids = oms.place_bracket(&req(Side::Buy, 100, 90, 120), 0).unwrap();
        oms.take_commands();
        oms.on_event(&BrokerEvent::Accepted { id: ids.entry.clone(), ts: 1, active: true }, 1);
        oms.on_event(&BrokerEvent::Rejected { id: ids.stop.clone(), ts: 1, reason: "test".into() }, 1);
        assert!(oms.take_commands().iter().any(|c| matches!(c, BrokerCommand::Cancel { id } if id == &ids.entry)));
    }

    #[test]
    fn stop_moves_only_towards_profit() {
        let mut oms = Oms::new(Env::Paper, OmsConfig::default());
        let ids = oms.place_bracket(&req(Side::Buy, 100, 90, 120), 0).unwrap();
        accept_all(&mut oms, &ids, 0);
        oms.on_price("MESZ6", 108);
        assert_eq!(oms.modify_stop(&ids.stop, 85, 1).unwrap_err().code, "STOP_WIDENS");
        assert_eq!(oms.modify_stop(&ids.stop, 108, 1).unwrap_err().code, "STOP_THROUGH_MARKET");
        oms.modify_stop(&ids.stop, 102, 1).unwrap();
        assert_eq!(oms.order(&ids.stop).unwrap().status, OrderStatus::PendingUpdate);
        assert_eq!(oms.modify_stop(&ids.stop, 103, 1).unwrap_err().code, "PENDING");
        oms.on_event(&BrokerEvent::Modified { id: ids.stop.clone(), ts: 2, qty: None, limit: None, trigger: Some(102) }, 2);
        assert_eq!(oms.order(&ids.stop).unwrap().spec.trigger, Some(102));
        assert_eq!(oms.modify_target(&ids.target, 125, 3).unwrap_err().code, "TARGET_AWAY");
    }

    #[test]
    fn three_failed_modifications_flatten() {
        let mut oms = Oms::new(Env::Paper, OmsConfig::default());
        let ids = oms.place_bracket(&req(Side::Buy, 100, 90, 120), 0).unwrap();
        accept_all(&mut oms, &ids, 0);
        oms.on_event(&fill(&ids.entry, "e1", 1, Side::Buy, 2, 100), 1);
        oms.take_commands();
        for i in 0..3 {
            oms.modify_stop(&ids.stop, 95 + i, 2).unwrap();
            oms.on_event(&BrokerEvent::ModifyRejected { id: ids.stop.clone(), ts: 3, reason: "test".into() }, 3);
        }
        assert!(oms.take_commands().iter().any(|c| matches!(c, BrokerCommand::Submit { order } if order.leg == Leg::Exit)));
    }

    #[test]
    fn duplicate_executions_are_ignored() {
        let mut oms = Oms::new(Env::Paper, OmsConfig::default());
        let ids = oms.place_bracket(&req(Side::Buy, 100, 90, 120), 0).unwrap();
        accept_all(&mut oms, &ids, 0);
        oms.on_event(&fill(&ids.entry, "e1", 1, Side::Buy, 1, 100), 1);
        oms.on_event(&fill(&ids.entry, "e1", 1, Side::Buy, 1, 100), 1);
        assert_eq!(oms.position_qty("MESZ6"), 1);
        assert!(oms.take_events().iter().any(|e| matches!(e, OmsEvent::DuplicateExecution { .. })));
        // Partial entry: the rest is cancelled after 10 s.
        assert_eq!(oms.next_deadline(), Some((1 + 2 * S).min(1 + 10 * S)));
        oms.on_timer(1 + 10 * S);
        assert!(oms.take_commands().iter().any(|c| matches!(c, BrokerCommand::Cancel { id } if id == &ids.entry)));
    }

    #[test]
    fn reconcile_restores_the_broker_state() {
        use crate::broker::{BrokerOrderState, BrokerPosition};
        let mut oms = Oms::new(Env::Paper, OmsConfig::default());
        let ids = oms.place_bracket(&req(Side::Buy, 100, 90, 120), 0).unwrap();
        accept_all(&mut oms, &ids, 0);
        oms.mark_disconnected(S);
        assert_eq!(oms.state(), TradingState::Reducing);
        // While we were away: the entry filled and the children went active.
        let snap = BrokerSnapshot {
            ts: 2 * S,
            orders: vec![
                BrokerOrderState { id: ids.entry.clone(), status: OrderStatus::Filled, active: true, qty: 2, filled: 2, limit: Some(100), trigger: None },
                BrokerOrderState { id: ids.stop.clone(), status: OrderStatus::Accepted, active: true, qty: 2, filled: 0, limit: None, trigger: Some(90) },
                BrokerOrderState { id: ids.target.clone(), status: OrderStatus::Accepted, active: true, qty: 2, filled: 0, limit: Some(120), trigger: None },
            ],
            positions: [("MESZ6".to_string(), BrokerPosition { qty: 2, avg_price: 100 })].into_iter().collect(),
            executions: vec![fill(&ids.entry, "e1", S + 1, Side::Buy, 2, 100)],
        };
        let fixes = oms.reconcile(&snap, 2 * S);
        assert!(fixes.iter().any(|f| f.starts_with("missed fill e1")));
        assert_eq!(oms.position_qty("MESZ6"), 2);
        assert_eq!(oms.order(&ids.stop).unwrap().status, OrderStatus::Accepted);
        assert!(oms.order(&ids.stop).unwrap().active);
        assert_eq!(oms.state(), TradingState::Active);
        assert_eq!(oms.next_deadline(), None);
    }

    #[test]
    fn fifo_pnl_for_a_short() {
        let mut p = Position::new("X");
        p.apply(Side::Sell, 2, 100, 0);
        p.apply(Side::Buy, 1, 95, 0);
        assert_eq!((p.qty, p.realized_ticks), (-1, 5));
        p.apply(Side::Buy, 2, 102, 0);
        assert_eq!((p.qty, p.realized_ticks, p.avg_price()), (1, 3, Some(102)));
    }
}
