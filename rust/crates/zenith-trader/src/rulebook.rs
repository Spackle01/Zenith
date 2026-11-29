//! The strategy as a versioned rulebook (plan file 03 §7). JSON, like `instruments.json`, because the
//! crate has no YAML parser; the content is what the plan calls `derneff-v1.yaml`.
//!
//! Every value carries a source in `sources`: `strategy §n` (stated in the strategy) or `proposed …`
//! (a default from the plan, waiting for the strategist). A paper session only counts toward the
//! evaluation when no `proposed` value is left.

use std::collections::BTreeMap;
use std::fmt::Write as _;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::bars::Timeframe;
use crate::calendar::SessionRules;
use crate::features::zones::ZoneParams;

const BUILTIN: &str = include_str!("rulebook-derneff-v1.json");

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Limits {
    pub trades_per_day: u32,
    pub entry_attempts_per_day: u32,
    pub open_positions: u32,
    pub stop_after_any_result_today: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LotStep {
    pub max_ticks: i64,
    pub inclusive: bool,
    pub lots: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Sizing {
    pub account_equity_cents: i64,
    pub money_at_risk_pct: f64,
    pub max_contracts: u32,
    pub tick_range: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EntryRules {
    /// Marketable limit: last trade + this many ticks in the trade's direction.
    pub offset_ticks: i64,
    /// The limit must stay within this many ticks of the last trade (L15).
    pub collar_ticks: i64,
    pub expiry_secs: u64,
    /// The signal also expires once price has run this part of the target distance (L16).
    pub expiry_move_frac: f64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Stops {
    pub buffer_ticks: BTreeMap<String, i64>,
    pub min_ticks: i64,
    pub max_ticks: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Candle2 {
    pub beyond_zone_frac: f64,
    pub min_body_frac: f64,
    pub min_range_atr: f64,
    pub close_outer_frac: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Filters {
    pub sideways_bars: usize,
    pub sideways_atr_frac: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TargetRules {
    pub min_rr: f64,
    pub fvg_if_zone_farther_atr15: f64,
    pub round_caution_frac: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Ranking {
    pub tie_frac: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FvgRules {
    pub timeframes: Vec<Timeframe>,
    pub min_atr_frac: f64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TradeManagement {
    pub breakeven_at: (i64, i64),
    pub lock_at: (i64, i64),
    pub lock_keep: (i64, i64),
    pub time_exit_minutes_before_window_end: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Drawdown {
    pub pause_pct: f64,
    pub lock_pct: f64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OrderRate {
    pub per_minute: u32,
    pub per_day: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DataRules {
    pub max_trade_age_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Rulebook {
    pub id: String,
    pub version: String,
    pub instruments: Vec<String>,
    pub limits: Limits,
    pub lot_table: Vec<LotStep>,
    pub sizing: Sizing,
    pub entry: EntryRules,
    pub stops: Stops,
    pub candle2: Candle2,
    pub filters: Filters,
    pub target: TargetRules,
    pub ranking: Ranking,
    pub zones: ZoneParams,
    pub fvg: FvgRules,
    pub trade_management: TradeManagement,
    pub sessions: SessionRules,
    pub drawdown: Drawdown,
    pub order_rate: OrderRate,
    pub data: DataRules,
    pub sources: BTreeMap<String, String>,
}

impl Rulebook {
    /// The built-in Derneff v1.0 rulebook.
    pub fn builtin() -> Self {
        Self::from_json(BUILTIN).expect("the built-in rulebook parses")
    }

    pub fn from_json(raw: &str) -> Result<Self, serde_json::Error> {
        serde_json::from_str(raw)
    }

    /// `id-version#hash8`, written into every candidate, verdict and journal row.
    pub fn stamp(&self) -> String {
        let canon = serde_json::to_vec(self).unwrap_or_default();
        let digest = Sha256::digest(&canon);
        let hex = digest.iter().take(4).fold(String::new(), |mut acc, b| {
            let _ = write!(acc, "{b:02x}");
            acc
        });
        format!("{}-v{}#{hex}", self.id, self.version)
    }

    /// The values still waiting for the strategist.
    pub fn proposed(&self) -> Vec<&str> {
        self.sources.iter().filter(|(_, v)| v.starts_with("proposed")).map(|(k, _)| k.as_str()).collect()
    }

    /// Lots from the lot table for a tick range (0 = no trade).
    pub fn lots_for(&self, ticks: i64) -> u32 {
        if ticks < 0 {
            return 0;
        }
        self.lot_table
            .iter()
            .find(|s| if s.inclusive { ticks <= s.max_ticks } else { ticks < s.max_ticks })
            .map_or(0, |s| s.lots)
    }

    pub fn stop_buffer(&self, root: &str) -> i64 {
        self.stops.buffer_ticks.get(root).copied().unwrap_or(2)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builtin_matches_the_strategy_table() {
        let rb = Rulebook::builtin();
        // Strategy §8: under 125 → 4 (75 included), 125 to under 165 → 2, 165 to 215 inclusive → 1, above → 0.
        for (ticks, lots) in [(0, 4), (75, 4), (124, 4), (125, 2), (164, 2), (165, 1), (215, 1), (216, 0), (-1, 0)] {
            assert_eq!(rb.lots_for(ticks), lots, "{ticks}");
        }
        assert_eq!(rb.limits.trades_per_day, 1);
        assert_eq!(rb.sessions, SessionRules::default(), "same windows as the phase 1 calendar");
        assert_eq!(rb.fvg.timeframes, [Timeframe::M5, Timeframe::M15, Timeframe::H1]);
        assert!(rb.proposed().contains(&"sizing.tick_range"));
        assert!(!rb.proposed().contains(&"lot_table"));
        let stamp = rb.stamp();
        assert!(stamp.starts_with("derneff-v1.0#") && stamp.len() == "derneff-v1.0#".len() + 8, "{stamp}");
        assert_eq!(stamp, Rulebook::builtin().stamp());
    }
}
