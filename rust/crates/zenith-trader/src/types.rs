//! Small shared types: timestamps, prices in ticks, trades, quotes, sides and environments.

use serde::{Deserialize, Serialize};

/// UNIX timestamp in nanoseconds (Databento's `ts_event` / `ts_recv` unit).
pub type Ns = u64;

/// A price expressed as a whole number of ticks of its instrument.
pub type Ticks = i64;

/// Nanoseconds per second / millisecond.
pub const NS_PER_SEC: u64 = 1_000_000_000;
pub const NS_PER_MS: u64 = 1_000_000;

/// The side that initiated a trade (Databento `side`: `B` buy aggressor, `A` sell aggressor, `N` none).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Aggressor {
    Buy,
    Sell,
    None,
}

impl Aggressor {
    /// Maps Databento's `side` character.
    pub fn from_dbn_side(side: u8) -> Self {
        match side {
            b'B' => Self::Buy,
            b'A' => Self::Sell,
            _ => Self::None,
        }
    }

    pub fn dbn_char(self) -> char {
        match self {
            Self::Buy => 'B',
            Self::Sell => 'A',
            Self::None => 'N',
        }
    }
}

/// One trade print, already converted to ticks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Trade {
    pub ts: Ns,
    pub price: Ticks,
    pub size: u32,
    pub aggressor: Aggressor,
}

/// Top of book (Databento `mbp-1`), in ticks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Quote {
    pub ts: Ns,
    pub bid: Ticks,
    pub ask: Ticks,
    pub bid_size: u32,
    pub ask_size: u32,
}

/// Order side.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Side {
    Buy,
    Sell,
}

impl Side {
    /// +1 for buy, -1 for sell.
    pub fn sign(self) -> i64 {
        match self {
            Self::Buy => 1,
            Self::Sell => -1,
        }
    }

    #[must_use]
    pub fn opposite(self) -> Self {
        match self {
            Self::Buy => Self::Sell,
            Self::Sell => Self::Buy,
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "buy" | "long" | "b" => Some(Self::Buy),
            "sell" | "short" | "s" => Some(Self::Sell),
            _ => None,
        }
    }
}

/// Where an order lives. Every order, fill and log line carries one (plan file 01 §4 rule 4).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Env {
    Paper,
    Shadow,
    Live,
}

impl Env {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Paper => "paper",
            Self::Shadow => "shadow",
            Self::Live => "live",
        }
    }
}

/// Converts a Databento fixed-point price (1e-9 units) to ticks. Returns `None` when the price is not
/// a whole number of ticks (for example a spread print), so callers can count and skip it.
pub fn nanos_to_ticks(px_nanos: i64, tick_nanos: i64) -> Option<Ticks> {
    if tick_nanos <= 0 || px_nanos == i64::MAX {
        return None;
    }
    if px_nanos % tick_nanos == 0 {
        Some(px_nanos / tick_nanos)
    } else {
        None
    }
}

/// Formats ticks as a decimal price string, for example `24001` ticks of 0.25 → `"6000.25"`.
pub fn ticks_to_price_string(ticks: Ticks, tick_nanos: i64, decimals: u32) -> String {
    let nanos = i128::from(ticks) * i128::from(tick_nanos);
    let negative = nanos < 0;
    let abs = nanos.unsigned_abs();
    let whole = abs / 1_000_000_000;
    let frac = abs % 1_000_000_000;
    let mut out = String::new();
    if negative {
        out.push('-');
    }
    out.push_str(&whole.to_string());
    if decimals > 0 {
        let frac_str = format!("{frac:09}");
        out.push('.');
        out.push_str(&frac_str[..(decimals as usize).min(9)]);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tick_conversion_is_exact() {
        assert_eq!(nanos_to_ticks(6_000_250_000_000, 250_000_000), Some(24_001));
        assert_eq!(nanos_to_ticks(6_000_100_000_000, 250_000_000), None);
        assert_eq!(ticks_to_price_string(24_001, 250_000_000, 2), "6000.25");
        assert_eq!(ticks_to_price_string(40_123, 100_000_000, 1), "4012.3");
        assert_eq!(ticks_to_price_string(18_000, 5_000_000_000, 0), "90000");
    }

    #[test]
    fn aggressor_maps_databento_side() {
        assert_eq!(Aggressor::from_dbn_side(b'B'), Aggressor::Buy);
        assert_eq!(Aggressor::from_dbn_side(b'A'), Aggressor::Sell);
        assert_eq!(Aggressor::from_dbn_side(b'N'), Aggressor::None);
    }
}
