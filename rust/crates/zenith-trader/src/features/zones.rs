//! The zone detector: "compact volume zones" from daily profiles (strategy §5, plan file 03 §7).
//!
//! Per CME day: the 1-tick profile is smoothed with a Gaussian (σ = 2 ticks). A candidate is a local
//! peak whose prominence is at least 30 % of its height; its bounds are where the smoothed volume falls
//! below 50 % of the peak. Over the lookback (120 days) a candidate is kept when it is **narrow**
//! (height ≤ the 40th percentile of all candidate heights), **thick** (mean density ≥ 1.5× the day's
//! median) and **small to medium** (volume between the 20th and 85th percentile). Zones whose ranges
//! overlap by more than half merge into the older one. Zones are permanent and can be used many times
//! (strategy §5); [`MarketMemory`] counts the touches.
//!
//! Every threshold is a `proposed` value waiting for the strategist (rulebook `source` tags).

use chrono::NaiveDate;
use serde::{Deserialize, Serialize};

use crate::bars::Bar;
use crate::profile::VolumeProfile;
use crate::types::Ticks;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ZoneParams {
    pub sigma_ticks: f64,
    /// Minimum prominence as a fraction of the peak's smoothed height.
    pub min_prominence: f64,
    /// Zone bounds: where the smoothed volume falls below this fraction of the peak.
    pub edge_fraction: f64,
    /// A zone's height (in ticks) must be at or below this percentile of all candidate heights.
    pub max_height_pct: f64,
    /// Mean smoothed volume inside the zone ≥ this many times the day's median.
    pub min_density_x_median: f64,
    /// Zone volume between these percentiles of all candidates.
    pub volume_pct: (f64, f64),
    /// Merge when the overlap exceeds this fraction of the smaller zone.
    pub merge_overlap: f64,
    pub lookback_days: usize,
}

impl Default for ZoneParams {
    fn default() -> Self {
        Self {
            sigma_ticks: 2.0,
            min_prominence: 0.30,
            edge_fraction: 0.50,
            max_height_pct: 40.0,
            min_density_x_median: 1.5,
            volume_pct: (20.0, 85.0),
            merge_overlap: 0.5,
            lookback_days: 120,
        }
    }
}

/// A peak in one day's smoothed profile, before the cross-day filters.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PeakCandidate {
    pub trade_date: NaiveDate,
    pub peak: Ticks,
    pub low: Ticks,
    pub high: Ticks,
    pub height_ticks: i64,
    pub volume: u64,
    pub density_x_median: f64,
    pub contrast: f64,
}

/// A detected zone. Prices are in ticks; the id is stable for one detection run (`Z1` = lowest).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Zone {
    pub id: String,
    pub low: Ticks,
    pub high: Ticks,
    pub origin: NaiveDate,
    pub peak: Ticks,
    pub height_ticks: i64,
    pub volume: u64,
    pub density_x_median: f64,
    pub contrast: f64,
    /// 1 = best (density × contrast).
    pub quality_rank: u32,
    /// How many later candidates merged into this zone.
    pub merged: u32,
    /// Bars that entered the zone after not touching it (counted by [`MarketMemory`]).
    pub touches: u32,
}

impl Zone {
    pub fn contains(&self, px: Ticks) -> bool {
        px >= self.low && px <= self.high
    }

    /// Overlap in ticks with `[low, high]` (0 when apart).
    pub fn overlap(&self, low: Ticks, high: Ticks) -> i64 {
        (self.high.min(high) - self.low.max(low) + 1).max(0)
    }

    pub fn height(&self) -> i64 {
        self.high - self.low + 1
    }
}

/// Gaussian smoothing over the dense tick range `[low, high]` of a profile. Returns `(low, values)`.
#[allow(clippy::cast_possible_truncation, clippy::cast_precision_loss, clippy::cast_possible_wrap, clippy::cast_sign_loss)]
pub fn smooth(p: &VolumeProfile, sigma: f64) -> (Ticks, Vec<f64>) {
    let (Some(lo), Some(hi)) = (p.low(), p.high()) else { return (0, Vec::new()) };
    let n = usize::try_from(hi - lo + 1).unwrap_or(0);
    let mut raw = vec![0.0; n];
    for (&px, b) in &p.bins {
        raw[usize::try_from(px - lo).unwrap_or(0)] = b.volume as f64;
    }
    if sigma <= 0.0 {
        return (lo, raw);
    }
    let r = (3.0 * sigma).ceil().max(1.0) as i64;
    let weights: Vec<f64> = (-r..=r).map(|k| (-((k * k) as f64) / (2.0 * sigma * sigma)).exp()).collect();
    let norm: f64 = weights.iter().sum();
    let out = (0..n)
        .map(|i| {
            let mut acc = 0.0;
            for (j, w) in weights.iter().enumerate() {
                let idx = i as i64 + j as i64 - r;
                if idx >= 0 && (idx as usize) < n {
                    acc += raw[idx as usize] * w;
                }
            }
            acc / norm
        })
        .collect();
    (lo, out)
}

fn median(values: &[f64]) -> f64 {
    let mut v: Vec<f64> = values.iter().copied().filter(|x| *x > 0.0).collect();
    if v.is_empty() {
        return 0.0;
    }
    v.sort_by(f64::total_cmp);
    let m = v.len() / 2;
    if v.len() % 2 == 1 { v[m] } else { f64::midpoint(v[m - 1], v[m]) }
}

/// Linear-interpolated percentile of sorted values (`pct` in 0..=100), like numpy's default.
#[allow(clippy::cast_precision_loss, clippy::cast_possible_truncation, clippy::cast_sign_loss)]
pub fn percentile(sorted: &[f64], pct: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    let rank = pct.clamp(0.0, 100.0) / 100.0 * (sorted.len() - 1) as f64;
    let (i, frac) = (rank.floor() as usize, rank - rank.floor());
    if i + 1 >= sorted.len() { sorted[sorted.len() - 1] } else { sorted[i] + frac * (sorted[i + 1] - sorted[i]) }
}

/// The peaks of one day's profile.
#[allow(clippy::cast_precision_loss, clippy::cast_possible_wrap, clippy::many_single_char_names)]
pub fn peaks(p: &VolumeProfile, params: &ZoneParams) -> Vec<PeakCandidate> {
    let (lo, s) = smooth(p, params.sigma_ticks);
    let n = s.len();
    if n < 3 {
        return Vec::new();
    }
    let med = median(&s);
    if med <= 0.0 {
        return Vec::new();
    }
    let mut out = Vec::new();
    for i in 0..n {
        let left_up = i == 0 || s[i] > s[i - 1];
        let right_ok = i + 1 == n || s[i] >= s[i + 1];
        if !(left_up && right_ok) || s[i] <= 0.0 {
            continue;
        }
        // Prominence: the lowest point on each side before a higher peak (or the edge).
        let mut left_min = s[i];
        for j in (0..i).rev() {
            if s[j] > s[i] {
                break;
            }
            left_min = left_min.min(s[j]);
        }
        let mut right_min = s[i];
        for &v in &s[i + 1..] {
            if v > s[i] {
                break;
            }
            right_min = right_min.min(v);
        }
        let base = if i == 0 { right_min } else if i + 1 == n { left_min } else { left_min.max(right_min) };
        if s[i] - base < params.min_prominence * s[i] {
            continue;
        }
        let edge = params.edge_fraction * s[i];
        let mut a = i;
        while a > 0 && s[a - 1] >= edge {
            a -= 1;
        }
        let mut b = i;
        while b + 1 < n && s[b + 1] >= edge {
            b += 1;
        }
        let (low, high) = (lo + a as i64, lo + b as i64);
        let volume: u64 = p.bins.range(low..=high).map(|(_, bin)| bin.volume).sum();
        let density = s[a..=b].iter().sum::<f64>() / (b - a + 1) as f64 / med;
        let outside: Vec<f64> = (a.saturating_sub(3)..a).chain(b + 1..(b + 4).min(n)).map(|k| s[k]).collect();
        let out_mean = if outside.is_empty() { 0.0 } else { outside.iter().sum::<f64>() / outside.len() as f64 };
        out.push(PeakCandidate {
            trade_date: p.trade_date,
            peak: lo + i as i64,
            low,
            high,
            height_ticks: high - low + 1,
            volume,
            density_x_median: density,
            contrast: ((s[i] - out_mean) / s[i]).clamp(0.0, 1.0),
        });
    }
    out
}

/// Runs the detector over the last `lookback_days` profiles (older days are ignored).
#[allow(clippy::cast_precision_loss)]
pub fn detect<'a>(profiles: impl IntoIterator<Item = &'a VolumeProfile>, params: &ZoneParams) -> Vec<Zone> {
    let mut days: Vec<&VolumeProfile> = profiles.into_iter().collect();
    days.sort_by_key(|p| p.trade_date);
    let skip = days.len().saturating_sub(params.lookback_days.max(1));
    let candidates: Vec<PeakCandidate> = days[skip..].iter().flat_map(|p| peaks(p, params)).collect();
    if candidates.is_empty() {
        return Vec::new();
    }
    let mut heights: Vec<f64> = candidates.iter().map(|c| c.height_ticks as f64).collect();
    let mut volumes: Vec<f64> = candidates.iter().map(|c| c.volume as f64).collect();
    heights.sort_by(f64::total_cmp);
    volumes.sort_by(f64::total_cmp);
    let h_max = percentile(&heights, params.max_height_pct);
    let (v_lo, v_hi) = (percentile(&volumes, params.volume_pct.0), percentile(&volumes, params.volume_pct.1));
    let mut kept: Vec<&PeakCandidate> = candidates
        .iter()
        .filter(|c| c.height_ticks as f64 <= h_max && c.density_x_median >= params.min_density_x_median && (v_lo..=v_hi).contains(&(c.volume as f64)))
        .collect();
    kept.sort_by(|a, b| a.trade_date.cmp(&b.trade_date).then(a.low.cmp(&b.low)));
    let mut zones: Vec<Zone> = Vec::new();
    for c in kept {
        let into = zones.iter_mut().find(|z| {
            let smaller = z.height().min(c.height_ticks) as f64;
            z.overlap(c.low, c.high) as f64 > params.merge_overlap * smaller
        });
        match into {
            Some(z) => z.merged += 1,
            None => zones.push(Zone {
                id: String::new(),
                low: c.low,
                high: c.high,
                origin: c.trade_date,
                peak: c.peak,
                height_ticks: c.height_ticks,
                volume: c.volume,
                density_x_median: c.density_x_median,
                contrast: c.contrast,
                quality_rank: 0,
                merged: 0,
                touches: 0,
            }),
        }
    }
    let score = |z: &Zone| z.density_x_median * (0.5 + z.contrast);
    let mut order: Vec<usize> = (0..zones.len()).collect();
    order.sort_by(|&a, &b| score(&zones[b]).total_cmp(&score(&zones[a])).then(zones[a].low.cmp(&zones[b].low)));
    for (rank, &i) in order.iter().enumerate() {
        zones[i].quality_rank = u32::try_from(rank + 1).unwrap_or(u32::MAX);
    }
    zones.sort_by_key(|z| (z.low, z.high));
    for (i, z) in zones.iter_mut().enumerate() {
        z.id = format!("Z{}", i + 1);
    }
    zones
}

/// The zones in use, with their touch counts. Zones never expire (strategy §5).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct MarketMemory {
    pub zones: Vec<Zone>,
    #[serde(skip)]
    touching: Vec<bool>,
}

impl MarketMemory {
    pub fn new(zones: Vec<Zone>) -> Self {
        let touching = vec![false; zones.len()];
        Self { zones, touching }
    }

    /// Counts a touch when a closed bar reaches a zone the previous bar didn't. Returns the touched ids.
    pub fn on_bar(&mut self, bar: &Bar) -> Vec<String> {
        if self.touching.len() != self.zones.len() {
            self.touching = vec![false; self.zones.len()];
        }
        let mut out = Vec::new();
        for (z, was) in self.zones.iter_mut().zip(self.touching.iter_mut()) {
            let now = z.overlap(bar.low, bar.high) > 0;
            if now && !*was {
                z.touches += 1;
                out.push(z.id.clone());
            }
            *was = now;
        }
        out
    }

    pub fn zone(&self, id: &str) -> Option<&Zone> {
        self.zones.iter().find(|z| z.id == id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{Aggressor, Trade};

    fn day(d: u32, vols: &[(Ticks, u32)]) -> VolumeProfile {
        let mut p = VolumeProfile::new(NaiveDate::from_ymd_opt(2026, 11, d).unwrap());
        for &(px, size) in vols {
            p.add(&Trade { ts: 0, price: px, size, aggressor: Aggressor::Buy });
        }
        p
    }

    /// A flat floor of 10 per tick over [0, 199] with Gaussian bumps of `amp` and width `w` at `centres`.
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss, clippy::cast_precision_loss)]
    fn bumpy(d: u32, bumps: &[(Ticks, f64, f64)]) -> VolumeProfile {
        let vols: Vec<(Ticks, u32)> = (0..200)
            .map(|px| {
                let extra: f64 = bumps.iter().map(|&(c, amp, w)| amp * (-((px - c) as f64).powi(2) / (2.0 * w * w)).exp()).sum();
                (px, 10 + extra.round() as u32)
            })
            .collect();
        day(d, &vols)
    }

    #[test]
    fn smoothing_keeps_the_mass_inside() {
        let p = day(2, &[(100, 50), (101, 10), (130, 40)]);
        let (lo, s) = smooth(&p, 2.0);
        assert_eq!(lo, 100);
        assert_eq!(s.len(), 31);
        // The two edge spikes lose part of their mass past the ends; nothing is created.
        let total: f64 = s.iter().sum();
        assert!(total > 40.0 && total <= 100.0, "{total}");
        let peak = s.iter().copied().fold(0.0, f64::max);
        assert!(peak < 50.0, "smoothing spreads the spike");
    }

    #[test]
    fn finds_narrow_thick_peaks_and_their_bounds() {
        let p = bumpy(2, &[(50, 120.0, 3.0), (140, 60.0, 12.0)]);
        let ps = peaks(&p, &ZoneParams::default());
        assert_eq!(ps.len(), 2, "{ps:?}");
        let narrow = &ps[0];
        assert_eq!(narrow.peak, 50);
        assert!(narrow.low < 50 && narrow.high > 50);
        assert!(narrow.height_ticks < ps[1].height_ticks);
        assert!(narrow.density_x_median > ps[1].density_x_median);
        assert!(narrow.contrast > 0.5, "{}", narrow.contrast);
    }

    #[test]
    fn small_ripples_are_not_peaks() {
        // A ripple of 2 on a floor of 10, next to a real hill: its prominence is far below 30 % of its height.
        let p = bumpy(2, &[(80, 2.0, 1.0), (150, 100.0, 3.0)]);
        let found: Vec<Ticks> = peaks(&p, &ZoneParams::default()).iter().map(|c| c.peak).collect();
        assert_eq!(found, [150]);
    }

    #[test]
    fn detect_filters_merges_and_ranks() {
        let params = ZoneParams { max_height_pct: 80.0, volume_pct: (0.0, 100.0), ..ZoneParams::default() };
        let days = [
            bumpy(2, &[(50, 120.0, 3.0), (140, 60.0, 14.0)]),
            // Day 3 repeats the zone at 51 (merges into day 2's) and adds a new one at 100.
            bumpy(3, &[(51, 110.0, 3.0), (100, 90.0, 2.5)]),
        ];
        let zones = detect(days.iter(), &params);
        let ids: Vec<&str> = zones.iter().map(|z| z.id.as_str()).collect();
        assert_eq!(ids, ["Z1", "Z2"], "{zones:?}");
        assert_eq!(zones[0].origin, NaiveDate::from_ymd_opt(2026, 11, 2).unwrap(), "the older origin wins");
        assert_eq!(zones[0].merged, 1);
        assert!(zones[1].low > 90 && zones[1].high < 110);
        assert!(zones.iter().all(|z| z.height_ticks < 30), "the wide hill is filtered out: {zones:?}");
        let mut ranks: Vec<u32> = zones.iter().map(|z| z.quality_rank).collect();
        ranks.sort_unstable();
        assert_eq!(ranks, [1, 2]);
        // Detection only sees what it is given: no future day can change it.
        assert_eq!(detect(days[..1].iter(), &params).len(), 1);
    }

    #[test]
    fn memory_counts_touches_once_per_visit() {
        let z = Zone { id: "Z1".into(), low: 100, high: 110, origin: NaiveDate::from_ymd_opt(2026, 11, 2).unwrap(), peak: 105, height_ticks: 11, volume: 1, density_x_median: 2.0, contrast: 0.5, quality_rank: 1, merged: 0, touches: 0 };
        let mut m = MarketMemory::new(vec![z]);
        let bar = |l, h| Bar { tf: crate::bars::Timeframe::M5, start: 0, end: 1, open: l, high: h, low: l, close: h, volume: 1, buy_volume: 0, sell_volume: 0, trades: 1 };
        assert!(m.on_bar(&bar(120, 125)).is_empty());
        assert_eq!(m.on_bar(&bar(108, 121)), ["Z1"]);
        assert!(m.on_bar(&bar(104, 109)).is_empty(), "still inside: same visit");
        assert!(m.on_bar(&bar(115, 118)).is_empty());
        assert_eq!(m.on_bar(&bar(90, 101)), ["Z1"]);
        assert_eq!(m.zones[0].touches, 2);
    }

    #[test]
    fn percentile_interpolates() {
        let v = [1.0, 2.0, 3.0, 4.0, 5.0];
        assert!((percentile(&v, 50.0) - 3.0).abs() < 1e-12);
        assert!((percentile(&v, 40.0) - 2.6).abs() < 1e-12);
        assert!((percentile(&v, 100.0) - 5.0).abs() < 1e-12);
    }
}
