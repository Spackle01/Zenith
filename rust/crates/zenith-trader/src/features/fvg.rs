//! Fair value gaps (strategy §5): a three-candle formation where the wicks of candles 1 and 3 don't
//! overlap. Tracked on 5m, 15m and 1h from closed bars only.
//!
//! - Bullish: candle 3's low is above candle 1's high → gap `[c1.high, c3.low]`.
//! - Bearish: candle 3's high is below candle 1's low → gap `[c3.high, c1.low]`.
//! - "Very small" gaps (less than 0.15× ATR(14) of their timeframe) are ignored (plan file 03 §7).
//! - Mitigation: `filled_pct` grows as price trades into the gap from its open side; once price trades
//!   through the far edge the gap is `filled` and no longer counts.

use std::collections::VecDeque;

use serde::{Deserialize, Serialize};

use crate::bars::{Bar, Timeframe};
use crate::features::indicators::AtrStream;
use crate::types::{Ns, Ticks};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FvgDir {
    Bull,
    Bear,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FvgStatus {
    Open,
    Filled,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Fvg {
    pub id: String,
    pub tf: Timeframe,
    pub dir: FvgDir,
    pub low: Ticks,
    pub high: Ticks,
    /// Start of candle 1.
    pub start: Ns,
    /// Close of candle 3 (when the gap became known).
    pub created: Ns,
    pub size_ticks: i64,
    pub filled_pct: u8,
    pub status: FvgStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub filled_at: Option<Ns>,
}

impl Fvg {
    pub fn mid(&self) -> Ticks {
        (self.low + self.high).div_euclid(2)
    }

    pub fn is_open(&self) -> bool {
        self.status == FvgStatus::Open
    }

    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    fn mitigate(&mut self, bar: &Bar) -> bool {
        if !self.is_open() || bar.start < self.created {
            return false;
        }
        let size = (self.high - self.low).max(1);
        let depth = match self.dir {
            FvgDir::Bull => self.high - bar.low,
            FvgDir::Bear => bar.high - self.low,
        };
        let pct = (depth.clamp(0, size) * 100 / size) as u8;
        self.filled_pct = self.filled_pct.max(pct);
        let through = match self.dir {
            FvgDir::Bull => bar.low < self.low,
            FvgDir::Bear => bar.high > self.high,
        };
        if through {
            self.status = FvgStatus::Filled;
            self.filled_pct = 100;
            self.filled_at = Some(bar.end);
        }
        through
    }
}

#[derive(Debug, Clone)]
struct Tracker {
    tf: Timeframe,
    atr: AtrStream,
    window: VecDeque<Bar>,
}

/// FVGs on several timeframes with one id sequence (`F1`, `F2`, …).
#[derive(Debug, Clone)]
pub struct FvgSet {
    trackers: Vec<Tracker>,
    min_atr_frac: f64,
    next: u32,
    pub gaps: Vec<Fvg>,
}

/// What one closed bar changed.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct FvgChanges {
    pub created: Vec<String>,
    pub filled: Vec<String>,
}

impl FvgSet {
    pub fn new(tfs: &[Timeframe], min_atr_frac: f64) -> Self {
        Self { trackers: tfs.iter().map(|&tf| Tracker { tf, atr: AtrStream::new(14), window: VecDeque::new() }).collect(), min_atr_frac, next: 0, gaps: Vec::new() }
    }

    /// Feeds one closed bar (bars of other timeframes are ignored).
    #[allow(clippy::cast_precision_loss)]
    pub fn on_bar(&mut self, bar: &Bar) -> FvgChanges {
        let mut ch = FvgChanges::default();
        let Some(t) = self.trackers.iter_mut().find(|t| t.tf == bar.tf) else { return ch };
        for g in self.gaps.iter_mut().filter(|g| g.tf == bar.tf) {
            if g.mitigate(bar) {
                ch.filled.push(g.id.clone());
            }
        }
        let atr = t.atr.push(bar);
        t.window.push_back(bar.clone());
        if t.window.len() > 3 {
            t.window.pop_front();
        }
        if t.window.len() == 3 {
            let (c1, c3) = (&t.window[0], &t.window[2]);
            let gap = if c3.low > c1.high {
                Some((FvgDir::Bull, c1.high, c3.low))
            } else if c3.high < c1.low {
                Some((FvgDir::Bear, c3.high, c1.low))
            } else {
                None
            };
            if let Some((dir, low, high)) = gap {
                let size = high - low;
                let big_enough = atr.is_none_or(|a| size as f64 >= self.min_atr_frac * a);
                if big_enough {
                    self.next += 1;
                    let id = format!("F{}", self.next);
                    ch.created.push(id.clone());
                    self.gaps.push(Fvg { id, tf: bar.tf, dir, low, high, start: c1.start, created: c3.end, size_ticks: size, filled_pct: 0, status: FvgStatus::Open, filled_at: None });
                }
            }
        }
        ch
    }

    pub fn open(&self) -> impl Iterator<Item = &Fvg> {
        self.gaps.iter().filter(|g| g.is_open())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bar(i: u64, o: i64, h: i64, l: i64, c: i64) -> Bar {
        let n = Timeframe::M5.nanos();
        Bar { tf: Timeframe::M5, start: i * n, end: (i + 1) * n, open: o, high: h, low: l, close: c, volume: 1, buy_volume: 0, sell_volume: 0, trades: 1 }
    }

    #[test]
    fn bull_gap_is_found_mitigated_and_filled() {
        let mut s = FvgSet::new(&[Timeframe::M5], 0.15);
        s.on_bar(&bar(0, 100, 104, 99, 103));
        s.on_bar(&bar(1, 103, 115, 103, 114));
        let ch = s.on_bar(&bar(2, 114, 120, 110, 118));
        assert_eq!(ch.created, ["F1"]);
        let g = &s.gaps[0];
        assert_eq!((g.dir, g.low, g.high, g.size_ticks, g.mid()), (FvgDir::Bull, 104, 110, 6, 107));
        // Price dips to 107: half filled, still open.
        s.on_bar(&bar(3, 118, 119, 107, 112));
        assert_eq!((s.gaps[0].filled_pct, s.gaps[0].status), (50, FvgStatus::Open));
        // Through the far edge: filled and gone from the open list.
        let ch = s.on_bar(&bar(4, 112, 113, 103, 104));
        assert_eq!(ch.filled, ["F1"]);
        assert_eq!(s.open().count(), 0);
    }

    #[test]
    fn bear_gap_and_other_timeframes() {
        let mut s = FvgSet::new(&[Timeframe::M5, Timeframe::M15], 0.15);
        s.on_bar(&bar(0, 120, 121, 115, 116));
        s.on_bar(&bar(1, 116, 116, 100, 101));
        s.on_bar(&bar(2, 101, 108, 98, 99));
        assert_eq!((s.gaps[0].dir, s.gaps[0].low, s.gaps[0].high), (FvgDir::Bear, 108, 115));
        let mut b = bar(3, 99, 200, 1, 100);
        b.tf = Timeframe::H1;
        assert_eq!(s.on_bar(&b), FvgChanges::default(), "untracked timeframe");
        assert!(s.gaps[0].is_open());
    }

    #[test]
    fn very_small_gaps_are_ignored_once_atr_is_known() {
        let mut s = FvgSet::new(&[Timeframe::M5], 0.15);
        // 15 bars of range 40 → ATR ≈ 40; then a 2-tick gap (< 6).
        let mut px = 1000;
        for i in 0..15 {
            s.on_bar(&bar(i, px, px + 40, px, px + 20));
            px += 1;
        }
        s.on_bar(&bar(15, 1100, 1110, 1090, 1105));
        s.on_bar(&bar(16, 1105, 1130, 1105, 1125));
        s.on_bar(&bar(17, 1125, 1140, 1112, 1135));
        assert!(s.gaps.iter().all(|g| g.created <= bar(14, 0, 0, 0, 0).end || g.size_ticks >= 6), "{:?}", s.gaps);
    }
}
