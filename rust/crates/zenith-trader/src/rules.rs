//! The rules engine (strategy §7, plan file 03 §4 and §7): finds setups on closed 5-minute bars without
//! any model.
//!
//! Per zone, a small state machine:
//!
//! 1. Price arrives from outside. A **lower** zone is one price came down to (long setups); an **upper**
//!    zone is one price came up to (short setups).
//! 2. **Candle 1** closes inside the zone.
//! 3. **Candle 2** leaves the zone *strongly* in the trade direction: close beyond the zone edge by ≥ 25 %
//!    of the zone height, body ≥ 60 % of the range, range ≥ 1.0× ATR(14, 5m) of the bars before it, and
//!    close in the outer 25 % of the bar. Another close inside makes that bar the new candle 1; anything
//!    else resets.
//!
//! A candle-2 close gives a [`SetupCandidate`] with the stop at the far zone edge plus the buffer and the
//! target at the next zone's near edge (or an open FVG's midpoint when that zone is far away). Filters
//! here are the market ones (sideways, R:R, no target); time, counters and size belong to the risk gate.
//! When one bar gives several candidates, [`rank`] keeps only the clear best (strategy §7).

use std::collections::VecDeque;

use serde::{Deserialize, Serialize};

use crate::bars::{Bar, Timeframe};
use crate::calendar::berlin_string;
use crate::features::fvg::{FvgChanges, FvgSet};
use crate::features::indicators::{AtrStream, EmaStream};
use crate::features::levels::round_levels;
use crate::features::zones::{MarketMemory, Zone};
use crate::instruments::Instrument;
use crate::rulebook::Rulebook;
use crate::types::{Ns, Side, Ticks};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SetupCandidate {
    pub id: u32,
    /// Candle 2's close.
    pub ts: Ns,
    pub ts_berlin: String,
    pub zone_id: String,
    pub zone_low: Ticks,
    pub zone_high: Ticks,
    pub side: Side,
    pub candle1_start: Ns,
    pub candle2_start: Ns,
    /// Candle 2's close.
    pub close: Ticks,
    /// The planned entry: close ± the entry offset.
    pub entry_ref: Ticks,
    pub stop: Ticks,
    pub target: Ticks,
    pub target_kind: String,
    /// Entry to stop, in ticks (what the lot table reads).
    pub tick_range: i64,
    pub rr: f64,
    pub quality_rank: u32,
    pub htf_agrees: bool,
    pub score: f64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub cautions: Vec<String>,
    /// Set when a market filter says no; such candidates never reach the gate.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skip: Option<String>,
    pub rulebook: String,
}

/// What a closed bar did to the setups, for the journal and the UI.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum SetupEvent {
    Touch { zone: String, ts: Ns },
    Candle1 { zone: String, side: Side, ts: Ns },
    Reset { zone: String, ts: Ns, why: String },
    Candidate(SetupCandidate),
    Fvg { ts: Ns, created: Vec<String>, filled: Vec<String> },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Outside {
    Above,
    Below,
}

#[derive(Debug, Clone, Default)]
struct ZoneState {
    last_side: Option<Outside>,
    candle1: Option<(Side, Ns)>,
}

#[derive(Debug, Clone)]
pub struct RulesEngine {
    rb: Rulebook,
    stamp: String,
    inst: Instrument,
    pub memory: MarketMemory,
    states: Vec<ZoneState>,
    atr5: AtrStream,
    atr15: AtrStream,
    closes15: VecDeque<Ticks>,
    ema1h: EmaStream,
    last_1h_close: Option<Ticks>,
    pub fvgs: FvgSet,
    next_id: u32,
}

impl RulesEngine {
    pub fn new(rb: Rulebook, inst: Instrument, zones: Vec<Zone>) -> Self {
        let states = vec![ZoneState::default(); zones.len()];
        let fvgs = FvgSet::new(&rb.fvg.timeframes, rb.fvg.min_atr_frac);
        let stamp = rb.stamp();
        Self { rb, stamp, inst, memory: MarketMemory::new(zones), states, atr5: AtrStream::new(14), atr15: AtrStream::new(14), closes15: VecDeque::new(), ema1h: EmaStream::new(20), last_1h_close: None, fvgs, next_id: 0 }
    }

    pub fn rulebook(&self) -> &Rulebook {
        &self.rb
    }

    pub fn atr5(&self) -> Option<f64> {
        self.atr5.value()
    }

    pub fn atr15(&self) -> Option<f64> {
        self.atr15.value()
    }

    /// Whether the 15-minute market is sideways (journal doc §12): the last N closes lie within
    /// `sideways_atr_frac` × ATR(14, 15m).
    #[allow(clippy::cast_precision_loss)]
    pub fn sideways(&self) -> bool {
        let n = self.rb.filters.sideways_bars;
        let Some(atr) = self.atr15.value() else { return false };
        if n == 0 || self.closes15.len() < n {
            return false;
        }
        let last = self.closes15.iter().rev().take(n);
        let (lo, hi) = last.fold((Ticks::MAX, Ticks::MIN), |(lo, hi), c| (lo.min(*c), hi.max(*c)));
        ((hi - lo) as f64) <= self.rb.filters.sideways_atr_frac * atr
    }

    /// Feeds closed bars from before the replay (warm-up): indicators, FVGs and zone sides, no setups.
    pub fn warm_up(&mut self, bars: &[Bar]) {
        for b in bars {
            self.feed_context(b);
            if b.tf == Timeframe::M5 {
                for (z, st) in self.memory.zones.iter().zip(self.states.iter_mut()) {
                    st.last_side = side_of(z, b.close).or(st.last_side);
                }
                self.memory.on_bar(b);
                self.atr5.push(b);
            }
        }
    }

    fn feed_context(&mut self, b: &Bar) -> FvgChanges {
        match b.tf {
            Timeframe::M15 => {
                self.atr15.push(b);
                self.closes15.push_back(b.close);
                while self.closes15.len() > self.rb.filters.sideways_bars.max(1) {
                    self.closes15.pop_front();
                }
            }
            Timeframe::H1 => {
                #[allow(clippy::cast_precision_loss)]
                self.ema1h.push(b.close as f64);
                self.last_1h_close = Some(b.close);
            }
            Timeframe::M1 | Timeframe::M5 => {}
        }
        self.fvgs.on_bar(b)
    }

    /// One closed bar. Setups only move on 5-minute bars; the other timeframes feed the context.
    pub fn on_bar(&mut self, b: &Bar) -> Vec<SetupEvent> {
        let mut out = Vec::new();
        let ch = self.feed_context(b);
        if !ch.created.is_empty() || !ch.filled.is_empty() {
            out.push(SetupEvent::Fvg { ts: b.end, created: ch.created, filled: ch.filled });
        }
        if b.tf != Timeframe::M5 {
            return out;
        }
        for id in self.memory.on_bar(b) {
            out.push(SetupEvent::Touch { zone: id, ts: b.end });
        }
        let atr_before = self.atr5.value();
        for i in 0..self.memory.zones.len() {
            let z = self.memory.zones[i].clone();
            let inside = z.contains(b.close);
            let st = self.states[i].clone();
            let mut next = st.clone();
            match st.candle1 {
                Some((side, c1)) => {
                    match self.strong_exit(b, &z, side, atr_before) {
                        Ok(()) => {
                            next.candle1 = None;
                            let cand = self.candidate(b, &z, side, c1);
                            out.push(SetupEvent::Candidate(cand));
                        }
                        Err(_) if inside => next.candle1 = Some((side, b.start)),
                        Err(why) => {
                            next.candle1 = None;
                            out.push(SetupEvent::Reset { zone: z.id.clone(), ts: b.end, why });
                        }
                    }
                }
                None if inside => {
                    if let Some(from) = st.last_side {
                        let side = if from == Outside::Above { Side::Buy } else { Side::Sell };
                        next.candle1 = Some((side, b.start));
                        out.push(SetupEvent::Candle1 { zone: z.id.clone(), side, ts: b.end });
                    }
                }
                None => {}
            }
            next.last_side = side_of(&z, b.close).or(next.last_side);
            self.states[i] = next;
        }
        self.atr5.push(b);
        out
    }

    /// Candle 2's checks; `Err` says which one failed.
    #[allow(clippy::cast_precision_loss)]
    fn strong_exit(&self, b: &Bar, z: &Zone, side: Side, atr: Option<f64>) -> Result<(), String> {
        let c = &self.rb.candle2;
        let s = side.sign();
        let edge = if side == Side::Buy { z.high } else { z.low };
        let beyond = (b.close - edge) * s;
        if beyond <= 0 {
            return Err(if (b.close - edge) * s < 0 && !z.contains(b.close) { "closed through the far side of the zone".into() } else { "closed inside the zone".into() });
        }
        let need = (c.beyond_zone_frac * z.height() as f64).ceil();
        if (beyond as f64) < need {
            return Err(format!("closed only {beyond} ticks beyond the zone (needs {need})"));
        }
        let range = b.range().max(1) as f64;
        let body = ((b.close - b.open) * s) as f64;
        if body < c.min_body_frac * range {
            return Err("body under 60 % of the bar".into());
        }
        let Some(atr) = atr else { return Err("ATR(14, 5m) still warming up".into()) };
        if range < c.min_range_atr * atr {
            return Err(format!("range {range} under {:.1} × ATR {atr:.1}", c.min_range_atr));
        }
        let from_far = if side == Side::Buy { b.close - b.low } else { b.high - b.close } as f64;
        if from_far < (1.0 - c.close_outer_frac) * range {
            return Err("did not close in the outer quarter".into());
        }
        Ok(())
    }

    #[allow(clippy::cast_precision_loss, clippy::cast_possible_truncation)]
    fn candidate(&mut self, b: &Bar, z: &Zone, side: Side, c1: Ns) -> SetupCandidate {
        self.next_id += 1;
        let s = side.sign();
        let entry_ref = b.close + s * self.rb.entry.offset_ticks;
        let buffer = self.rb.stop_buffer(&self.inst.root);
        let stop = if side == Side::Buy { z.low - buffer } else { z.high + buffer };
        let tick_range = (entry_ref - stop) * s;
        let mut skip = None;
        // Target: the near edge of the next zone in the trade direction.
        let next_zone = self
            .memory
            .zones
            .iter()
            .filter(|o| o.id != z.id)
            .filter_map(|o| {
                let near = if side == Side::Buy { o.low } else { o.high };
                ((near - entry_ref) * s > 0).then_some((near, o))
            })
            .min_by_key(|(near, _)| (near - entry_ref) * s);
        let (mut target, mut target_kind) = match next_zone {
            Some((near, o)) => (near, format!("zone {} near edge", o.id)),
            None => (entry_ref, String::new()),
        };
        if next_zone.is_some() {
            let far = self.atr15.value().is_some_and(|a| ((target - entry_ref) * s) as f64 > self.rb.target.fvg_if_zone_farther_atr15 * a);
            if far {
                let fvg = self.fvgs.open().filter(|g| (g.mid() - entry_ref) * s > 0 && (target - g.mid()) * s > 0).min_by_key(|g| (g.mid() - entry_ref) * s);
                if let Some(g) = fvg {
                    target = g.mid();
                    target_kind = format!("{} midpoint ({} FVG, next zone too far)", g.id, g.tf.label());
                }
            }
        } else {
            skip = Some("no zone in the trade direction to aim at".into());
        }
        let dist = (target - entry_ref) * s;
        let rr = if tick_range > 0 { dist as f64 / tick_range as f64 } else { 0.0 };
        if skip.is_none() && rr < self.rb.target.min_rr {
            skip = Some(format!("R:R {rr:.2} under {:.1} (L14)", self.rb.target.min_rr));
        }
        if skip.is_none() && self.sideways() {
            skip = Some(format!("sideways: the last {} 15m closes sit inside {} × ATR (L8)", self.rb.filters.sideways_bars, self.rb.filters.sideways_atr_frac));
        }
        let htf_agrees = match (self.ema1h.value(), self.last_1h_close) {
            #[allow(clippy::cast_precision_loss)]
            (Some(ema), Some(c)) => (c as f64 - ema) * s as f64 > 0.0,
            _ => false,
        };
        let mut cautions = Vec::new();
        if dist > 0 {
            let first_third = (dist as f64 * self.rb.target.round_caution_frac).round() as i64;
            for lv in round_levels(&self.inst, entry_ref, dist) {
                let into = (lv.price - entry_ref) * s;
                if into > 0 && into <= first_third {
                    cautions.push(format!("round level at {into} ticks in the first third of the target distance"));
                }
            }
        }
        let score = rr + if htf_agrees { 1.0 } else { 0.0 } + 1.0 / f64::from(z.quality_rank.max(1));
        SetupCandidate {
            id: self.next_id,
            ts: b.end,
            ts_berlin: berlin_string(b.end),
            zone_id: z.id.clone(),
            zone_low: z.low,
            zone_high: z.high,
            side,
            candle1_start: c1,
            candle2_start: b.start,
            close: b.close,
            entry_ref,
            stop,
            target,
            target_kind,
            tick_range,
            rr,
            quality_rank: z.quality_rank,
            htf_agrees,
            score,
            cautions,
            skip,
            rulebook: self.stamp.clone(),
        }
    }
}

fn side_of(z: &Zone, close: Ticks) -> Option<Outside> {
    if close > z.high {
        Some(Outside::Above)
    } else if close < z.low {
        Some(Outside::Below)
    } else {
        None
    }
}

/// The choice when a bar gives several candidates (strategy §7: only the clear best; equal or
/// contradicting chances mean no trade).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Ranking {
    pub winner: Option<u32>,
    pub reason: String,
}

pub fn rank(cands: &[SetupCandidate], tie_frac: f64) -> Ranking {
    let mut live: Vec<&SetupCandidate> = cands.iter().filter(|c| c.skip.is_none()).collect();
    live.sort_by(|a, b| b.score.total_cmp(&a.score).then(a.id.cmp(&b.id)));
    match live.as_slice() {
        [] => Ranking { winner: None, reason: "no candidate passed the market filters".into() },
        [one] => Ranking { winner: Some(one.id), reason: "the only candidate".into() },
        [a, b, ..] if a.side != b.side => Ranking { winner: None, reason: format!("contradicting: #{} {:?} and #{} {:?} on the same bar", a.id, a.side, b.id, b.side) },
        [a, b, ..] if a.score - b.score <= tie_frac * a.score.abs() => Ranking { winner: None, reason: format!("#{} and #{} are within {:.0} % of each other", a.id, b.id, tie_frac * 100.0) },
        [a, ..] => Ranking { winner: Some(a.id), reason: format!("best score {:.2}", a.score) },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::instruments::InstrumentFile;
    use chrono::NaiveDate;

    fn mes() -> Instrument {
        InstrumentFile::builtin().get("MES").unwrap().clone()
    }

    fn zone(id: &str, low: Ticks, high: Ticks) -> Zone {
        Zone { id: id.into(), low, high, origin: NaiveDate::from_ymd_opt(2026, 11, 2).unwrap(), peak: (low + high) / 2, height_ticks: high - low + 1, volume: 1, density_x_median: 2.0, contrast: 0.5, quality_rank: 1, merged: 0, touches: 0 }
    }

    fn bar(i: u64, o: i64, h: i64, l: i64, c: i64) -> Bar {
        let n = Timeframe::M5.nanos();
        let t0 = 1_796_140_800_000_000_000; // a 5-minute boundary
        Bar { tf: Timeframe::M5, start: t0 + i * n, end: t0 + (i + 1) * n, open: o, high: h, low: l, close: c, volume: 10, buy_volume: 5, sell_volume: 5, trades: 10 }
    }

    /// 15 quiet bars far above the zones (ATR ≈ 20), so price "comes from above".
    fn engine_above(zones: Vec<Zone>) -> (RulesEngine, u64) {
        let mut e = RulesEngine::new(Rulebook::builtin(), mes(), zones);
        let mut i = 0;
        for _ in 0..16 {
            assert!(e.on_bar(&bar(i, 1200, 1210, 1190, 1200)).iter().all(|ev| !matches!(ev, SetupEvent::Candidate(_))));
            i += 1;
        }
        (e, i)
    }

    fn candidates(evs: &[SetupEvent]) -> Vec<&SetupCandidate> {
        evs.iter().filter_map(|e| if let SetupEvent::Candidate(c) = e { Some(c) } else { None }).collect()
    }

    #[test]
    fn long_setup_at_a_lower_zone() {
        // Zone Z1 1100–1119 (20 ticks) below price; Z2 1300–1310 above as the target.
        let (mut e, mut i) = engine_above(vec![zone("Z1", 1100, 1119), zone("Z2", 1300, 1310)]);
        // Price drops to the zone; candle 1 closes inside.
        let ev = e.on_bar(&bar(i, 1180, 1185, 1105, 1110));
        i += 1;
        assert!(ev.iter().any(|x| matches!(x, SetupEvent::Candle1 { zone, side: Side::Buy, .. } if zone == "Z1")), "{ev:?}");
        // Candle 2: 1110 → 1135, range 30 ≥ ATR 20, body 25 ≥ 60 %, closes 16 beyond (≥ 5), in the top quarter.
        let ev = e.on_bar(&bar(i, 1110, 1136, 1106, 1135));
        let c = candidates(&ev);
        assert_eq!(c.len(), 1, "{ev:?}");
        let c = c[0];
        assert_eq!((c.side, c.entry_ref, c.stop, c.target), (Side::Buy, 1137, 1098, 1300));
        assert_eq!(c.tick_range, 39);
        assert!((c.rr - 163.0 / 39.0).abs() < 1e-9);
        assert!(c.skip.is_none(), "{:?}", c.skip);
        assert_eq!(c.target_kind, "zone Z2 near edge");
        assert!(c.rulebook.starts_with("derneff-v1.0#"));
    }

    #[test]
    fn weak_candle_2_resets_and_inside_close_moves_candle_1() {
        let (mut e, mut i) = engine_above(vec![zone("Z1", 1100, 1119), zone("Z2", 1300, 1310)]);
        e.on_bar(&bar(i, 1180, 1185, 1105, 1110));
        i += 1;
        // Closes inside again: no event, this bar is the new candle 1.
        let ev = e.on_bar(&bar(i, 1110, 1118, 1101, 1112));
        i += 1;
        assert!(candidates(&ev).is_empty() && !ev.iter().any(|x| matches!(x, SetupEvent::Reset { .. })), "{ev:?}");
        // A weak exit (small body) resets.
        let ev = e.on_bar(&bar(i, 1120, 1150, 1110, 1126));
        assert!(ev.iter().any(|x| matches!(x, SetupEvent::Reset { why, .. } if why.contains("body") || why.contains("beyond"))), "{ev:?}");
    }

    #[test]
    fn short_setup_mirrors_and_skips_without_a_target() {
        // Price below the zone: upper zone → short. No zone below to aim at → skipped candidate.
        let mut e = RulesEngine::new(Rulebook::builtin(), mes(), vec![zone("Z1", 1300, 1319)]);
        let mut i = 0;
        for _ in 0..16 {
            e.on_bar(&bar(i, 1200, 1210, 1190, 1200));
            i += 1;
        }
        let ev = e.on_bar(&bar(i, 1220, 1315, 1215, 1310));
        i += 1;
        assert!(ev.iter().any(|x| matches!(x, SetupEvent::Candle1 { side: Side::Sell, .. })), "{ev:?}");
        let ev = e.on_bar(&bar(i, 1310, 1314, 1284, 1285));
        let c = candidates(&ev);
        assert_eq!(c.len(), 1, "{ev:?}");
        assert_eq!((c[0].side, c[0].stop), (Side::Sell, 1321));
        assert!(c[0].skip.as_deref().unwrap().contains("no zone"));
    }

    #[test]
    fn ranking_keeps_only_the_clear_best() {
        let base = |id, side, score| SetupCandidate {
            id,
            ts: 0,
            ts_berlin: String::new(),
            zone_id: "Z1".into(),
            zone_low: 0,
            zone_high: 1,
            side,
            candle1_start: 0,
            candle2_start: 0,
            close: 0,
            entry_ref: 0,
            stop: 0,
            target: 0,
            target_kind: String::new(),
            tick_range: 1,
            rr: 1.0,
            quality_rank: 1,
            htf_agrees: false,
            score,
            cautions: vec![],
            skip: None,
            rulebook: String::new(),
        };
        assert_eq!(rank(&[base(1, Side::Buy, 3.0)], 0.1).winner, Some(1));
        assert_eq!(rank(&[base(1, Side::Buy, 3.0), base(2, Side::Buy, 2.0)], 0.1).winner, Some(1));
        assert_eq!(rank(&[base(1, Side::Buy, 3.0), base(2, Side::Buy, 2.8)], 0.1).winner, None, "within 10 %");
        assert_eq!(rank(&[base(1, Side::Buy, 3.0), base(2, Side::Sell, 1.0)], 0.1).winner, None, "contradicting");
        let mut skipped = base(2, Side::Sell, 9.0);
        skipped.skip = Some("x".into());
        assert_eq!(rank(&[base(1, Side::Buy, 3.0), skipped], 0.1).winner, Some(1));
    }

    #[test]
    fn same_bars_same_setups() {
        let run = || {
            let (mut e, mut i) = engine_above(vec![zone("Z1", 1100, 1119), zone("Z2", 1300, 1310)]);
            let mut all = Vec::new();
            for (o, h, l, c) in [(1180, 1185, 1105, 1110), (1110, 1136, 1106, 1135), (1135, 1140, 1100, 1104), (1104, 1130, 1101, 1129)] {
                all.extend(e.on_bar(&bar(i, o, h, l, c)));
                i += 1;
            }
            serde_json::to_string(&all).unwrap()
        };
        assert_eq!(run(), run());
    }
}
