'use strict';
// Deterministic 10 Golden Rules Risk Engine — pure, zero-I/O enforcement.
// No LLM or decision model can bypass these guardrails.
// Source of truth: 10_golden_rules_for_trading.md

const PACE_LIMITS = {
  low: {
    id: 'low',
    label: 'Low (Cautious)',
    riskPct: 0.005,              // Rule 2: 0.5% risk per trade
    maxExposurePct: 0.15,        // Rule 9: max 15% of equity in one position
    maxTradesPerHour: 4,         // Rule 6: selective pace without starving Goal
    maxTradesPerDay: 16,         // Rule 6: daily cap
    minHoldMs: 90_000,           // Rule 3/6: avoid churn
    postCloseCooldownMs: 60_000, // Rule 6: cooldown after closing
    minRR: 1.7,                  // Rule 3/5: asymmetric reward-to-risk
    minUpsidePct: 0.85,          // Rule 6: crypto fee+spread hurdle
    minStockUpsidePct: 0.45,     // Rule 6: $0-commission US equity spread hurdle
    minTakeProfitR: 0.45,        // Rule 3: let winners run before peak-rollover exit
    minTakeProfitUsd: 30,
    minUpProb: 0.56,             // JEV calibrated P(direction) floor
    maxPos30m: 44,               // Strictly buy deep lower dips — never chase upper-half highs
    consecutiveLossPauseMs: 8 * 60_000,
    stallWaitLoops: 36,          // Give fresh playbook ~3m before rotating
    stallWaitSec: 180,
  },
  medium: {
    id: 'medium',
    label: 'Medium (Balanced)',
    riskPct: 0.01,               // Rule 2: 1.0% risk per trade
    maxExposurePct: 0.20,        // Rule 9: max 20% of equity in one position
    maxTradesPerHour: 8,         // Rule 6
    maxTradesPerDay: 32,         // Rule 6
    minHoldMs: 45_000,           // Rule 3/6
    postCloseCooldownMs: 35_000, // Rule 6
    minRR: 1.45,                 // Rule 3/5
    minUpsidePct: 0.70,          // Rule 6: crypto fee+spread hurdle
    minStockUpsidePct: 0.35,     // Rule 6: $0-commission US equity spread hurdle
    minTakeProfitR: 0.30,        // Peak-rollover exit threshold
    minTakeProfitUsd: 20,
    minUpProb: 0.53,             // JEV calibrated P(direction) floor
    maxPos30m: 50,               // Strictly lower half of 30m range — never chase rallies
    consecutiveLossPauseMs: 4 * 60_000,
    stallWaitLoops: 24,
    stallWaitSec: 120,
  },
  high: {
    id: 'high',
    label: 'High (Aggressive)',
    riskPct: 0.015,              // Rule 2: 1.5% risk per trade (hard cap 2.0%)
    maxExposurePct: 0.20,        // Rule 9: still capped at 20% equity
    maxTradesPerHour: 16,        // Rule 6: active Goal-seeking pace (bounded against runaway loops)
    maxTradesPerDay: 64,         // Rule 6
    minHoldMs: 25_000,           // Rule 3/6
    postCloseCooldownMs: 18_000, // Rule 6
    minRR: 1.35,                 // Rule 3/5
    minUpsidePct: 0.55,          // Rule 6: crypto fee+spread hurdle
    minStockUpsidePct: 0.25,     // Rule 6: $0-commission US equity spread hurdle
    minTakeProfitR: 0.20,        // Faster peak-rollover capture in High mode
    minTakeProfitUsd: 14,
    minUpProb: 0.50,             // JEV calibrated P(direction) floor
    maxPos30m: 58,               // Pullback/lower-mid entries only — never buy extended tops
    consecutiveLossPauseMs: 90_000, // Brief 90s mental-capital reset, then resume toward Goal
    stallWaitLoops: 18,          // ~90s at 5s loop before rotating to fresh symbols (never thrashing!)
    stallWaitSec: 90,
  },
};

const HARD_CAPS = {
  MIN_RISK_PCT: 0.005,           // Rule 2 floor (0.5%)
  MAX_RISK_PCT: 0.02,            // Rule 2 hard ceiling (2.0%)
  MAX_LEVERAGE: 1.0,             // Rule 1: never borrow to trade
  MAX_CONCURRENT_POSITIONS: 2,   // Rule 9: diversify & limit simultaneous risk
  MAX_TOTAL_RISK_PCT: 0.04,      // Rule 9: total open risk <= 4% of equity
  MAX_CONSECUTIVE_LOSSES: 3,     // Rule 10: protect mental capital
  MIN_ATR_PCT: 0.0014,           // Rule 8: avoid dead/illiquid crypto markets
  MIN_STOCK_ATR_PCT: 0.0007,     // Rule 8: US stocks/ETFs have tighter spreads & lower ATR%
};

const paceOf = (agg) => PACE_LIMITS[String(agg || 'medium').toLowerCase()] || PACE_LIMITS.medium;
const num = (v, fb = 0) => (Number.isFinite(Number(v)) ? Number(v) : fb);

// Rule 1 & Rule 2 & Rule 9: Deterministic position sizing from equity, entry, and stop-loss distance.
function sizePosition({ equity, buyingPower, entry, stop, inst, aggression = 'medium', convictionMult = 1.0 } = {}) {
  const eq = num(equity);
  const bp = num(buyingPower, eq);
  const en = num(entry);
  const st = num(stop);
  if (!(eq > 0) || !(en > 0) || !(st > 0)) {
    return { ok: false, qty: 0, riskUsd: 0, notionalUsd: 0, riskPct: 0, reason: 'Rule 2/5: Invalid equity, entry, or stop price.' };
  }
  const stopDist = Math.abs(en - st);
  if (!(stopDist > 0)) {
    return { ok: false, qty: 0, riskUsd: 0, notionalUsd: 0, riskPct: 0, reason: 'Rule 5: Stop-loss must differ from entry price.' };
  }

  const pace = paceOf(aggression);
  const mult = Math.max(0.5, Math.min(1.25, num(convictionMult, 1.0)));
  const riskPct = Math.max(HARD_CAPS.MIN_RISK_PCT, Math.min(HARD_CAPS.MAX_RISK_PCT, pace.riskPct * mult));
  const riskBudgetUsd = eq * riskPct;

  // Rule 2: size strictly from entry-to-stop distance
  let qty = riskBudgetUsd / stopDist;

  // Rule 1 (no leverage/borrowing) & Rule 9 (diversification / single-position exposure cap)
  const maxNotionalByEquity = eq * pace.maxExposurePct;
  const maxNotionalByCash = Math.min(bp, eq * HARD_CAPS.MAX_LEVERAGE) * 0.92;
  const maxNotional = Math.max(0, Math.min(maxNotionalByEquity, maxNotionalByCash));
  if (qty * en > maxNotional) {
    qty = maxNotional / en;
  }

  const isCrypto = inst && inst.kind === 'crypto';
  qty = isCrypto ? Math.floor(qty * 1e4) / 1e4 : Math.floor(qty);
  const minQty = isCrypto ? 0.0001 : 1;
  if (!(qty >= minQty)) {
    return { ok: false, qty: 0, riskUsd: 0, notionalUsd: 0, riskPct, reason: 'Rule 1/2: Insufficient cash buying power for minimum position size.' };
  }

  const notionalUsd = Number((qty * en).toFixed(2));
  const riskUsd = Number((qty * stopDist).toFixed(2));
  return {
    ok: true,
    qty,
    riskUsd,
    notionalUsd,
    riskPct: Number((riskUsd / eq).toFixed(4)),
    stopDistPct: Number(((stopDist / en) * 100).toFixed(3)),
  };
}

// Rule 7: Follow the trend instead of guessing tops and bottoms / catching falling knives.
function checkTrend({ analytics, bars1m, dir = 'long' } = {}) {
  const b1 = Array.isArray(bars1m) ? bars1m : [];
  const last = b1.length ? b1[b1.length - 1] : null;
  const prev = b1.length >= 2 ? b1[b1.length - 2] : null;
  const an = analytics || null;

  if (!an) {
    return { ok: true, state: 'UNKNOWN', reason: 'No analytics provided' };
  }

  const px = num(an.live_price);
  const sma20_1m = num(an.averages && an.averages.sma_20_1m, px);
  const ema20 = num(an.averages && an.averages.ema_20_5m, px);
  const sma50 = num(an.averages && an.averages.sma_50_5m, px);
  const vwap4h = num(an.averages && an.averages.vwap_4h, px);
  const slopePct = num(an.averages && an.averages.ema20_slope_pct, 0);
  const last3mPct = num(an.spikes && an.spikes.last_3m_change_pct, 0);
  const pos30m = num(an.ranges && an.ranges.pos_30m_pct, 50);
  const pos1h = num(an.ranges && an.ranges.pos_1h_pct, pos30m);
  const pos4h = num(an.ranges && an.ranges.pos_4h_pct, 50);
  const atrPct = num(an.atr_pct, 0.004) * 100; // e.g. 0.55 for 0.55% ATR

  // Intraday 5m return from 1m bars if available
  const ref5 = b1.length >= 6 ? b1[b1.length - 6] : (b1.length ? b1[0] : null);
  const ret5mPct = (ref5 && ref5.c > 0) ? ((px - ref5.c) / ref5.c) * 100 : last3mPct;
  // ATR-relative shock threshold: prevents falsely rejecting normal pullbacks on high-beta stocks/crypto (e.g. AMD/NVDA/SOL)
  const shockPct = Math.max(0.45, atrPct * 0.95);

  if (dir === 'long') {
    const aboveSma1m = px >= sma20_1m * 0.999;
    const aboveEma5m = px >= ema20 * 0.9985;
    const emaRising = slopePct >= -0.025;
    const macroUp = ema20 >= sma50 * 0.9975 || px >= vwap4h * 0.9985;
    const intradayReclaim = aboveSma1m && (ret5mPct >= 0.02 || last3mPct >= 0.01);

    // Detect genuine bottom-turnaround / support-bounce cues so we CATCH deep lows right before they reverse up
    const lastRange = last ? Math.max(last.h - last.l, 1e-9) : 1;
    const lowerWickPct = last ? ((Math.min(last.o, last.c) - last.l) / lastRange) : 0;
    const lowerWickReject = Boolean(last && lowerWickPct >= 0.35);
    const higherLow = b1.length >= 4 && Math.min(b1[b1.length - 1].l, b1[b1.length - 2].l) >= Math.min(b1[b1.length - 3].l, b1[b1.length - 4].l) * 0.9995;
    const greenBar = Boolean(last && last.c >= last.o);
    const stabilizing = greenBar || lowerWickReject || (prev && prev.c >= prev.o && last3mPct >= -0.08) || (higherLow && last3mPct >= -0.10);
    const inDeepValueZone = pos30m <= 42 || pos1h <= 38 || pos4h <= 36;
    const deepDipReversal = inDeepValueZone && stabilizing && last3mPct > -shockPct * 0.7;

    const crashing = (last3mPct <= -shockPct && !lowerWickReject)
      || (!stabilizing && px < sma20_1m * 0.996 && px < ema20 * 0.995 && last3mPct <= -Math.max(0.28, atrPct * 0.6));

    if (crashing) {
      return { ok: false, state: 'FALLING_KNIFE', reason: `Rule 7: Rejecting active falling knife (3m ${last3mPct}%, no stabilization yet).` };
    }
    if (pos30m >= 82 && last3mPct >= Math.max(0.30, atrPct * 0.65)) {
      return { ok: false, state: 'BLOWOFF_TOP', reason: `Rule 7/8: Chasing vertical rally top (30m pos ${pos30m}%).` };
    }
    if (deepDipReversal) {
      return { ok: true, state: 'DEEP_DIP_REVERSAL', reason: '' };
    }
    if (!aboveEma5m && !intradayReclaim && !emaRising && !macroUp && !(stabilizing && pos4h >= 18 && slopePct >= -0.06)) {
      return { ok: false, state: 'DOWNTREND', reason: `Rule 7: Price (${px}) is sliding below SMA20/EMA20 without bottom stabilization yet.` };
    }
    const state = (pos30m <= 48) ? 'PULLBACK_IN_UPTREND' : (aboveEma5m && (macroUp || emaRising)) ? 'UPTREND' : intradayReclaim ? 'INTRADAY_UPTREND' : 'PULLBACK_IN_UPTREND';
    return { ok: true, state, reason: '' };
  }

  // Short (US equities only — Rule 7 works both ways in clean downtrends!)
  const belowSma1m = px <= sma20_1m * 1.001;
  const belowEma = px <= ema20 * 1.0015;
  const emaFalling = slopePct <= 0.02;
  const macroDown = ema20 <= sma50 * 1.0025 || px <= vwap4h * 1.0015;
  const intradayReject = belowSma1m && (ret5mPct <= -0.02 || last3mPct <= -0.01);
  if (last3mPct >= shockPct) {
    return { ok: false, state: 'SHORT_SQUEEZE', reason: `Rule 7: Rejecting vertical short squeeze (3m +${last3mPct}%).` };
  }
  if (pos30m <= 8 && last3mPct >= 0.12) {
    return { ok: false, state: 'OVERSOLD_BOUNCE', reason: `Rule 7: Do not short an oversold bounce at 30m low (${pos30m}%).` };
  }
  if (!belowEma && !intradayReject && !emaFalling && !macroDown) {
    return { ok: false, state: 'UPTREND', reason: `Rule 7: Do not short into an uptrend above EMA20 (${ema20}).` };
  }
  const sState = (belowEma && (macroDown || emaFalling)) ? 'DOWNTREND' : intradayReject ? 'INTRADAY_DOWNTREND' : 'BOUNCE_IN_DOWNTREND';
  return { ok: true, state: sState, reason: '' };
}

// Rule 4: NEVER add to a losing position.
function canAddPosition({ position, livePrice } = {}) {
  if (!position || !Number.isFinite(Number(livePrice))) {
    return { ok: false, reason: 'Rule 4: Missing position or live price.' };
  }
  const px = Number(livePrice);
  const entry = Number(position.entry);
  const winning = position.dir === 'short' ? px < entry * 0.997 : px > entry * 1.003;
  if (!winning) {
    return { ok: false, reason: 'Rule 4: Never add to a losing or flat position.' };
  }
  return { ok: false, reason: 'Rule 4/6: Pyramiding disabled by default to prevent over-exposure.' };
}

// Rule 5: Stop-loss can NEVER be cancelled or widened against the position.
function validateStopUpdate({ position, newStop } = {}) {
  if (!position) return { ok: false, reason: 'Missing position.' };
  const s = Number(newStop);
  if (!Number.isFinite(s) || s <= 0) {
    return { ok: false, reason: 'Rule 5: Stop-loss cannot be removed or invalid.' };
  }
  const cur = Number(position.stop);
  if (Number.isFinite(cur) && cur > 0) {
    if (position.dir === 'long' && s < cur) {
      return { ok: false, reason: `Rule 5: Cannot widen long stop downward (${s} < ${cur}).` };
    }
    if (position.dir === 'short' && s > cur) {
      return { ok: false, reason: `Rule 5: Cannot widen short stop upward (${s} > ${cur}).` };
    }
  }
  return { ok: true, stop: s };
}

// Rule 3: Cut losses fast, let winners run (monotonic profit-protecting trailing stop).
function computeTrailingStop({ position, livePrice, peakPrice } = {}) {
  if (!position || !Number.isFinite(Number(livePrice))) return null;
  const entry = Number(position.entry);
  const initStop = Number(position.initialStop || position.stop);
  const curStop = Number(position.stop);
  const px = Number(livePrice);
  const peak = Number.isFinite(Number(peakPrice)) ? Number(peakPrice) : px;
  const R = Math.abs(entry - initStop);
  if (!(R > 0)) return null;

  if (position.dir === 'long') {
    const gainR = (peak - entry) / R;
    let proposed = null;
    if (gainR >= 1.2) {
      // Trail behind peak keeping at least 65% of open gain
      proposed = peak - 0.35 * (peak - entry);
    } else if (gainR >= 0.85) {
      // Lock +0.50R
      proposed = entry + 0.50 * R;
    } else if (gainR >= 0.55) {
      // Lock +0.25R
      proposed = entry + 0.25 * R;
    } else if (gainR >= 0.30) {
      // Protect winner at breakeven + small buffer so a solid green trade never turns into a full stop-out
      proposed = entry + 0.04 * R;
    }
    if (proposed != null && proposed > curStop && proposed < px) {
      const reason = gainR >= 1.2 ? `trail (+${gainR.toFixed(2)}R)` : gainR >= 0.85 ? 'lock +0.50R' : gainR >= 0.55 ? 'lock +0.25R' : 'breakeven (+0.30R)';
      return { stop: Number(proposed.toFixed(6)), reason };
    }
    return null;
  }

  // Short
  const gainR = (entry - peak) / R;
  let proposed = null;
  if (gainR >= 1.2) proposed = peak + 0.35 * (entry - peak);
  else if (gainR >= 0.85) proposed = entry - 0.50 * R;
  else if (gainR >= 0.55) proposed = entry - 0.25 * R;
  else if (gainR >= 0.30) proposed = entry - 0.04 * R;
  if (proposed != null && proposed < curStop && proposed > px) {
    return { stop: Number(proposed.toFixed(6)), reason: `trail (+${gainR.toFixed(2)}R)` };
  }
  return null;
}

// Rule 6 & Rule 10: Circuit breakers (max loss, consecutive losses, hourly/daily trade caps, cooldowns).
function checkCircuitBreakers({ state, now = Date.now(), aggression = 'medium' } = {}) {
  const st = state || {};
  const pace = paceOf(aggression);
  const reasons = [];

  if (st.paused) reasons.push('Desk is paused.');
  if (st.risk && st.risk !== 'ACTIVE') reasons.push(`Rule 10: Desk risk state is ${st.risk}.`);

  const maxLoss = num(st.maxLoss, 150);
  const sessionPnl = num(st.sessionPnl, 0);
  if (sessionPnl <= -maxLoss) {
    reasons.push(`Rule 10: Daily max loss reached (${sessionPnl.toFixed(2)} <= -${maxLoss.toFixed(2)}).`);
  }

  const cooldownUntil = num(st.cooldownUntil, 0);
  if (cooldownUntil > now) {
    const leftS = Math.ceil((cooldownUntil - now) / 1000);
    reasons.push(`Rule 6/10: Cooldown active (${leftS}s remaining).`);
  }

  const consec = num(st.consecutiveLosses, 0);
  if (consec >= HARD_CAPS.MAX_CONSECUTIVE_LOSSES && cooldownUntil > now) {
    reasons.push(`Rule 10: ${consec} consecutive losses — mental-capital pause active.`);
  }

  const tradeTimes = Array.isArray(st.tradeTimestamps) ? st.tradeTimestamps : [];
  const lastHourCount = tradeTimes.filter((t) => now - t < 3600_000).length;
  if (lastHourCount >= pace.maxTradesPerHour) {
    reasons.push(`Rule 6: Hourly trade limit reached (${lastHourCount}/${pace.maxTradesPerHour}).`);
  }
  if (num(st.trades, 0) >= pace.maxTradesPerDay) {
    reasons.push(`Rule 6: Daily trade limit reached (${st.trades}/${pace.maxTradesPerDay}).`);
  }

  const blackouts = Array.isArray(st.blackouts) ? st.blackouts : [];
  const activeBl = blackouts.find((b) => Date.parse(b.from) <= now && now < Date.parse(b.to));
  if (activeBl) {
    const severe = /\b(fomc|fed|rate|cpi|inflation|nfp|payroll|gdp|halt|emergency|crash|shock|hack)\b/i.test(String(activeBl.reason || ''));
    if (severe || pace.id === 'low') {
      reasons.push(`Rule 8/10: Macro blackout active (${activeBl.reason || 'news'}).`);
    }
  }

  return { ok: reasons.length === 0, reasons, lastHourCount, dailyTrades: num(st.trades, 0) };
}

// Master pre-trade deterministic gate: enforces ALL 10 Golden Rules before ANY order can be placed.
function validateEntry({
  candidate,
  state,
  equity = 100000,
  buyingPower = 100000,
  openPositions = [],
  analytics = null,
  bars1m = [],
  inst = null,
  now = Date.now(),
  aggression = 'medium',
  convictionMult = 1.0,
} = {}) {
  const pace = paceOf(aggression);
  const reasons = [];

  if (!candidate || !candidate.symbol) {
    return { ok: false, reasons: ['Rule 5: Missing trade candidate.'], sizing: null, rr: 0, trend: null };
  }

  const dir = candidate.dir === 'short' ? 'short' : 'long';
  const entry = num(candidate.entry);
  const stop = num(candidate.stop);
  const target = num(candidate.target);
  const rationale = String(candidate.rationale || '').trim();

  // Rule 6 & 10: Circuit breakers
  const cb = checkCircuitBreakers({ state, now, aggression });
  if (!cb.ok) reasons.push(...cb.reasons);

  // Rule 5: Plan entry, stop, target, rationale BEFORE buying
  if (!(entry > 0) || !(stop > 0) || !(target > 0)) {
    reasons.push('Rule 5: Must define valid entry, stop-loss, and profit target before opening.');
  }
  if (!rationale) {
    reasons.push('Rule 5/10: Trade rationale must be documented before entry.');
  }
  if (dir === 'long' && !(stop < entry && target > entry)) {
    reasons.push(`Rule 5: Long requires stop (${stop}) < entry (${entry}) < target (${target}).`);
  }
  if (dir === 'short' && !(target < entry && stop > entry)) {
    reasons.push(`Rule 5: Short requires target (${target}) < entry (${entry}) < stop (${stop}).`);
  }
  if (inst && inst.kind === 'crypto' && dir === 'short') {
    reasons.push('Broker constraint: Crypto on Alpaca paper is long-only.');
  }

  // Rule 3: Reward-to-risk & asset-class-aware fee hurdle (crypto pays ~0.25% taker fees; US equities are $0 commission)
  const isStock = Boolean(inst && inst.kind === 'stock');
  const riskDist = Math.abs(entry - stop);
  const rewardDist = Math.abs(target - entry);
  const rr = riskDist > 0 ? Number((rewardDist / riskDist).toFixed(2)) : 0;
  if (rr < pace.minRR) {
    reasons.push(`Rule 3/5: R:R ${rr} is below minimum ${pace.minRR}.`);
  }
  const rewardPct = entry > 0 ? (rewardDist / entry) * 100 : 0;
  const upsideFloor = isStock ? (pace.minStockUpsidePct || 0.30) : pace.minUpsidePct;
  if (rewardPct < upsideFloor) {
    reasons.push(`Rule 6: Target upside ${rewardPct.toFixed(2)}% below fee+spread floor ${upsideFloor}%.`);
  }

  // Rule 9: Diversification & concurrent exposure limits
  const open = Array.isArray(openPositions) ? openPositions : [];
  if (open.length >= HARD_CAPS.MAX_CONCURRENT_POSITIONS) {
    reasons.push(`Rule 9: Max concurrent positions reached (${open.length}/${HARD_CAPS.MAX_CONCURRENT_POSITIONS}).`);
  }
  if (open.some((p) => String(p.instrument || p.symbol || '').toUpperCase() === String(candidate.symbol).toUpperCase())) {
    reasons.push(`Rule 4/9: Already holding ${candidate.symbol} (no duplicate/averaging).`);
  }
  const openRiskUsd = open.reduce((sum, p) => {
    const q = num((p.broker && p.broker.remaining) || p.qty || 0);
    const d = Math.abs(num(p.entry) - num(p.stop));
    return sum + q * d;
  }, 0);

  // Rule 7: Trend alignment
  const trend = checkTrend({ analytics, bars1m, dir });
  if (!trend.ok) reasons.push(trend.reason);

  // Rule 8: Liquidity / volatility sanity (asset-class aware)
  const atrFloor = isStock ? (HARD_CAPS.MIN_STOCK_ATR_PCT || 0.0007) : HARD_CAPS.MIN_ATR_PCT;
  if (analytics && analytics.atr_pct != null && analytics.atr_pct < atrFloor) {
    reasons.push(`Rule 8: Market too flat/illiquid (ATR ${(analytics.atr_pct * 100).toFixed(2)}% < ${(atrFloor * 100).toFixed(2)}%).`);
  }

  // Rule 1 & 2: Position sizing from stop distance
  const sizing = sizePosition({ equity, buyingPower, entry, stop, inst, aggression, convictionMult });
  if (!sizing.ok) {
    reasons.push(sizing.reason);
  } else if (equity > 0 && (openRiskUsd + sizing.riskUsd) / equity > HARD_CAPS.MAX_TOTAL_RISK_PCT) {
    reasons.push(`Rule 9: Total portfolio open risk would exceed ${(HARD_CAPS.MAX_TOTAL_RISK_PCT * 100).toFixed(1)}%.`);
  }

  return {
    ok: reasons.length === 0,
    reasons,
    sizing,
    rr,
    trend,
    pace: pace.id,
  };
}

// Rule 10: Structured trade journal record for postmortem & Meta-Agent self-improvement.
function formatJournalRecord({ position, exitPrice, exitReason, feesUsd = 0, now = Date.now() } = {}) {
  const p = position || {};
  const entry = num(p.entry);
  const stop = num(p.initialStop || p.stop);
  const target = num(p.target);
  const exit = num(exitPrice, entry);
  const qty = num((p.broker && p.broker.total_filled_qty) || (p.broker && p.broker.filled_qty) || p.qty || 0);
  const riskPerUnit = Math.abs(entry - stop);
  const plannedRiskUsd = Number((riskPerUnit * qty).toFixed(2));
  const rawPnl = (p.dir === 'short' ? (entry - exit) : (exit - entry)) * qty;
  const fees = num(feesUsd, 0);
  const realizedPnlUsd = Number((rawPnl - fees).toFixed(2));
  const realizedR = plannedRiskUsd > 0 ? Number((realizedPnlUsd / plannedRiskUsd).toFixed(2)) : 0;
  const openedAt = p.opened_at ? Date.parse(p.opened_at) : now;
  const holdSec = Math.max(0, Math.round((now - openedAt) / 1000));
  const outcome = realizedPnlUsd > 0.05 ? 'win' : realizedPnlUsd < -0.05 ? 'loss' : 'breakeven';

  return {
    id: p.id || `tr_${now}`,
    ts: new Date(now).toISOString(),
    symbol: p.instrument || p.symbol || 'UNKNOWN',
    dir: p.dir || 'long',
    mode: p.mode || 'paper',
    entry,
    stop,
    target,
    exit,
    qty,
    plannedRiskUsd,
    realizedPnlUsd,
    realizedR,
    feesUsd: Number(fees.toFixed(2)),
    holdSec,
    rationale: String(p.reason || p.rationale || '').slice(0, 240),
    exitReason: String(exitReason || p.exit_reason || '').slice(0, 120),
    outcome,
  };
}

module.exports = {
  PACE_LIMITS,
  HARD_CAPS,
  paceOf,
  sizePosition,
  checkTrend,
  canAddPosition,
  validateStopUpdate,
  computeTrailingStop,
  checkCircuitBreakers,
  validateEntry,
  formatJournalRecord,
};
