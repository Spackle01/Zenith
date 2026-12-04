'use strict';
// JEV System-1 Decision Engine (TypeSafe /v1/systemone via app/decision.cjs).
// Native decision-model contract:
//   - Compact structured JSON state (returnsBps, recentMids, EMA20/VWAP trend, ATR)
//   - Typed `choice` & `noul` questions returning calibrated probabilities (RLCD)
//   - Strictly aligned with the 10 Golden Rules (trend-following, cut losses fast, let winners run, NEVER add to losers)
//   - Hard risk constraints are enforced deterministically in desk/risk.cjs.

const risk = require('./risk.cjs');

const pct = (n) => `${Math.round((Number(n) || 0) * 100)}%`;
const noulOf = (ans, k, fb = 0.5) => (ans && ans[k] && typeof ans[k].noul === 'number' ? ans[k].noul : fb);
const choiceOf = (ans, k, fb = '') => (ans && ans[k] && typeof ans[k].choice === 'string' ? ans[k].choice : fb);
const probOf = (ans, k, option, fb = 0.5) => {
  const v = ans && ans[k];
  if (!v) return fb;
  if (v.probabilities && typeof v.probabilities[option] === 'number') return v.probabilities[option];
  if (typeof v.choice === 'string') return v.choice === option ? 0.65 : 0.35;
  return fb;
};

// Compact basis-point returns + sampled mid-price tape (high-signal, minimal tokens for JEV System-1)
function compactTape(bars1m, livePrice) {
  const list = Array.isArray(bars1m) ? bars1m : [];
  if (!list.length) return { returnsBps: { last1m: 0, last5m: 0, last15m: 0, last30m: 0 }, recentMids: '' };
  const px = Number.isFinite(livePrice) ? livePrice : list[list.length - 1].c;
  const retBps = (lb) => {
    const ref = list[Math.max(0, list.length - 1 - lb)];
    return ref && ref.c ? Math.round(((px - ref.c) / ref.c) * 10000) : 0;
  };
  const tail = list.slice(-20);
  const step = Math.max(1, Math.floor(tail.length / 12));
  const sampled = [];
  for (let i = 0; i < tail.length; i += step) sampled.push(Number(tail[i].c.toFixed(5)));
  const lastPx = Number(px.toFixed(5));
  if (sampled[sampled.length - 1] !== lastPx) sampled.push(lastPx);
  return {
    returnsBps: { last1m: retBps(1), last5m: retBps(5), last15m: retBps(15) },
    recentMids: sampled.slice(-14).join(' '),
  };
}

function rangeMetrics(bars1m, livePrice) {
  const list = Array.isArray(bars1m) ? bars1m : [];
  if (!list.length) return { low: livePrice, high: livePrice, range_pos_pct: 50 };
  const low = Math.min(...list.map((b) => b.l));
  const high = Math.max(...list.map((b) => b.h));
  const span = Math.max(high - low, 1e-9);
  return { low, high, range_pos_pct: Math.max(0, Math.min(100, Math.round(((livePrice - low) / span) * 100))) };
}

const AGGRESSION_PRESETS = risk.PACE_LIMITS;
const presetOf = risk.paceOf;

function defaultAsk(input) {
  return require('../../../decision.cjs').ask(input);
}

function defaultConnected() {
  try { return require('../../../decision.cjs').status().connected === true; }
  catch (e) { return false; }
}

const MAX_JEV_ENTRY_CHARS = 8800;
const MAX_JEV_TRIAGE_CHARS = 8200;

function trimLadder(ladder, maxLines = 10) {
  if (!ladder || typeof ladder !== 'string') return null;
  const lines = ladder.split('\n').filter(Boolean);
  if (lines.length <= maxLines) return ladder;
  // Always keep >>> BUY/SELL HERE NOW <<< and immediate neighbors + highs/lows
  const curIdx = lines.findIndex((l) => l.includes('>>>'));
  const kept = new Set([0, lines.length - 1]);
  if (curIdx >= 0) {
    for (let i = Math.max(0, curIdx - 3); i <= Math.min(lines.length - 1, curIdx + 3); i++) kept.add(i);
  }
  for (let i = 0; i < lines.length && kept.size < maxLines; i++) kept.add(i);
  return [...kept].sort((a, b) => a - b).map((i) => lines[i]).join('\n');
}

// Guarantees every JEV System-1 call has a lean, compacted context window (never bloated!).
function compactJevPayload(payload, maxChars = MAX_JEV_ENTRY_CHARS) {
  let json = JSON.stringify(payload);
  if (json.length <= maxChars) return { state: json, chars: json.length, compacted: false };
  const clone = JSON.parse(json);
  if (Array.isArray(clone.instruments)) {
    for (const c of clone.instruments) {
      if (c.lead_corridor && c.lead_corridor.note) c.lead_corridor.note = String(c.lead_corridor.note).slice(0, 70);
      if (c.buy_placement_ladder) c.buy_placement_ladder = trimLadder(c.buy_placement_ladder, 8);
    }
    json = JSON.stringify(clone);
    if (json.length > maxChars) {
      for (const c of clone.instruments) {
        if (c.lead_corridor) delete c.lead_corridor.note;
        if (c.buy_placement_ladder) c.buy_placement_ladder = trimLadder(c.buy_placement_ladder, 6);
        delete c.graph_24h;
      }
      json = JSON.stringify(clone);
    }
    if (json.length > maxChars) {
      for (const c of clone.instruments) {
        delete c.graph_4h;
      }
      json = JSON.stringify(clone);
    }
  } else {
    if (clone.sell_placement_ladder) clone.sell_placement_ladder = trimLadder(clone.sell_placement_ladder, 7);
    delete clone.graph_24h;
    json = JSON.stringify(clone);
  }
  return { state: json.slice(0, maxChars), chars: Math.min(json.length, maxChars), compacted: true };
}

function createJev({ ask = defaultAsk, connected = defaultConnected } = {}) {
  const isReady = () => !!connected();
  const ctxStats = { calls: 0, lastStateChars: 0, maxStateChars: 0, compactions: 0, lastCompactedAt: 0 };
  const recordPayload = (chars, compacted) => {
    ctxStats.calls += 1;
    ctxStats.lastStateChars = chars;
    if (chars > ctxStats.maxStateChars) ctxStats.maxStateChars = chars;
    if (compacted) { ctxStats.compactions += 1; ctxStats.lastCompactedAt = Date.now(); }
  };

  // 1) Multi-asset trend, volatility & macro triage (~200-800ms) — REAL US MARKETS ONLY (no crypto)
  async function triage({ scan, calendar, headlines, goal, maxLoss, sessionPnl, stalledSymbols = [], aggression = 'medium' }) {
    const rows = (scan && Array.isArray(scan.instruments) ? scan.instruments : [])
      .filter((r) => r.ok && !String(r.symbol || '').includes('/') && r.kind !== 'crypto');
    const syms = rows.map((r) => r.symbol);
    if (!syms.length) return { ok: false, error: 'No valid US stock instruments for JEV triage.' };

    const stalledSet = new Set((Array.isArray(stalledSymbols) ? stalledSymbols : []).map((s) => String(s || '').toUpperCase()));
    const compactRows = rows.map((r) => {
      const atrPct = r.analytics && Number.isFinite(r.analytics.atr_pct) ? Number((r.analytics.atr_pct * 100).toFixed(2)) : 0.4;
      const isStock = r.kind === 'stock';
      const atrFloor = isStock ? 0.08 : 0.16;
      return {
        symbol: r.symbol,
        kind: r.kind || (r.symbol.includes('/') ? 'crypto' : 'stock'),
        can_short: Boolean(r.can_short),
        price: r.price,
        chg_1h_pct: Number(r.change_1h_pct || 0),
        chg_4h_pct: Number(r.change_4h_pct || 0),
        trend_1h: r.trend_1h,
        trend_4h: r.trend_4h,
        rsi_15m: r.rsi_15m,
        atr_pct: atrPct,
        liquid_enough: atrPct >= atrFloor,
        trend: r.analytics ? r.analytics.trend : 'range',
        vs_ema20_pct: r.analytics && r.analytics.averages ? Number((((r.price - r.analytics.averages.ema_20_5m) / Math.max(r.analytics.averages.ema_20_5m, 1e-9)) * 100).toFixed(2)) : 0,
        pos_30m_pct: r.analytics && r.analytics.ranges ? r.analytics.ranges.pos_30m_pct : 50,
        pos_4h_pct: r.analytics && r.analytics.ranges ? r.analytics.ranges.pos_4h_pct : 50,
        stalled: stalledSet.has(String(r.symbol).toUpperCase()),
      };
    });

    const packed = compactJevPayload({
      rule: 'LONG-ONLY DEEP-DIP ANTICIPATION: Pick the cleanest high-liquidity assets currently sitting in DEEP PULLBACK / SUPPORT RETEST zones (pos_30m_pct 10-48%, pos_4h_pct 15-60%) that have solid atr_pct (liquid_enough:true) and strong rebound potential BEFORE the next leg up. AVOID stretched highs (pos_30m_pct >= 65% or pos_4h_pct >= 75%), flat low-ATR ranges, and stalled:true symbols.',
      aggression,
      goal_usd: goal,
      max_loss_usd: maxLoss,
      session_pnl_usd: sessionPnl,
      instruments: compactRows,
      calendar: (calendar && calendar.events ? calendar.events : []).slice(0, 4),
      headlines: (headlines && headlines.headlines ? headlines.headlines : []).slice(0, 4),
    }, MAX_JEV_TRIAGE_CHARS);
    recordPayload(packed.chars, packed.compacted);

    const instOptions = [...syms, 'none'];
    const questions = [
      {
        name: 'news_risk',
        type: 'choice',
        instructions: 'Classify current macro/news shock risk.',
        options: ['low', 'medium', 'high'],
        descriptions: {
          low: 'Normal conditions; no active Tier-1 shock or halt.',
          medium: 'Notable event nearby; trade selectively.',
          high: 'Active macro shock, crash, exchange halt, or emergency headline.',
        },
      },
      {
        name: 'need_blackout',
        type: 'noul',
        instructions: 'Should new trades be halted right now due to an active Tier-1 macro shock or emergency?',
        criteria: { true: 'Active emergency/shock right now.', false: 'Safe to trade normally.' },
      },
      {
        name: 'market_regime',
        type: 'choice',
        instructions: 'Dominant short-term market regime across scanned assets.',
        options: ['trending_up', 'trending_down', 'range', 'choppy'],
      },
      {
        name: 'best_instrument',
        type: 'choice',
        instructions: 'Pick the #1 cleanest high-liquidity UPTREND or healthy pullback LONG setup (NOT stalled:true, NOT downtrend, NOT flat low-ATR).',
        options: instOptions,
      },
      {
        name: 'second_instrument',
        type: 'choice',
        instructions: 'Pick the #2 cleanest UPTREND LONG setup (different from #1, NOT stalled:true).',
        options: instOptions,
      },
      {
        name: 'third_instrument',
        type: 'choice',
        instructions: 'Pick the #3 cleanest UPTREND LONG setup (different from #1 and #2, NOT stalled:true).',
        options: instOptions,
      },
      {
        name: 'fourth_instrument',
        type: 'choice',
        instructions: 'Pick the #4 cleanest high-beta US stock/ETF dip setup (different from #1-#3, e.g. NVDA, AMD, TSLA, META, PLTR).',
        options: instOptions,
      },
    ];

    const r = await ask({ state: packed.state, questions });
    if (!r || !r.ok) return { ok: false, error: (r && r.error) || 'JEV triage failed' };
    const a = r.answers || {};

    // Deterministic LONG-ONLY dip-anticipation scorer: favor deep pullback/support-retest zones with real ATR movement, penalize stretched highs!
    const tradeScore = (row) => {
      let s = 0;
      if (!row.liquid_enough) s -= 6;
      if (row.stalled) s -= 5;
      if (row.trend === 'up') s += 2.6;
      else if (row.trend === 'range') s += 2.0;
      else s -= 0.8; // mild penalty only; deep oversold dips below EMA can still rebound strongly
      // Favor real movement (ATR% 0.35%..1.2%) over sleepy ETFs
      s += Math.min(2.4, row.atr_pct * 2.6);
      // Strongly favor LOWER pullback / deep-dip value zones (10%-45%) before the bounce up!
      if (row.pos_30m_pct >= 10 && row.pos_30m_pct <= 45) s += 3.0;
      else if (row.pos_30m_pct < 10) s += 1.4;
      else if (row.pos_30m_pct >= 65) s -= 3.2; // strongly penalize buying late near highs!
      if (row.pos_4h_pct >= 15 && row.pos_4h_pct <= 55) s += 1.6;
      else if (row.pos_4h_pct >= 75) s -= 2.2;
      if (row.rsi_15m != null && row.rsi_15m <= 42) s += 1.2;
      if (row.rsi_15m != null && row.rsi_15m >= 68) s -= 2.0;
      return s;
    };

    const rowMap = new Map(compactRows.map((x) => [x.symbol, x]));
    const selected = [];
    for (const k of ['best_instrument', 'second_instrument', 'third_instrument', 'fourth_instrument']) {
      const pick = choiceOf(a, k, 'none');
      const row = rowMap.get(pick);
      if (pick && pick !== 'none' && row && !selected.includes(pick) && !row.stalled && row.liquid_enough) {
        selected.push(pick);
      }
    }

    // Guarantee up to 4 real US market instruments (stocks/ETFs only)
    const wantCount = Math.min(4, syms.length);
    const ranked = compactRows.slice().sort((x, y) => tradeScore(y) - tradeScore(x));
    for (const row of ranked) {
      if (selected.length >= wantCount) break;
      if (!selected.includes(row.symbol)) selected.push(row.symbol);
    }

    const newsRisk = choiceOf(a, 'news_risk', 'low');
    const needBlackout = noulOf(a, 'need_blackout', 0);
    const marketRegime = choiceOf(a, 'market_regime', 'range');
    const md = [
      `# JEV Triage — ${selected.join(', ')}`,
      `**Model:** \`${r.model || 'jev'}\` · **Latency:** ${r.ms}ms · **Context:** ${packed.chars} chars · **News:** ${newsRisk.toUpperCase()} · **Regime:** ${marketRegime}`,
      ...selected.map((s, i) => {
        const row = rowMap.get(s);
        return `${i + 1}. **${s}** (${row ? row.kind : ''}) @ ${row ? row.price : '—'} (trend: ${row ? row.trend : '—'}, 1h: ${row ? row.chg_1h_pct : '—'}%, ATR: ${row ? row.atr_pct : '—'}%, RSI: ${row ? row.rsi_15m : '—'})`;
      }),
    ].join('\n');

    return {
      ok: true,
      ms: r.ms,
      model: r.model,
      stateChars: packed.chars,
      newsRisk,
      needBlackout: needBlackout >= 0.78,
      blackoutProb: needBlackout,
      marketRegime,
      tradeableProb: marketRegime === 'trending_up' || marketRegime === 'trending_down' ? 0.8 : 0.65,
      selectedInstruments: selected,
      md,
      raw: a,
    };
  }

  // 2) Direct Entry Decision (~200ms) — Whole-Graph Vision (4h/45m sparklines + Placement Ladder)
  //    + Two-Way Trend Following (LONG on uptrends; SHORT on US equities in clean downtrends)
  //    + Compacted JEV context window & anti-buying-high / anti-shorting-low guards!
  async function decideEntry({ instruments1m, goal, maxLoss, sessionPnl, aggression = 'medium' }) {
    const active = (Array.isArray(instruments1m) ? instruments1m : [])
      .filter((x) => x && x.symbol && !String(x.symbol).includes('/') && Array.isArray(x.bars1m) && x.bars1m.length)
      .slice(0, 4);
    if (!active.length) return { ok: false, error: 'No live US stock 1m instruments for JEV decideEntry' };
    const pace = presetOf(aggression);
    const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_');

    // Strict anti-buying-high caps: ONLY buy deep/lower-half dips right before reversal up — NEVER chase upper-half rallies!
    const buyCaps = pace.id === 'low'
      ? { maxPos45m: 38, maxPos1h: 42, minAsym: 1.50, minPlace: 0.56 }
      : pace.id === 'high'
        ? { maxPos45m: 54, maxPos1h: 58, minAsym: 1.05, minPlace: 0.45 }
        : { maxPos45m: 46, maxPos1h: 50, minAsym: 1.25, minPlace: 0.50 };

    const compact = active.map((x) => {
      const rm = rangeMetrics(x.bars1m, x.livePrice);
      const tape = compactTape(x.bars1m, x.livePrice);
      const an = x.analytics || null;
      const nm = x.normal || null;
      const gv = x.graphVision || null;
      const st = x.steering || null;
      const pat = gv && gv.pattern ? gv.pattern : null;
      const lastBar = x.bars1m[x.bars1m.length - 1];
      return {
        symbol: x.symbol,
        live_price: x.livePrice,
        last_1m_green: lastBar ? lastBar.c >= lastBar.o : true,
        valuation: nm ? nm.valuation : 'FAIR_MID',
        zscore_24h: nm ? nm.zscore_24h : 0,
        sma_20_1m: an && an.averages ? an.averages.sma_20_1m : null,
        ema_20_5m: an && an.averages ? an.averages.ema_20_5m : null,
        pos_30m_pct: an && an.ranges ? an.ranges.pos_30m_pct : rm.range_pos_pct,
        pos_45m_pct: gv ? gv.pos_45m_pct : rm.range_pos_pct,
        pos_1h_pct: gv ? gv.pos_1h_pct : (an && an.ranges ? an.ranges.pos_1h_pct : rm.range_pos_pct),
        pos_4h_pct: gv ? gv.pos_4h_pct : (an && an.ranges ? an.ranges.pos_4h_pct : rm.range_pos_pct),
        pos_24h_pct: gv ? gv.pos_24h_pct : (nm ? nm.pct_24h : 50),
        upside_to_high_pct: an && an.spikes ? an.spikes.upside_to_high_pct : 0.8,
        asymmetry_ratio: gv ? gv.asymmetry_ratio : 1.2,
        whole_graph_shape: gv ? gv.shape : null,
        cycle_phase: pat ? pat.cycle_phase : null,
        recent_swings: pat ? pat.recent_swings : null,
        last_spike_high: pat ? pat.last_spike_high : null,
        mins_since_spike: pat ? pat.mins_since_spike : null,
        drop_from_spike_pct: pat ? pat.drop_from_spike_pct : null,
        avg_bounce_pct: pat ? pat.avg_bounce_pct : null,
        support_touches: pat ? pat.support_touches : 0,
        bottom_signals: pat ? pat.bottom_signals : [],
        graph_24h: gv ? gv.graph_24h : null,
        graph_4h: gv ? gv.graph_4h : null,
        graph_45m: gv ? gv.graph_45m : null,
        buy_placement_ladder: gv ? trimLadder(gv.placement_ladder, 8) : null,
        lead_corridor: st ? {
          posture: st.posture,
          buy_zone_lo: st.buy_zone_lo || null,
          buy_zone_hi: st.buy_zone_hi || null,
          avoid_above: st.avoid_above || null,
          support: st.support || null,
          sell_zone: st.sell_zone || null,
          note: String(st.note || '').slice(0, 90),
        } : null,
        returnsBps: tape.returnsBps,
        recentMids: tape.recentMids,
      };
    });

    const packed = compactJevPayload({
      mode: pace.label,
      goal: 'WHOLE-PICTURE DEEP-DIP ANTICIPATION: Study the FULL 24h, 4h, and 45m curves (graph_24h, graph_4h, graph_45m), repeating spike/dip swing patterns (recent_swings, last_spike_high, mins_since_spike, drop_from_spike_pct, avg_bounce_pct, support_touches), bottom turnaround cues (bottom_signals), and buy_placement_ladder. ONLY buy at DEEP LOW points (lower 10-48% of range) showing stabilization/reversal signs RIGHT BEFORE price bounces back up. NEVER buy high, late after a spike, or during an active unstabilized freefall.',
      instruments: compact,
    }, MAX_JEV_ENTRY_CHARS);
    recordPayload(packed.chars, packed.compacted);

    const questions = [];
    for (const c of compact) {
      questions.push({
        name: `place_${slug(c.symbol)}`,
        type: 'choice',
        instructions: `Inspect ${c.symbol}'s WHOLE picture (graph_24h, graph_4h, graph_45m, recent_swings, last_spike_high, drop_from_spike_pct, support_touches, bottom_signals, buy_placement_ladder). Is ${c.live_price} a DEEP DIP / SUPPORT FLOOR ready to bounce BEFORE the next leg up?`,
        options: ['deep_dip_ready', 'too_high_or_falling'],
        descriptions: {
          deep_dip_ready: 'Price has dropped cleanly from its last spike into a low/support value zone (lower half of range, high upside room) AND shows stabilization or turnaround cues (lower wick, higher low, green bar, or proven floor touches) right before turning up.',
          too_high_or_falling: 'Price is too high / late after a rally (upper half or near spike high) OR still dropping vertically with no floor/turnaround yet.',
        },
      });
      questions.push({
        name: `dir_${slug(c.symbol)}`,
        type: 'choice',
        instructions: `Looking at ${c.symbol}'s repeating swing rhythm (recent_swings, avg_bounce_pct), support_touches, bottom_signals, returnsBps, and recentMids, is ${c.symbol} poised to bounce HIGHER from ${c.live_price} over the next 10-25 minutes?`,
        options: ['higher', 'lower'],
        descriptions: {
          higher: `${c.symbol} has reached a low support/dip zone where prior waves bounced and is now stabilizing to reverse higher.`,
          lower: `${c.symbol} is overextended near a peak or still sliding with heavy selling pressure and likely to trade lower.`,
        },
      });
    }

    const r = await ask({ state: packed.state, questions });
    if (!r || !r.ok) return { ok: false, error: (r && r.error) || 'JEV decideEntry failed' };
    const a = r.answers || {};

    const scored = compact.map((c) => {
      const upProb = probOf(a, `dir_${slug(c.symbol)}`, 'higher', 0.5);
      const downProb = probOf(a, `dir_${slug(c.symbol)}`, 'lower', 1 - upProb);
      const placeProb = probOf(a, `place_${slug(c.symbol)}`, 'deep_dip_ready', 0.5);
      const src = active.find((x) => x.symbol === c.symbol);
      const st = src && src.steering ? src.steering : null;
      const longTrend = risk.checkTrend({ analytics: src && src.analytics, bars1m: src && src.bars1m, dir: 'long' });

      // --- STRICT DEEP-DIP LONG EVALUATION ---
      const aboveLeadCeiling = Boolean(st && Number(st.avoid_above) > 0 && c.live_price > Number(st.avoid_above));
      const inLeadBuyZone = Boolean(st && Number(st.buy_zone_lo) > 0 && Number(st.buy_zone_hi) > 0
        && c.live_price >= Number(st.buy_zone_lo) * 0.997 && c.live_price <= Number(st.buy_zone_hi) * 1.003);
      const buyingHigh = c.pos_45m_pct > buyCaps.maxPos45m
        || c.pos_1h_pct > buyCaps.maxPos1h
        || c.pos_30m_pct > pace.maxPos30m
        || c.cycle_phase === 'EXTENDED_HIGH'
        || (c.valuation === 'PREMIUM_HIGH' && c.pos_4h_pct >= 68);
      const freefalling = c.cycle_phase === 'FREEFALL_DROP';
      const badAsym = (c.asymmetry_ratio != null) && c.asymmetry_ratio < buyCaps.minAsym;
      const upsideFloor = (src && src.canShort) ? (pace.minStockUpsidePct || 0.30) : pace.minUpsidePct;
      const enoughRoom = (c.upside_to_high_pct || 0) >= upsideFloor || (c.avg_bounce_pct || 0) >= upsideFloor;

      const hasBottomCues = Array.isArray(c.bottom_signals) && c.bottom_signals.length > 0;
      const isDeepTurnaround = (c.cycle_phase === 'DEEP_DIP_TURNING_UP' || c.cycle_phase === 'SUPPORT_RETEST_BASE' || longTrend.state === 'DEEP_DIP_REVERSAL') && (hasBottomCues || c.last_1m_green);
      // Require turnaround confirmation when buying deep dips so we catch the turn BEFORE the rally without catching a falling knife!
      const turnaroundReady = c.last_1m_green || hasBottomCues || (c.returnsBps && c.returnsBps.last1m >= 0);
      // When price is at a verified deep dip with turnaround cues & strong placement, lower upProb hurdle slightly so JEV acts BEFORE the move already ran away!
      const effMinUp = (isDeepTurnaround && placeProb >= 0.62)
        ? Math.max(0.45, pace.minUpProb - 0.06)
        : (placeProb >= 0.70 && turnaroundReady)
          ? Math.max(0.47, pace.minUpProb - 0.04)
          : pace.minUpProb;

      const longEligible = longTrend.ok
        && !aboveLeadCeiling
        && !buyingHigh
        && !freefalling
        && !badAsym
        && enoughRoom
        && turnaroundReady
        && placeProb >= buyCaps.minPlace
        && upProb >= effMinUp;

      const chosenDir = 'long';
      const eligible = longEligible;
      const dirProb = upProb;
      const blockReason = !longTrend.ok ? longTrend.state
        : freefalling ? 'FREEFALL_WAIT_BASE'
        : aboveLeadCeiling ? 'ABOVE_CEILING'
        : buyingHigh ? `TOO_HIGH(45m:${c.pos_45m_pct}%/1h:${c.pos_1h_pct}%)`
        : badAsym ? `POOR_ASYM(${c.asymmetry_ratio}x)`
        : !turnaroundReady ? 'WAIT_TURNAROUND'
        : !enoughRoom ? `LOW_UPSIDE(${c.upside_to_high_pct}%)`
        : placeProb < buyCaps.minPlace ? `WEAK_DIP(${pct(placeProb)})`
        : (c.cycle_phase || longTrend.state);

      // Score DEEPER, turning-up setups HIGHEST (opposite of chasing rallies!)
      const depthBonus = Math.max(0, (50 - c.pos_45m_pct) / 50) * 0.14;
      const patternBonus = (isDeepTurnaround ? 0.10 : 0)
        + (c.valuation === 'DISCOUNT_LOW' ? 0.06 : 0)
        + ((c.support_touches || 0) >= 2 ? 0.05 : 0)
        + (inLeadBuyZone ? 0.07 : 0);
      const edge = (upProb * 0.50 + placeProb * 0.50)
        + depthBonus
        + patternBonus
        - (buyingHigh || aboveLeadCeiling || badAsym || freefalling ? 0.5 : 0);

      const sigTag = `${blockReason} 45m:${c.pos_45m_pct}% dip:${pct(placeProb)}`;
      return { c, dir: chosenDir, upProb, downProb, dirProb, placeProb, trendCheck: longTrend, eligible, edge, sigTag };
    });

    scored.sort((x, y) => {
      if (x.eligible !== y.eligible) return x.eligible ? -1 : 1;
      return y.edge - x.edge;
    });
    const winner = scored.find((s) => s.eligible) || null;
    const top = scored[0] || null;
    const shouldBuy = !!winner;
    const symbol = winner ? winner.c.symbol : null;
    const dir = winner ? winner.dir : 'long';
    const conviction = winner
      ? Number((winner.dir === 'short' ? winner.downProb : ((winner.upProb * 0.65) + (winner.placeProb * 0.35))).toFixed(3))
      : (top ? top.upProb : 0.5);
    const sizeMultiplier = !shouldBuy ? 0 : conviction >= 0.72 ? 1.2 : conviction >= 0.60 ? 1.0 : 0.8;
    const boardStr = scored.map((s) => `${s.c.symbol} up:${pct(s.upProb)} (${s.sigTag})`).join(' | ');
    const verb = dir === 'short' ? 'SHORT' : 'BUY';
    const summary = shouldBuy
      ? `${verb} ${symbol} ${dir === 'short' ? `dn:${pct(winner.downProb)}` : `up:${pct(winner.upProb)} spot:${pct(winner.placeProb)}`} (${winner.sigTag} · ${sizeMultiplier}x)`
      : `WAIT (${boardStr})`;

    return {
      ok: true,
      ms: r.ms,
      model: r.model,
      stateChars: packed.chars,
      compacted: packed.compacted,
      action: shouldBuy ? `${dir === 'short' ? 'short' : 'buy'}_${slug(symbol)}` : 'wait',
      symbol,
      dir,
      conviction,
      sizeMultiplier,
      shouldBuy,
      scored: scored.map((s) => ({ symbol: s.c.symbol, dir: s.dir, upProb: s.upProb, downProb: s.downProb, placeProb: s.placeProb, sigTag: s.sigTag, eligible: s.eligible })),
      summary,
      md: shouldBuy ? `# JEV Entry — ${verb} ${symbol}\n- Direction: **${dir.toUpperCase()}** · P(dir): **${pct(winner.dirProb)}** · Graph Placement: **${pct(winner.placeProb)}** (${winner.sigTag})\n- Size multiplier: ${sizeMultiplier}x\n\n\`\`\`\n${winner.c.buy_placement_ladder || ''}\n\`\`\`` : '',
      raw: a,
    };
  }

  // 3) Open-Position Management (~200ms) — Whole-Graph Sell Vision so JEV sells near peaks and NEVER panic-sells bottoms!
  async function managePosition({ position, bars1m, livePrice, peakPrice, peakPnl, unrealizedPnl, unrealizedR, analytics, graphVision = null }) {
    const list = Array.isArray(bars1m) ? bars1m : [];
    const tape = compactTape(list, livePrice);
    const rm = rangeMetrics(list, livePrice);
    const lastBar = list.length ? list[list.length - 1] : null;
    const prevBar = list.length >= 2 ? list[list.length - 2] : null;
    const lastRange = lastBar ? Math.max(lastBar.h - lastBar.l, 1e-9) : 1;
    const lastCandle = lastBar ? {
      dir: lastBar.c >= lastBar.o ? 'green' : 'red',
      upper_wick_pct: Math.round(((lastBar.h - Math.max(lastBar.o, lastBar.c)) / lastRange) * 100),
      body_pct: Math.round((Math.abs(lastBar.c - lastBar.o) / lastRange) * 100),
      lower_high: prevBar ? lastBar.h < prevBar.h : false,
    } : null;
    const entry = Number(position.entry);
    const peak = Number.isFinite(Number(peakPrice)) ? Number(peakPrice) : livePrice;
    const maxGain = position.dir === 'long' ? Math.max(0, peak - entry) : Math.max(0, entry - peak);
    const curGain = position.dir === 'long' ? (livePrice - entry) : (entry - livePrice);
    const pullbackFromPeakPct = maxGain > 1e-9 ? Math.max(0, Math.min(100, Math.round(((maxGain - curGain) / maxGain) * 100))) : 0;

    const packed = compactJevPayload({
      rule: 'Rule 3 & 5: Inspect sell_placement_ladder, graph_45m, and graph_4h before acting. NEVER panic-sell at the wrong extreme of a normal 45m pullback while still safely inside OUR_STOP. Let winners run on clean trend pushes, then TAKE PROFIT when in green and stalling/rolling over from peak.',
      instrument: position.instrument,
      dir: position.dir,
      entry,
      stop: position.stop,
      target: position.target,
      live_price: livePrice,
      peak_price: peak,
      unrealized_pnl_usd: unrealizedPnl,
      peak_pnl_usd: peakPnl ?? unrealizedPnl,
      unrealized_r: unrealizedR,
      pullback_from_peak_pct: pullbackFromPeakPct,
      range_45m_pos_pct: graphVision ? graphVision.pos_45m_pct : rm.range_pos_pct,
      whole_graph_shape: graphVision ? graphVision.shape : null,
      graph_4h: graphVision ? graphVision.graph_4h : null,
      graph_45m: graphVision ? graphVision.graph_45m : null,
      sell_placement_ladder: graphVision ? trimLadder(graphVision.placement_ladder, 9) : null,
      last_1m_candle: lastCandle,
      returnsBps: tape.returnsBps,
      recentMids: tape.recentMids,
    }, MAX_JEV_ENTRY_CHARS);
    recordPayload(packed.chars, packed.compacted);

    const questions = [
      {
        name: 'direction',
        type: 'choice',
        instructions: `Will ${position.instrument} be higher or lower than ${livePrice} over the next 3-10 minutes? Look closely at returnsBps, last_1m_candle, range_45m_pos_pct, and pullback_from_peak_pct.`,
        options: ['higher', 'lower'],
      },
      {
        name: 'lock_profit_now',
        type: 'noul',
        instructions: `When unrealized_pnl_usd is green on this ${position.dir.toUpperCase()} position: is the move stalling at resistance/support or rolling back from peak_price so we should CLOSE NOW to lock in this profit?`,
        criteria: { true: 'Green profit and momentum is stalling or rolling back from peak — bank the profit now!', false: 'Still pushing cleanly in our favor, or not in profit yet.' },
      },
      {
        name: 'reversal_imminent',
        type: 'noul',
        instructions: `Is price breaking sharply AGAINST our ${position.dir.toUpperCase()} position with high risk of hitting stop?`,
        criteria: { true: 'Sharp reversal against our position — cut loss fast.', false: 'Normal noise or healthy trend.' },
      },
      {
        name: 'action',
        type: 'choice',
        instructions: 'Choose the best Golden-Rules position management action right now (never add to losers).',
        options: ['hold', 'trail_stop', 'take_profit', 'cut_loss'],
        descriptions: {
          hold: 'Active momentum still moving in our favor — let the winner run.',
          trail_stop: 'In profit and trending — tighten stop behind price.',
          take_profit: 'In green profit and stalling/peaking/rolling over — close now to bank the gain!',
          cut_loss: 'Thesis broken sharply against us — cut loss fast.',
        },
      },
    ];

    const r = await ask({ state: packed.state, questions });
    if (!r || !r.ok) return { ok: false, error: (r && r.error) || 'JEV managePosition failed' };
    const a = r.answers || {};
    const upProb = probOf(a, 'direction', 'higher', 0.5);
    const downProb = probOf(a, 'direction', 'lower', 1 - upProb);
    const lock = noulOf(a, 'lock_profit_now', 0.2);
    const rev = noulOf(a, 'reversal_imminent', 0.2);
    const action = choiceOf(a, 'action', 'hold');
    return {
      ok: true,
      ms: r.ms,
      model: r.model,
      stateChars: packed.chars,
      compacted: packed.compacted,
      action,
      upProb,
      downProb,
      lock,
      rev,
      fade: lock,
      lastCandle,
      rangePosPct: graphVision ? graphVision.pos_45m_pct : rm.range_pos_pct,
      pullbackFromPeakPct,
      raw: a,
    };
  }

  // Lightweight compatibility wrappers for legacy callers in runner.cjs
  async function headlineGuard({ headline, openPosition }) {
    const r = await ask({
      state: JSON.stringify({ headline, open_position: openPosition || null }),
      questions: [
        { name: 'shock', type: 'noul', instructions: 'Is this breaking headline a Tier-1 market shock or halt requiring immediate blackout?' },
        { name: 'action', type: 'choice', instructions: 'Action for this headline.', options: ['ignore', 'blackout', 'close_now'] },
      ],
    });
    if (!r || !r.ok) return { ok: false, error: (r && r.error) || 'JEV headlineGuard failed' };
    const a = r.answers || {};
    return { ok: true, ms: r.ms, model: r.model, shockProb: noulOf(a, 'shock', 0), action: choiceOf(a, 'action', 'ignore'), raw: a };
  }

  async function gate({ proposal, scanRow, rr }) {
    const r = await ask({
      state: JSON.stringify({ proposal, live_market: scanRow || null, computed_rr: rr }),
      questions: [
        { name: 'take_trade', type: 'noul', instructions: 'Does this setup align with the trend, clean R:R (>= 1.5), and logical stop distance?' },
      ],
    });
    if (!r || !r.ok) return { ok: false, error: (r && r.error) || 'JEV gate failed' };
    const conv = noulOf(r.answers, 'take_trade', 0.5);
    const verdict = conv >= 0.58 ? 'take' : 'skip';
    const sizeMultiplier = conv >= 0.72 ? 1.2 : 1.0;
    const p = proposal || {};
    // The runner logs summary and writes md as the 04-jev-gate.md handoff.
    const summary = `${verdict.toUpperCase()} ${p.instrument || ''} ${String(p.dir || '').toUpperCase()} · conviction ${Math.round(conv * 100)}% · size ${sizeMultiplier}x${Number.isFinite(Number(rr)) ? ` · R:R ${rr}` : ''}`.replace(/\s+/g, ' ').trim();
    const md = [`# JEV Gate · ${verdict.toUpperCase()}`, '', `- Instrument: ${p.instrument || '?'} ${p.dir || ''}`, `- Entry ${p.entry} · Stop ${p.stop} · Target ${p.target}`, `- Conviction: ${Math.round(conv * 100)}%`, `- Size multiplier: ${sizeMultiplier}x`, `- R:R: ${rr ?? '?'}`].join('\n');
    return { ok: true, ms: r.ms, model: r.model, verdict, conviction: conv, sizeMultiplier, summary, md, raw: r.answers };
  }

  // The runner's exit guard (a 5m bar jumped against an open trade) wants close / tighten / hold and a reversal risk;
  // managePosition answers hold / trail_stop / take_profit / cut_loss. Close only on a clear cut-loss call.
  async function exitGuard({ position, bar, bars1m, livePrice } = {}) {
    const px = Number.isFinite(Number(livePrice)) ? Number(livePrice) : (bar ? Number(bar.c) : Number(position && position.entry));
    const bars = Array.isArray(bars1m) && bars1m.length ? bars1m : (bar ? [bar] : []);
    const m = await managePosition({ position, bars1m: bars, livePrice: px });
    if (!m || !m.ok) return m || { ok: false, error: 'JEV exitGuard failed' };
    const reversalRisk = Number.isFinite(m.rev) ? m.rev : 0;
    const action = m.action === 'cut_loss' && reversalRisk >= 0.7
      ? 'close'
      : (m.action === 'cut_loss' || m.action === 'take_profit' || m.action === 'trail_stop' || reversalRisk >= 0.55) ? 'tighten' : 'hold';
    return { ...m, action, manageAction: m.action, reversalRisk };
  }

  return {
    isReady,
    triage,
    decideEntry,
    executeEntry: decideEntry, // alias for backward compatibility
    managePosition,
    streamManage: managePosition, // alias for backward compatibility
    exitGuard,
    headlineGuard,
    gate,
    stats: () => ({ ...ctxStats }),
    resetStats: () => { ctxStats.calls = 0; ctxStats.maxStateChars = 0; },
  };
}

module.exports = { createJev, AGGRESSION_PRESETS, presetOf, compactTape, compactJevPayload, MAX_JEV_ENTRY_CHARS, MAX_JEV_TRIAGE_CHARS };
