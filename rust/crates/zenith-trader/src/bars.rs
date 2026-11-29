//! Trades → time bars with "bar closed" events, plus footprint cells.
//!
//! Bars are aligned to UTC multiples of their length (Berlin and Chicago offsets are whole hours, so
//! 15m and 1h bars line up with local clocks too). Like Databento's `ohlcv-*` schemas, a bar only exists
//! when it has at least one trade. A bar `[start, end)` closes when the clock reaches `end` (plus an
//! optional grace for late prints in live data) or when a trade of a later bar arrives. Rules only ever
//! read closed bars (strategy §7: no entry during a running candle).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::types::{Aggressor, NS_PER_SEC, Ns, Ticks, Trade};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub enum Timeframe {
    #[serde(rename = "1m")]
    M1,
    #[serde(rename = "5m")]
    M5,
    #[serde(rename = "15m")]
    M15,
    #[serde(rename = "1h")]
    H1,
}

impl Timeframe {
    pub const ALL: [Self; 4] = [Self::M1, Self::M5, Self::M15, Self::H1];

    pub fn nanos(self) -> u64 {
        let secs = match self {
            Self::M1 => 60,
            Self::M5 => 300,
            Self::M15 => 900,
            Self::H1 => 3600,
        };
        secs * NS_PER_SEC
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::M1 => "1m",
            Self::M5 => "5m",
            Self::M15 => "15m",
            Self::H1 => "1h",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|t| t.label() == raw.trim())
    }

    pub fn bar_start(self, ts: Ns) -> Ns {
        ts - ts % self.nanos()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Bar {
    pub tf: Timeframe,
    pub start: Ns,
    pub end: Ns,
    pub open: Ticks,
    pub high: Ticks,
    pub low: Ticks,
    pub close: Ticks,
    pub volume: u64,
    /// Volume from buy aggressors (lifted the ask).
    pub buy_volume: u64,
    /// Volume from sell aggressors (hit the bid).
    pub sell_volume: u64,
    pub trades: u32,
}

impl Bar {
    fn new(tf: Timeframe, t: &Trade) -> Self {
        let start = tf.bar_start(t.ts);
        let mut bar = Self {
            tf,
            start,
            end: start + tf.nanos(),
            open: t.price,
            high: t.price,
            low: t.price,
            close: t.price,
            volume: 0,
            buy_volume: 0,
            sell_volume: 0,
            trades: 0,
        };
        bar.add(t);
        bar
    }

    fn add(&mut self, t: &Trade) {
        self.high = self.high.max(t.price);
        self.low = self.low.min(t.price);
        self.close = t.price;
        self.volume += u64::from(t.size);
        match t.aggressor {
            Aggressor::Buy => self.buy_volume += u64::from(t.size),
            Aggressor::Sell => self.sell_volume += u64::from(t.size),
            Aggressor::None => {}
        }
        self.trades += 1;
    }

    /// Buy minus sell aggressor volume.
    pub fn delta(&self) -> i64 {
        i64::try_from(self.buy_volume).unwrap_or(i64::MAX) - i64::try_from(self.sell_volume).unwrap_or(i64::MAX)
    }

    pub fn range(&self) -> Ticks {
        self.high - self.low
    }
}

/// Volume at one price inside one bar, split by aggressor.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct FootprintCell {
    /// Sell-aggressor volume (traded on the bid).
    pub bid: u64,
    /// Buy-aggressor volume (traded on the ask).
    pub ask: u64,
    /// Trades without an aggressor side (Databento `N`).
    pub unknown: u64,
}

impl FootprintCell {
    pub fn total(&self) -> u64 {
        self.bid + self.ask + self.unknown
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Footprint {
    pub tf: Timeframe,
    pub start: Ns,
    pub cells: BTreeMap<Ticks, FootprintCell>,
}

impl Footprint {
    fn add(&mut self, t: &Trade) {
        let cell = self.cells.entry(t.price).or_default();
        let size = u64::from(t.size);
        match t.aggressor {
            Aggressor::Buy => cell.ask += size,
            Aggressor::Sell => cell.bid += size,
            Aggressor::None => cell.unknown += size,
        }
    }

    /// Price with the most volume inside the bar (ties → lower price).
    pub fn poc(&self) -> Option<Ticks> {
        let mut best: Option<(Ticks, u64)> = None;
        for (&px, cell) in &self.cells {
            if best.is_none_or(|(_, v)| cell.total() > v) {
                best = Some((px, cell.total()));
            }
        }
        best.map(|(px, _)| px)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ClosedBar {
    pub bar: Bar,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub footprint: Option<Footprint>,
}

/// Builds bars of one timeframe.
#[derive(Debug, Clone)]
pub struct BarBuilder {
    tf: Timeframe,
    footprint: bool,
    grace_ns: u64,
    current: Option<(Bar, Option<Footprint>)>,
    last_closed_end: Ns,
    late_trades: u64,
}

impl BarBuilder {
    pub fn new(tf: Timeframe, footprint: bool) -> Self {
        Self { tf, footprint, grace_ns: 0, current: None, last_closed_end: 0, late_trades: 0 }
    }

    /// Keeps a bar open this long after its end for late prints (live feeds; replay uses 0).
    #[must_use]
    pub fn with_grace(mut self, grace_ns: u64) -> Self {
        self.grace_ns = grace_ns;
        self
    }

    pub fn timeframe(&self) -> Timeframe {
        self.tf
    }

    /// Trades that arrived for a bar that had already closed (counted, not applied).
    pub fn late_trades(&self) -> u64 {
        self.late_trades
    }

    pub fn current(&self) -> Option<&Bar> {
        self.current.as_ref().map(|(b, _)| b)
    }

    /// When the running bar closes by the clock, if one is running.
    pub fn next_close(&self) -> Option<Ns> {
        self.current.as_ref().map(|(b, _)| b.end + self.grace_ns)
    }

    fn take_closed(&mut self) -> Option<ClosedBar> {
        let (bar, footprint) = self.current.take()?;
        self.last_closed_end = bar.end;
        Some(ClosedBar { bar, footprint })
    }

    /// Adds a trade. Returns the previous bar if this trade starts a new one.
    pub fn on_trade(&mut self, t: &Trade) -> Option<ClosedBar> {
        let start = self.tf.bar_start(t.ts);
        if start < self.last_closed_end {
            self.late_trades += 1;
            return None;
        }
        let mut closed = None;
        if let Some((bar, fp)) = self.current.as_mut() {
            if start == bar.start {
                bar.add(t);
                if let Some(fp) = fp.as_mut() {
                    fp.add(t);
                }
                return None;
            }
            if start < bar.start {
                self.late_trades += 1;
                return None;
            }
            closed = self.take_closed();
        }
        let bar = Bar::new(self.tf, t);
        let fp = self.footprint.then(|| {
            let mut fp = Footprint { tf: self.tf, start: bar.start, cells: BTreeMap::new() };
            fp.add(t);
            fp
        });
        self.current = Some((bar, fp));
        closed
    }

    /// Closes the running bar if the clock has passed its end (plus grace).
    pub fn on_time(&mut self, now: Ns) -> Option<ClosedBar> {
        match self.next_close() {
            Some(close_at) if now >= close_at => self.take_closed(),
            _ => None,
        }
    }

    /// Closes whatever is running (end of data).
    pub fn flush(&mut self) -> Option<ClosedBar> {
        self.take_closed()
    }
}

/// Bars for several timeframes at once.
#[derive(Debug, Clone)]
pub struct BarSet {
    builders: Vec<BarBuilder>,
}

impl BarSet {
    /// `footprint_tfs` get footprint cells; the others only OHLCV and aggressor volume.
    pub fn new(tfs: &[Timeframe], footprint_tfs: &[Timeframe]) -> Self {
        let mut tfs = tfs.to_vec();
        tfs.sort();
        tfs.dedup();
        Self {
            builders: tfs
                .into_iter()
                .map(|tf| BarBuilder::new(tf, footprint_tfs.contains(&tf)))
                .collect(),
        }
    }

    #[must_use]
    pub fn with_grace(mut self, grace_ns: u64) -> Self {
        self.builders = self.builders.into_iter().map(|b| b.with_grace(grace_ns)).collect();
        self
    }

    pub fn on_trade(&mut self, t: &Trade) -> Vec<ClosedBar> {
        self.builders.iter_mut().filter_map(|b| b.on_trade(t)).collect()
    }

    pub fn on_time(&mut self, now: Ns) -> Vec<ClosedBar> {
        self.builders.iter_mut().filter_map(|b| b.on_time(now)).collect()
    }

    pub fn flush(&mut self) -> Vec<ClosedBar> {
        self.builders.iter_mut().filter_map(BarBuilder::flush).collect()
    }

    pub fn next_close(&self) -> Option<Ns> {
        self.builders.iter().filter_map(BarBuilder::next_close).min()
    }

    pub fn current(&self, tf: Timeframe) -> Option<&Bar> {
        self.builders.iter().find(|b| b.timeframe() == tf).and_then(BarBuilder::current)
    }

    pub fn late_trades(&self) -> u64 {
        self.builders.iter().map(BarBuilder::late_trades).max().unwrap_or(0)
    }
}

/// Builds all bars of one timeframe from a trade list (sorted by time), for checks and tools.
pub fn build_bars(trades: &[Trade], tf: Timeframe) -> Vec<Bar> {
    let mut b = BarBuilder::new(tf, false);
    let mut out: Vec<Bar> = trades.iter().filter_map(|t| b.on_trade(t)).map(|c| c.bar).collect();
    out.extend(b.flush().map(|c| c.bar));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const MIN: u64 = 60 * NS_PER_SEC;

    fn tr(ts: Ns, price: Ticks, size: u32, aggressor: Aggressor) -> Trade {
        Trade { ts, price, size, aggressor }
    }

    #[test]
    fn one_minute_bars_and_close_events() {
        let base = 1_764_600_000 * NS_PER_SEC; // aligned to the minute
        assert_eq!(base % MIN, 0);
        let mut b = BarBuilder::new(Timeframe::M1, true);
        assert!(b.on_trade(&tr(base + 1, 100, 2, Aggressor::Buy)).is_none());
        assert!(b.on_trade(&tr(base + 30 * NS_PER_SEC, 103, 1, Aggressor::Sell)).is_none());
        assert!(b.on_trade(&tr(base + 59 * NS_PER_SEC, 99, 4, Aggressor::Buy)).is_none());
        // The clock reaching the end closes the bar even without a new trade.
        assert!(b.on_time(base + MIN - 1).is_none());
        let closed = b.on_time(base + MIN).unwrap();
        let bar = closed.bar;
        assert_eq!((bar.open, bar.high, bar.low, bar.close), (100, 103, 99, 99));
        assert_eq!((bar.volume, bar.buy_volume, bar.sell_volume, bar.trades), (7, 6, 1, 3));
        assert_eq!(bar.delta(), 5);
        let fp = closed.footprint.unwrap();
        assert_eq!(fp.cells[&100], FootprintCell { bid: 0, ask: 2, unknown: 0 });
        assert_eq!(fp.cells[&103].bid, 1);
        assert_eq!(fp.poc(), Some(99));
        // A trade for the closed minute is late and ignored.
        assert!(b.on_trade(&tr(base + 10, 120, 1, Aggressor::Buy)).is_none());
        assert_eq!(b.late_trades(), 1);
    }

    #[test]
    fn empty_intervals_make_no_bar() {
        let base = 1_764_600_000 * NS_PER_SEC;
        let trades = vec![
            tr(base, 10, 1, Aggressor::Buy),
            tr(base + 3 * MIN + 5, 12, 1, Aggressor::Sell),
        ];
        let bars = build_bars(&trades, Timeframe::M1);
        assert_eq!(bars.len(), 2);
        assert_eq!(bars[1].start, base + 3 * MIN);
    }

    #[test]
    fn bar_set_closes_smaller_frames_first() {
        let base = 1_764_600_000 * NS_PER_SEC - (1_764_600_000 * NS_PER_SEC) % Timeframe::H1.nanos();
        let mut set = BarSet::new(&[Timeframe::M15, Timeframe::M1, Timeframe::M5], &[Timeframe::M5]);
        set.on_trade(&tr(base, 1, 1, Aggressor::Buy));
        let closed = set.on_time(base + 15 * MIN);
        let tfs: Vec<_> = closed.iter().map(|c| c.bar.tf).collect();
        assert_eq!(tfs, vec![Timeframe::M1, Timeframe::M5, Timeframe::M15]);
        assert!(closed[1].footprint.is_some());
        assert!(closed[0].footprint.is_none());
    }

    #[test]
    fn grace_keeps_the_bar_open_for_late_prints() {
        let base = 1_764_600_000 * NS_PER_SEC;
        let mut b = BarBuilder::new(Timeframe::M1, false).with_grace(250 * crate::types::NS_PER_MS);
        b.on_trade(&tr(base, 10, 1, Aggressor::Buy));
        assert!(b.on_time(base + MIN + 100 * crate::types::NS_PER_MS).is_none());
        assert!(b.on_trade(&tr(base + MIN - 1, 11, 1, Aggressor::Buy)).is_none());
        assert_eq!(b.on_time(base + MIN + 250 * crate::types::NS_PER_MS).unwrap().bar.close, 11);
    }
}
