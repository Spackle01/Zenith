//! Trade management for an open bracket (strategy §9–§10, plan file 03 §7):
//!
//! - a trade **at** 1/3 of the target distance moves the stop to break-even (entry ± round-trip fees,
//!   rounded up to a tick);
//! - a trade at 2/3 locks 1/3 of the target distance;
//! - the time exit closes the position 20 minutes before the window ends.
//!
//! All stop moves go through [`Oms::modify_stop`], which only allows moves towards profit.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::oms::{Leg, Oms, OrderStatus};
use crate::types::{Ns, Ticks};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ManagerConfig {
    /// Break-even trigger as a fraction of the target distance: `num/den` (1/3).
    pub breakeven_at: (i64, i64),
    /// Lock trigger (2/3).
    pub lock_at: (i64, i64),
    /// Part of the target distance the lock keeps (1/3).
    pub lock_keep: (i64, i64),
    /// Round-trip fees in ticks, added to the break-even stop.
    pub fee_ticks: i64,
    /// Close everything at this time (window end − 20 min).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub time_exit_at: Option<Ns>,
}

impl Default for ManagerConfig {
    fn default() -> Self {
        Self { breakeven_at: (1, 3), lock_at: (2, 3), lock_keep: (1, 3), fee_ticks: 0, time_exit_at: None }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Stage {
    Initial,
    BreakEven,
    Locked,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ManagerEvent {
    pub ts: Ns,
    pub action: String,
    pub entry_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub new_stop: Option<Ticks>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub denied: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct TradeManager {
    cfg: ManagerConfig,
    stages: BTreeMap<String, Stage>,
    time_exit_done: bool,
}

fn ceil_frac(dist: i64, (num, den): (i64, i64)) -> i64 {
    (dist * num + den - 1).div_euclid(den)
}

fn floor_frac(dist: i64, (num, den): (i64, i64)) -> i64 {
    (dist * num).div_euclid(den)
}

impl TradeManager {
    pub fn new(cfg: ManagerConfig) -> Self {
        Self { cfg, stages: BTreeMap::new(), time_exit_done: false }
    }

    pub fn config(&self) -> &ManagerConfig {
        &self.cfg
    }

    /// Checks every open bracket on `contract` against a trade at `price`.
    pub fn on_trade(&mut self, oms: &mut Oms, contract: &str, price: Ticks, ts: Ns) -> Vec<ManagerEvent> {
        let mut out = Vec::new();
        if oms.position_qty(contract) == 0 {
            return out;
        }
        let entries: Vec<(String, i64, Ticks)> = oms
            .orders()
            .filter(|o| o.spec.contract == contract && o.spec.leg == Leg::Entry && o.filled > 0)
            .filter_map(|o| Some((o.spec.id.clone(), o.spec.side.sign(), o.avg_fill_price()?)))
            .collect();
        for (entry_id, s, entry_px) in entries {
            let child = |leg: Leg| {
                oms.orders()
                    .find(|o| o.spec.parent.as_deref() == Some(entry_id.as_str()) && o.spec.leg == leg && o.status.is_working())
                    .map(|o| (o.spec.id.clone(), o.spec.trigger.or(o.spec.limit)))
            };
            let (Some((stop_id, Some(stop_px))), Some((_, Some(target_px)))) = (child(Leg::Stop), child(Leg::Target)) else { continue };
            if oms.order(&stop_id).is_some_and(|o| o.status == OrderStatus::PendingUpdate) {
                continue;
            }
            let dist = (target_px - entry_px) * s;
            if dist <= 0 {
                continue;
            }
            let stage = *self.stages.get(&entry_id).unwrap_or(&Stage::Initial);
            let reached = |frac| (price - (entry_px + s * ceil_frac(dist, frac))) * s >= 0;
            let (next, new_stop, action) = if stage < Stage::Locked && reached(self.cfg.lock_at) {
                (Stage::Locked, entry_px + s * floor_frac(dist, self.cfg.lock_keep), "lock")
            } else if stage < Stage::BreakEven && reached(self.cfg.breakeven_at) {
                (Stage::BreakEven, entry_px + s * self.cfg.fee_ticks, "breakeven")
            } else {
                continue;
            };
            // Never move a stop backwards (for example when the lock level is below an earlier stop).
            if (new_stop - stop_px) * s <= 0 {
                self.stages.insert(entry_id.clone(), next);
                continue;
            }
            match oms.modify_stop(&stop_id, new_stop, ts) {
                Ok(()) => {
                    self.stages.insert(entry_id.clone(), next);
                    out.push(ManagerEvent { ts, action: action.into(), entry_id, new_stop: Some(new_stop), denied: None });
                }
                Err(d) => {
                    if d.code != "PENDING" {
                        self.stages.insert(entry_id.clone(), next);
                    }
                    out.push(ManagerEvent { ts, action: action.into(), entry_id, new_stop: Some(new_stop), denied: Some(d.code) });
                }
            }
        }
        out
    }

    /// The time exit.
    pub fn on_time(&mut self, oms: &mut Oms, now: Ns) -> Vec<ManagerEvent> {
        let Some(at) = self.cfg.time_exit_at else { return Vec::new() };
        if self.time_exit_done || now < at {
            return Vec::new();
        }
        self.time_exit_done = true;
        let contracts: Vec<String> = oms.positions().filter(|p| p.qty != 0).map(|p| p.contract.clone()).collect();
        let working: Vec<String> = oms.orders().filter(|o| o.spec.leg == Leg::Entry && o.status.is_working()).map(|o| o.spec.contract.clone()).collect();
        let mut all: Vec<String> = contracts.into_iter().chain(working).collect();
        all.sort();
        all.dedup();
        all.into_iter()
            .map(|c| {
                oms.flatten(&c, "time exit: 20 minutes before the window ends", now);
                ManagerEvent { ts: now, action: "time_exit".into(), entry_id: c, new_stop: None, denied: None }
            })
            .collect()
    }

    pub fn next_wakeup(&self) -> Option<Ns> {
        if self.time_exit_done { None } else { self.cfg.time_exit_at }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::broker::BrokerEvent;
    use crate::oms::{BracketRequest, EntryType, OmsConfig, Tif};
    use crate::types::{Env, Side};

    #[test]
    fn breakeven_then_lock() {
        let mut oms = Oms::new(Env::Paper, OmsConfig::default());
        let ids = oms
            .place_bracket(
                &BracketRequest { strategy: "t".into(), day: "d".into(), candidate: 1, attempt: 1, contract: "C".into(), side: Side::Buy, qty: 1, entry: EntryType::Limit(100), stop: 90, target: 130, entry_tif: Tif::Day },
                0,
            )
            .unwrap();
        for id in [&ids.entry, &ids.stop, &ids.target] {
            oms.on_event(&BrokerEvent::Accepted { id: id.clone(), ts: 1, active: true }, 1);
        }
        oms.on_event(&BrokerEvent::Fill { id: ids.entry.clone(), exec_id: "e".into(), ts: 2, side: Side::Buy, qty: 1, price: 100, fee_cents: 0 }, 2);
        let mut m = TradeManager::new(ManagerConfig { fee_ticks: 2, ..ManagerConfig::default() });
        assert!(m.on_trade(&mut oms, "C", 109, 3).is_empty());
        oms.on_price("C", 110);
        let ev = m.on_trade(&mut oms, "C", 110, 4);
        assert_eq!((ev[0].action.as_str(), ev[0].new_stop), ("breakeven", Some(102)));
        // While the change is in flight, nothing else is sent.
        assert!(m.on_trade(&mut oms, "C", 125, 5).is_empty());
        oms.on_event(&BrokerEvent::Modified { id: ids.stop.clone(), ts: 6, qty: None, limit: None, trigger: Some(102) }, 6);
        oms.on_price("C", 120);
        let ev = m.on_trade(&mut oms, "C", 120, 7);
        assert_eq!((ev[0].action.as_str(), ev[0].new_stop), ("lock", Some(110)));
    }
}
