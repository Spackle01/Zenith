//! Synthetic trade days for tests and demos until real Databento data is on disk.
//!
//! Deterministic for a given seed. The price walks in whole ticks around a level that jumps every hour
//! or so, which leaves dense "balance" areas in the profile; activity is higher in the US cash session.
//! Everything that comes from here is labelled `synthetic` in results and the audit log: it says nothing
//! about the strategy.

use chrono::{NaiveDate, Timelike};
use serde::{Deserialize, Serialize};

use crate::calendar::{HolidayCalendar, NEW_YORK, cme_session_bounds, ns_to_utc};
use crate::types::{Aggressor, NS_PER_SEC, Ns, Ticks, Trade};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SyntheticSpec {
    pub trade_date: NaiveDate,
    pub seed: u64,
    pub start_price: Ticks,
    /// Trades per second in the US cash session (09:30–16:00 New York); a third of it elsewhere.
    #[serde(default = "default_rate")]
    pub rth_rate: f64,
    /// Only generate trades between these times (UTC ns); `None` = the whole Globex session.
    #[serde(default)]
    pub from: Option<Ns>,
    #[serde(default)]
    pub to: Option<Ns>,
}

fn default_rate() -> f64 {
    3.0
}

/// splitmix64: small, fast and fully deterministic.
#[derive(Debug, Clone)]
pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Self {
        Self(seed ^ 0x9E37_79B9_7F4A_7C15)
    }

    pub fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    /// Uniform in [0, 1).
    #[allow(clippy::cast_precision_loss)]
    pub fn unit(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 / (1u64 << 53) as f64
    }
}

fn in_us_cash_session(ns: Ns) -> bool {
    let t = ns_to_utc(ns).with_timezone(&NEW_YORK).time();
    let minutes = t.hour() * 60 + t.minute();
    (9 * 60 + 30..16 * 60).contains(&minutes)
}

/// One synthetic Globex day.
#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss, clippy::cast_precision_loss)]
pub fn day(spec: &SyntheticSpec, holidays: &HolidayCalendar) -> Vec<Trade> {
    let (open, close) = cme_session_bounds(spec.trade_date, holidays);
    let from = spec.from.unwrap_or(open).max(open);
    let to = spec.to.unwrap_or(close).min(close);
    let mut rng = Rng::new(spec.seed);
    let mut out = Vec::new();
    let mut ts = from;
    let mut price = spec.start_price;
    let mut anchor = price;
    let mut next_shift = from + 3600 * NS_PER_SEC;
    while ts < to {
        let rate = if in_us_cash_session(ts) { spec.rth_rate } else { spec.rth_rate / 3.0 }.max(0.01);
        let gap = (-(1.0 - rng.unit()).ln() / rate * 1e9) as u64;
        ts += gap.max(1);
        if ts >= to {
            break;
        }
        if ts >= next_shift {
            // A new balance level 8–40 ticks away.
            let jump = 8 + i64::try_from(rng.next_u64() % 33).expect("below 33");
            anchor = price + if rng.unit() < 0.5 { -jump } else { jump };
            next_shift = ts + (2400 + rng.next_u64() % 2400) * NS_PER_SEC;
        }
        let pull = ((anchor - price) as f64 / 12.0).clamp(-0.35, 0.35);
        let u = rng.unit();
        let up = 0.2 + pull / 2.0;
        let down = 0.2 - pull / 2.0;
        let step = if u < up { 1 } else if u < up + down { -1 } else { 0 };
        price += step;
        let aggressor = match step {
            1 => Aggressor::Buy,
            -1 => Aggressor::Sell,
            _ if rng.unit() < 0.5 => Aggressor::Buy,
            _ => Aggressor::Sell,
        };
        let size = 1 + (rng.next_u64() % 4) as u32 + if rng.unit() < 0.03 { 10 + (rng.next_u64() % 30) as u32 } else { 0 };
        out.push(Trade { ts, price, size, aggressor });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deterministic_and_inside_the_session() {
        let spec = SyntheticSpec { trade_date: NaiveDate::from_ymd_opt(2026, 12, 1).unwrap(), seed: 7, start_price: 24_000, rth_rate: 2.0, from: None, to: None };
        let a = day(&spec, &HolidayCalendar::default());
        let b = day(&spec, &HolidayCalendar::default());
        assert_eq!(a, b);
        assert!(a.len() > 50_000, "{}", a.len());
        let (open, close) = cme_session_bounds(spec.trade_date, &HolidayCalendar::default());
        assert!(a.iter().all(|t| t.ts > open && t.ts < close));
        assert!(a.windows(2).all(|w| w[0].ts < w[1].ts));
        let other = day(&SyntheticSpec { seed: 8, ..spec }, &HolidayCalendar::default());
        assert_ne!(a[..100], other[..100]);
    }
}
