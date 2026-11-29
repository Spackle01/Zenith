//! Daily volume profiles at 1-tick bins, one per CME trade date.
//!
//! These are the raw material for the zone detector (phase 2). POC and value area are included because
//! the Chart Brief and the snapshot show them.

use std::collections::BTreeMap;

use chrono::NaiveDate;
use serde::{Deserialize, Serialize};

use crate::calendar::cme_trade_date;
use crate::types::{Aggressor, Ticks, Trade};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProfileBin {
    pub volume: u64,
    pub buy: u64,
    pub sell: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VolumeProfile {
    pub trade_date: NaiveDate,
    pub bins: BTreeMap<Ticks, ProfileBin>,
    pub total: u64,
}

impl VolumeProfile {
    pub fn new(trade_date: NaiveDate) -> Self {
        Self { trade_date, bins: BTreeMap::new(), total: 0 }
    }

    pub fn add(&mut self, t: &Trade) {
        let size = u64::from(t.size);
        let bin = self.bins.entry(t.price).or_default();
        bin.volume += size;
        match t.aggressor {
            Aggressor::Buy => bin.buy += size,
            Aggressor::Sell => bin.sell += size,
            Aggressor::None => {}
        }
        self.total += size;
    }

    pub fn low(&self) -> Option<Ticks> {
        self.bins.keys().next().copied()
    }

    pub fn high(&self) -> Option<Ticks> {
        self.bins.keys().next_back().copied()
    }

    /// Point of control: the price with the most volume. Ties go to the price nearest the middle of the
    /// day's range, then to the lower price, so the result never depends on iteration order.
    pub fn poc(&self) -> Option<Ticks> {
        let (lo, hi) = (self.low()?, self.high()?);
        let mid2 = lo + hi; // twice the midpoint, to stay in integers
        self.bins
            .iter()
            .max_by(|(pa, a), (pb, b)| {
                a.volume
                    .cmp(&b.volume)
                    .then_with(|| (2 * *pb - mid2).abs().cmp(&(2 * *pa - mid2).abs()))
                    .then_with(|| pb.cmp(pa))
            })
            .map(|(&p, _)| p)
    }

    /// Value area holding at least `percent` of the volume, grown from the POC by comparing the next two
    /// prices above against the next two below (the classic CBOT method). Returns `(low, high)`.
    pub fn value_area(&self, percent: u64) -> Option<(Ticks, Ticks)> {
        let poc = self.poc()?;
        let target = (self.total * percent.min(100)).div_ceil(100);
        let vol = |p: Ticks| self.bins.get(&p).map_or(0, |b| b.volume);
        let (lo_bound, hi_bound) = (self.low()?, self.high()?);
        let (mut lo, mut hi) = (poc, poc);
        let mut acc = vol(poc);
        while acc < target && (lo > lo_bound || hi < hi_bound) {
            let up: u64 = (1..=2).map(|i| if hi + i <= hi_bound { vol(hi + i) } else { 0 }).sum();
            let down: u64 = (1..=2).map(|i| if lo - i >= lo_bound { vol(lo - i) } else { 0 }).sum();
            let can_up = hi < hi_bound;
            let can_down = lo > lo_bound;
            if can_up && (!can_down || up >= down) {
                let step = if hi + 2 <= hi_bound { 2 } else { 1 };
                hi += step;
                acc += up;
            } else {
                let step = if lo - 2 >= lo_bound { 2 } else { 1 };
                lo -= step;
                acc += down;
            }
        }
        Some((lo, hi))
    }
}

/// Profiles keyed by CME trade date.
#[derive(Debug, Clone, Default)]
pub struct DailyProfiles {
    days: BTreeMap<NaiveDate, VolumeProfile>,
}

impl DailyProfiles {
    pub fn add(&mut self, t: &Trade) {
        let date = cme_trade_date(t.ts);
        self.days.entry(date).or_insert_with(|| VolumeProfile::new(date)).add(t);
    }

    pub fn get(&self, date: NaiveDate) -> Option<&VolumeProfile> {
        self.days.get(&date)
    }

    pub fn days(&self) -> impl Iterator<Item = &VolumeProfile> {
        self.days.values()
    }

    pub fn len(&self) -> usize {
        self.days.len()
    }

    pub fn is_empty(&self) -> bool {
        self.days.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn profile(vols: &[(Ticks, u32)]) -> VolumeProfile {
        let mut p = VolumeProfile::new(NaiveDate::from_ymd_opt(2026, 12, 1).unwrap());
        for &(px, size) in vols {
            p.add(&Trade { ts: 0, price: px, size, aggressor: Aggressor::Buy });
        }
        p
    }

    #[test]
    fn poc_and_value_area() {
        let p = profile(&[(10, 5), (11, 10), (12, 40), (13, 20), (14, 15), (15, 5), (16, 5)]);
        assert_eq!(p.total, 100);
        assert_eq!(p.poc(), Some(12));
        // From 12 (40): up 13+14 = 35 vs down 11+10 = 15 → take up (75); then up 15+16 = 10 vs down 15 → down (90).
        assert_eq!(p.value_area(70), Some((12, 14)));
        assert_eq!(p.value_area(80), Some((10, 14)));
        assert_eq!(p.value_area(100), Some((10, 16)));
    }

    #[test]
    fn poc_ties_go_to_the_middle() {
        let p = profile(&[(10, 5), (12, 5), (20, 5)]);
        // Mid = 15; 12 is nearer than 10 or 20.
        assert_eq!(p.poc(), Some(12));
    }
}
