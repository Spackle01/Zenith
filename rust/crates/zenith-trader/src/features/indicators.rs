//! Indicators on closed bars, in ticks (plan file 05 P2 `features::indicators`).
//!
//! The batch functions follow TA-Lib's conventions so they can be checked against it later: SMA and EMA
//! start at index `n - 1` (EMA seeded with the SMA), ATR and RSI use Wilder's smoothing and start at
//! index `n` (the first true range needs a previous close). [`AtrStream`] is the same ATR, one bar at a
//! time, for the replay and live paths; it never looks at a bar that hasn't closed.

use crate::bars::Bar;

/// Simple moving average. `None` until `n` values are in.
#[allow(clippy::cast_precision_loss)]
pub fn sma(values: &[f64], n: usize) -> Vec<Option<f64>> {
    let mut out = vec![None; values.len()];
    if n == 0 {
        return out;
    }
    let mut sum = 0.0;
    for (i, v) in values.iter().enumerate() {
        sum += v;
        if i >= n {
            sum -= values[i - n];
        }
        if i + 1 >= n {
            out[i] = Some(sum / n as f64);
        }
    }
    out
}

/// Exponential moving average with `k = 2 / (n + 1)`, seeded with the SMA of the first `n` values.
#[allow(clippy::cast_precision_loss)]
pub fn ema(values: &[f64], n: usize) -> Vec<Option<f64>> {
    let mut out = vec![None; values.len()];
    if n == 0 || values.len() < n {
        return out;
    }
    let k = 2.0 / (n as f64 + 1.0);
    let mut prev = values[..n].iter().sum::<f64>() / n as f64;
    out[n - 1] = Some(prev);
    for i in n..values.len() {
        prev += k * (values[i] - prev);
        out[i] = Some(prev);
    }
    out
}

/// True range of `bar` given the previous close.
pub fn true_range(bar: &Bar, prev_close: Option<i64>) -> i64 {
    match prev_close {
        Some(pc) => bar.high.max(pc) - bar.low.min(pc),
        None => bar.range(),
    }
}

/// Wilder's ATR. The first value (index `n`) is the mean of the true ranges of bars `1..=n`.
#[allow(clippy::cast_precision_loss)]
pub fn atr(bars: &[Bar], n: usize) -> Vec<Option<f64>> {
    let mut s = AtrStream::new(n);
    bars.iter().map(|b| s.push(b)).collect()
}

/// Wilder's RSI on closes.
#[allow(clippy::cast_precision_loss)]
pub fn rsi(closes: &[f64], n: usize) -> Vec<Option<f64>> {
    let mut out = vec![None; closes.len()];
    if n == 0 || closes.len() <= n {
        return out;
    }
    let (mut gain, mut loss) = (0.0, 0.0);
    for i in 1..=n {
        let d = closes[i] - closes[i - 1];
        if d > 0.0 { gain += d } else { loss -= d }
    }
    let (mut ag, mut al) = (gain / n as f64, loss / n as f64);
    let value = |ag: f64, al: f64| if al == 0.0 { 100.0 } else { 100.0 - 100.0 / (1.0 + ag / al) };
    out[n] = Some(value(ag, al));
    for i in n + 1..closes.len() {
        let d = closes[i] - closes[i - 1];
        let (g, l) = if d > 0.0 { (d, 0.0) } else { (0.0, -d) };
        ag = (ag * (n as f64 - 1.0) + g) / n as f64;
        al = (al * (n as f64 - 1.0) + l) / n as f64;
        out[i] = Some(value(ag, al));
    }
    out
}

/// Wilder's ATR, fed one closed bar at a time.
#[derive(Debug, Clone, PartialEq)]
pub struct AtrStream {
    n: usize,
    prev_close: Option<i64>,
    seen: usize,
    sum: f64,
    value: Option<f64>,
}

impl AtrStream {
    pub fn new(n: usize) -> Self {
        Self { n: n.max(1), prev_close: None, seen: 0, sum: 0.0, value: None }
    }

    /// Adds a closed bar; returns the ATR after it (`None` during the warm-up).
    #[allow(clippy::cast_precision_loss)]
    pub fn push(&mut self, bar: &Bar) -> Option<f64> {
        let first = self.prev_close.is_none();
        let tr = true_range(bar, self.prev_close) as f64;
        self.prev_close = Some(bar.close);
        if first {
            return None;
        }
        self.seen += 1;
        let n = self.n as f64;
        if let Some(v) = self.value {
            self.value = Some((v * (n - 1.0) + tr) / n);
        } else {
            self.sum += tr;
            if self.seen == self.n {
                self.value = Some(self.sum / n);
            }
        }
        self.value
    }

    pub fn value(&self) -> Option<f64> {
        self.value
    }
}

/// An EMA fed one value at a time (seeded with the SMA of the first `n`).
#[derive(Debug, Clone, PartialEq)]
pub struct EmaStream {
    n: usize,
    seed: Vec<f64>,
    value: Option<f64>,
    prev: Option<f64>,
}

impl EmaStream {
    pub fn new(n: usize) -> Self {
        Self { n: n.max(1), seed: Vec::new(), value: None, prev: None }
    }

    #[allow(clippy::cast_precision_loss)]
    pub fn push(&mut self, x: f64) -> Option<f64> {
        self.prev = self.value;
        if let Some(v) = self.value {
            self.value = Some(v + 2.0 / (self.n as f64 + 1.0) * (x - v));
        } else {
            self.seed.push(x);
            if self.seed.len() == self.n {
                self.value = Some(self.seed.iter().sum::<f64>() / self.n as f64);
            }
        }
        self.value
    }

    pub fn value(&self) -> Option<f64> {
        self.value
    }

    /// Value minus the value one step earlier (the slope), once both exist.
    pub fn slope(&self) -> Option<f64> {
        Some(self.value? - self.prev?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bars::Timeframe;

    fn bar(o: i64, h: i64, l: i64, c: i64) -> Bar {
        Bar { tf: Timeframe::M5, start: 0, end: 1, open: o, high: h, low: l, close: c, volume: 1, buy_volume: 0, sell_volume: 0, trades: 1 }
    }

    fn close(a: Option<f64>, b: f64) -> bool {
        a.is_some_and(|a| (a - b).abs() < 1e-9)
    }

    #[test]
    fn sma_and_ema_follow_talib_seeding() {
        let v = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0];
        let s = sma(&v, 3);
        assert_eq!(s[..2], [None, None]);
        assert!(close(s[2], 2.0) && close(s[5], 5.0));
        let e = ema(&v, 3);
        // seed 2.0, then +0.5 × (4 − 2) = 3, +0.5 × (5 − 3) = 4, 5.
        assert!(e[1].is_none() && close(e[2], 2.0) && close(e[3], 3.0) && close(e[5], 5.0));
        let mut st = EmaStream::new(3);
        let streamed: Vec<_> = v.iter().map(|x| st.push(*x)).collect();
        assert_eq!(streamed, e);
        assert!(close(st.slope(), 1.0));
    }

    #[test]
    fn atr_is_wilder() {
        let bars = [bar(10, 12, 9, 11), bar(11, 14, 10, 13), bar(13, 13, 8, 9), bar(9, 10, 7, 8), bar(8, 15, 8, 14)];
        // True ranges from bar 1: 4 (14−10), 5 (13−8), 3 (9−7... max(10,9)−min(7,9) = 3), 7 (15−8).
        let a = atr(&bars, 3);
        assert_eq!(a[..3], [None, None, None]);
        assert!(close(a[3], 4.0)); // (4 + 5 + 3) / 3
        assert!(close(a[4], (4.0 * 2.0 + 7.0) / 3.0));
    }

    #[test]
    fn rsi_extremes() {
        let up: Vec<f64> = (0..20).map(f64::from).collect();
        assert!(close(rsi(&up, 14)[14], 100.0));
        let flat_then_down = [5.0, 6.0, 5.0, 6.0, 5.0];
        let r = rsi(&flat_then_down, 2);
        // ag = al = 0.5 → 50; then a gain of 1: ag = (0.5 + 1) / 2 = 0.75, al = 0.25 → 75.
        assert!(close(r[2], 50.0));
        assert!(close(r[3], 75.0));
    }
}
