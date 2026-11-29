//! Price levels: round numbers ("Magic Points", strategy §7) and the prior day's high, low and POC.
//!
//! Round steps (plan file 03 §7, `proposed`): MES every 25 points (major 100), MGC every $10 (major $50),
//! MBT every $1,000 (major $5,000).

use serde::{Deserialize, Serialize};

use crate::instruments::Instrument;
use crate::profile::VolumeProfile;
use crate::types::Ticks;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Level {
    pub id: String,
    pub price: Ticks,
    pub kind: String,
}

/// `(step, major)` in ticks for the instrument's round levels.
pub fn round_steps(inst: &Instrument) -> Option<(i64, i64)> {
    let (step, major) = match inst.root.as_str() {
        "MES" | "ES" => (25.0, 100.0),
        "MGC" | "GC" => (10.0, 50.0),
        "MBT" | "BTC" => (1000.0, 5000.0),
        _ => return None,
    };
    let to_ticks = |points: f64| {
        let nanos = points * 1e9;
        #[allow(clippy::cast_possible_truncation, clippy::cast_precision_loss)]
        let ticks = (nanos / inst.tick_nanos as f64).round() as i64;
        ticks
    };
    Some((to_ticks(step), to_ticks(major)))
}

/// Round levels within `span` ticks of `around`, nearest first. Ids `R1`, `R2`, …
pub fn round_levels(inst: &Instrument, around: Ticks, span: Ticks) -> Vec<Level> {
    let Some((step, major)) = round_steps(inst) else { return Vec::new() };
    if step <= 0 {
        return Vec::new();
    }
    let mut prices = Vec::new();
    let mut p = (around - span).div_euclid(step) * step;
    while p <= around + span {
        if (p - around).abs() <= span {
            prices.push(p);
        }
        p += step;
    }
    prices.sort_by_key(|p| ((p - around).abs(), *p));
    prices
        .into_iter()
        .enumerate()
        .map(|(i, p)| Level { id: format!("R{}", i + 1), price: p, kind: if major > 0 && p % major == 0 { "round_major".into() } else { "round".into() } })
        .collect()
}

/// The prior day's high, low and POC. Ids `P1` (POC), `P2` (high), `P3` (low).
pub fn prior_day(p: &VolumeProfile) -> Vec<Level> {
    [(p.poc(), "prev_day_poc"), (p.high(), "prev_day_high"), (p.low(), "prev_day_low")]
        .into_iter()
        .enumerate()
        .filter_map(|(i, (px, kind))| Some(Level { id: format!("P{}", i + 1), price: px?, kind: kind.into() }))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::instruments::InstrumentFile;

    #[test]
    fn mes_round_levels_every_25_points() {
        let file = InstrumentFile::builtin();
        let mes = file.get("MES").unwrap();
        assert_eq!(round_steps(mes), Some((100, 400)));
        // 6012.50 = 24050 ticks; within 150 ticks: 6000 (24000, major) and 6025 (24100).
        let lv = round_levels(mes, 24_050, 150);
        let got: Vec<(Ticks, &str)> = lv.iter().map(|l| (l.price, l.kind.as_str())).collect();
        assert_eq!(got, [(24_000, "round_major"), (24_100, "round"), (23_900, "round"), (24_200, "round")]);
        assert_eq!(lv[0].id, "R1");
    }

    #[test]
    fn other_roots() {
        let file = InstrumentFile::builtin();
        let mgc = file.get("MGC").unwrap();
        let mbt = file.get("MBT").unwrap();
        // MGC tick 0.10 → $10 = 100 ticks; MBT tick $5 → $1,000 = 200 ticks.
        assert_eq!(round_steps(mgc), Some((100, 500)));
        assert_eq!(round_steps(mbt), Some((200, 1000)));
    }
}
