//! The broker interface. Zenith Paper implements it now; IBKR (phase 1, once the paper login exists),
//! Kraken and MT5 later. Every adapter has to pass the same contract tests against a recorded session.
//!
//! The interface is event-driven: requests return at once, and everything the broker says comes back as
//! [`BrokerEvent`]s from [`BrokerAdapter::poll_events`]. That fits both the simulator (driven by the
//! replay clock) and a socket client (driven by its reader thread).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::oms::{OrderSpec, OrderStatus};
use crate::types::{Env, Ns, Side, Ticks};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, thiserror::Error)]
pub enum BrokerError {
    #[error("not connected to the broker")]
    NotConnected,
    #[error("unknown order {0}")]
    UnknownOrder(String),
    #[error("duplicate client order id {0}")]
    DuplicateId(String),
    #[error("refused: {0}")]
    Refused(String),
}

/// What the broker reports. `id` is always our client order id.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "event", rename_all = "snake_case")]
pub enum BrokerEvent {
    /// The broker holds the order. Bracket children are accepted inactive and become active when the
    /// parent fills (IBKR shows them as `PreSubmitted` until then).
    Accepted { id: String, ts: Ns, active: bool },
    Rejected { id: String, ts: Ns, reason: String },
    Fill { id: String, exec_id: String, ts: Ns, side: Side, qty: u32, price: Ticks, fee_cents: i64 },
    Canceled { id: String, ts: Ns, reason: String },
    Expired { id: String, ts: Ns },
    /// A modification took effect (also used when the broker resizes bracket children).
    Modified {
        id: String,
        ts: Ns,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        qty: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        limit: Option<Ticks>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        trigger: Option<Ticks>,
    },
    ModifyRejected { id: String, ts: Ns, reason: String },
    CancelRejected { id: String, ts: Ns, reason: String },
    Disconnected { ts: Ns },
    Reconnected { ts: Ns },
}

impl BrokerEvent {
    pub fn ts(&self) -> Ns {
        match self {
            Self::Accepted { ts, .. }
            | Self::Rejected { ts, .. }
            | Self::Fill { ts, .. }
            | Self::Canceled { ts, .. }
            | Self::Expired { ts, .. }
            | Self::Modified { ts, .. }
            | Self::ModifyRejected { ts, .. }
            | Self::CancelRejected { ts, .. }
            | Self::Disconnected { ts }
            | Self::Reconnected { ts } => *ts,
        }
    }

    pub fn order_id(&self) -> Option<&str> {
        match self {
            Self::Accepted { id, .. }
            | Self::Rejected { id, .. }
            | Self::Fill { id, .. }
            | Self::Canceled { id, .. }
            | Self::Expired { id, .. }
            | Self::Modified { id, .. }
            | Self::ModifyRejected { id, .. }
            | Self::CancelRejected { id, .. } => Some(id),
            Self::Disconnected { .. } | Self::Reconnected { .. } => None,
        }
    }
}

/// A change to a working order. Only the fields that are `Some` change.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Modify {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<Ticks>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trigger: Option<Ticks>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub qty: Option<u32>,
}

/// The broker's view of one order, for reconciliation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BrokerOrderState {
    pub id: String,
    pub status: OrderStatus,
    pub active: bool,
    pub qty: u32,
    pub filled: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<Ticks>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trigger: Option<Ticks>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct BrokerPosition {
    /// Signed contracts (long > 0).
    pub qty: i64,
    /// Average open price in ticks, rounded to the nearest tick (0 when flat).
    pub avg_price: Ticks,
}

/// Everything needed to rebuild local state after a reconnect.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct BrokerSnapshot {
    pub ts: Ns,
    pub orders: Vec<BrokerOrderState>,
    pub positions: BTreeMap<String, BrokerPosition>,
    /// Executions since the session start (the OMS skips the ones it has already seen).
    pub executions: Vec<BrokerEvent>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Health {
    pub connected: bool,
    pub env: Env,
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccountSummary {
    pub env: Env,
    pub account_id: String,
    pub currency: String,
    pub realized_cents: i64,
    pub fees_cents: i64,
}

/// One interface for every broker (plan file 01 §4 rule 2).
pub trait BrokerAdapter {
    fn name(&self) -> &'static str;
    fn env(&self) -> Env;

    /// Sends a bracket (parent first, then children) as one group.
    fn submit_bracket(&mut self, orders: &[OrderSpec], now: Ns) -> Result<(), BrokerError>;
    /// Sends a single order (exits and flattening).
    fn submit(&mut self, order: &OrderSpec, now: Ns) -> Result<(), BrokerError>;
    fn modify(&mut self, id: &str, change: &Modify, now: Ns) -> Result<(), BrokerError>;
    fn cancel(&mut self, id: &str, now: Ns) -> Result<(), BrokerError>;

    fn positions(&self) -> BTreeMap<String, BrokerPosition>;
    fn orders(&self) -> Vec<BrokerOrderState>;
    fn executions(&self) -> Vec<BrokerEvent>;
    fn account(&self) -> AccountSummary;
    fn health(&self) -> Health;

    /// Drains what the broker has said up to `now`.
    fn poll_events(&mut self, now: Ns) -> Vec<BrokerEvent>;

    /// The full state, for reconciliation.
    fn snapshot(&self, now: Ns) -> BrokerSnapshot {
        BrokerSnapshot { ts: now, orders: self.orders(), positions: self.positions(), executions: self.executions() }
    }
}
