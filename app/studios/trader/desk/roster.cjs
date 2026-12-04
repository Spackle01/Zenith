'use strict';
// The JEV-Native Trader Desk — rebuilt around the 10 Golden Rules & minimal high-signal context:
//   - jev     (TypeSafe System-1, ~200ms): trend-aligned calibrated probability entries & exits
//   - chart   (LLM, 1-step): clean support/resistance, EMA20/VWAP trend & volume zones
//   - lead    (LLM, 1-step): concise Steering Playbook ranking top uptrending instruments
//   - journal (LLM, 1-step): honest post-trade review feeding the Meta-Agent

const DESK_MODEL = { group: 'api', provider: 'opencode-go', id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', effort: 'low' };
const MODELS = { flash: DESK_MODEL.id };
const effortOf = (a) => (a && a.effort) || DESK_MODEL.effort;
const modelLabel = (a) => (a && a.system1 ? 'TypeSafe System-1 · jev-latest' : `${DESK_MODEL.name} · ${effortOf(a)}`);

const CODE_TYPES = ['PrepStart', 'ChartStart', 'PlanStart', 'ScenarioBroken', 'HeadlineFlagged', 'SetupCandidate', 'SetupBlocked', 'GateResult', 'TradeUpdate', 'BrokerUpdate', 'Alarm', 'WindowEnd', 'PeriodEnd', 'JobExpired'];

const AGENTS = [
  {
    id: 'jev', name: 'JEV Decision Engine', model: 'jev', system1: true,
    duty: 'Fast System-1 Deep-Dip Predictor (~200ms): reads the whole 24h/4h/45m picture, repeating spike/dip swing cycles, support floors, and bottom turnaround cues to buy DEEP LOWS right before they bounce up — never chasing highs.',
    rules: [
      'Whole-Picture Deep-Dip Anticipation: study graph_24h, graph_4h, graph_45m, recent_swings, last_spike_high, avg_bounce_pct, support_touches, and bottom_signals. Buy ONLY in lower dip/support zones (<= 50% range) showing turnaround cues right before the bounce up — NEVER buy extended highs.',
      'Rule 3 & 4: Cut losses fast, let winners run with monotonic trailing stops, NEVER add to a losing position.',
      'Rule 1, 2, 5, 6, 9, 10: Risk-based sizing (0.5%-2%), mandatory stop/target, trade caps, and circuit breakers are enforced deterministically in desk/risk.cjs.',
    ],
    jobs: [
      { id: 'triage', name: 'Trend & news triage', on: [], ships: ['NewsBrief'], deadlineMs: 15000 },
      { id: 'execute', name: 'Live Buy/Sell executor', on: [], ships: ['SignalReview', 'ExitRequest'], deadlineMs: 15000 },
    ],
    reads: ['*'],
    ships: ['NewsBrief', 'NewsFlag', 'SignalReview', 'ExitRequest'],
    asks: [],
    tools: ['market_scan', 'chart_analytics', 'md_write', 'md_read'],
    safe: 'wait / hold / high risk',
    may: ['execute deep-dip LIMIT BUY in ~200ms right before reversal up', 'manage winners & cut losers fast'],
    mayNot: ['trade crypto (real US stocks & ETFs only)', 'buy extended highs or late after spikes', 'add to a losing position', 'widen or cancel stops', 'bypass desk/risk.cjs'],
  },
  {
    id: 'chart', name: 'Chart Analyst', model: 'flash', effort: 'low',
    duty: 'Study the WHOLE graph & wave rhythm (24h, 4h, 45m curves + recent_swings + last spikes + support_touches + placement ladder): map exact deep-dip demand floors where price reliably bounces, set strict overhead no-buy ceilings, and ship ChartAnalysis in 1 fast step.',
    rules: [
      'Study the pre-packed Whole-Graph Vision (graph_24h, graph_4h, graph_45m, pattern.recent_swings, pattern.last_spike_high, pattern.avg_bounce_pct, pattern.support_touches, pattern.bottom_signals, placement_ladder, asymmetry_ratio) before rating zones.',
      'In your note, explicitly state: (1) the repeating spike/dip wave pattern & where the last spike peaked, (2) exact DEEP-DIP buy floor [lo..hi] in the lower 10%-45% of the range where prior waves bounced, (3) strict avoid_above midpoint ceiling so JEV never buys high, and (4) target sell zone near prior spike resistance.',
      'Keep only clean zones (quality 3-5). Trade REAL US stocks & ETFs ONLY (NVDA, AMD, TSLA, AAPL, MSFT, META, AMZN, GOOGL, PLTR, SPY, QQQ, GLD — NO crypto). Ship ChartAnalysis in 1 step.',
    ],
    jobs: [
      { id: 'prep', name: 'Chart analysis', on: ['ChartStart'], ships: ['ChartAnalysis'], deadlineMs: 90000 },
      { id: 'reread', name: 'Re-read', on: ['ScenarioBroken'], ships: ['ChartAnalysis'], inputs: ['ChartAnalysis'], deadlineMs: 90000 },
    ],
    reads: ['ChartStart', 'ScenarioBroken', 'ChartAnalysis', 'SessionPlan'],
    ships: ['ChartAnalysis'],
    asks: ['lead'],
    tools: ['market_scan', 'chart_analytics', 'chart_brief', 'market_bars', 'zones_list', 'md_write', 'md_read'],
    safe: 'keep: false on unclear zones, and no scenarios',
    may: ['rate zones', 'map whole-graph deep-dip buy floors, spike ceilings, and invalidation'],
    mayNot: ['invent prices not in the data', 'place orders directly'],
  },
  {
    id: 'lead', name: 'Desk Lead', model: 'flash', effort: 'low',
    duty: 'Oversee the whole market & repeating spike/dip patterns: select the 1-3 assets with the cleanest bounce rhythm and hand JEV strict lower-range buy corridors (`buy_zone_lo`, `buy_zone_hi` in the lower 10%-45%, `avoid_above` near the 50% midpoint, `support`, `sell_zone`) so JEV ONLY buys deep lows before they bounce up.',
    rules: [
      'Inspect the pre-packed Whole-Graph Vision (graph_24h, graph_4h, graph_45m, pattern.recent_swings, pattern.avg_bounce_pct, pattern.support_touches) and ChartAnalysis reports to pick assets with clear repeating dip-and-bounce cycles.',
      'In SessionPlan.steering, ALWAYS populate exact deep-dip corridors for every asset: `support` (invalidation below floor), `buy_zone_lo` & `buy_zone_hi` strictly in the LOWER 10%-45% dip/support floor (NEVER in the upper half!), `avoid_above` near the ~50% midpoint (hard ceiling blocking JEV from buying high!), and `sell_zone` near prior spike resistance.',
      'Set dir: "long". Set posture "active" for assets near or approaching deep-dip bounce floors, "cautious" if currently elevated (waiting for a pullback into buy_zone), and "avoid" ONLY when an asset is crashing vertically with no support or completely untradeable.',
      'Rule 3 & 5: Ensure target_rr >= 1.5 and stop_atr_mult >= 1.1; leave trade_proposal omitted so JEV times exact deep-dip entries inside your corridor. Omit watch_zones (or cite ONLY exact kept zone IDs like "Z1"). Ship SessionPlan in 1 step.',
    ],
    jobs: [
      { id: 'plan', name: 'Steering playbook', on: ['PlanStart'], ships: ['SessionPlan'], deadlineMs: 90000 },
    ],
    reads: ['PrepStart', 'PlanStart', 'ChartAnalysis', 'NewsBrief', 'NewsFlag', 'SessionPlan', 'Alarm', 'ExitRequest', 'SetupCandidate', 'SetupBlocked', 'SignalReview', 'GateResult', 'TradeUpdate', 'BrokerUpdate', 'JournalEntry', 'JobExpired'],
    ships: ['SessionPlan'],
    asks: ['chart'],
    tools: ['market_scan', 'chart_analytics', 'desk_state', 'positions_list', 'alert_user', 'md_write', 'md_read'],
    safe: 'a plan with no scenarios (no trades)',
    may: ['steer active uptrending instruments and risk parameters'],
    mayNot: ['trade crypto (real US stocks & ETFs only)', 'violate the 10 Golden Rules'],
  },
  {
    id: 'journal', name: 'Journal Reviewer', model: 'flash', effort: 'low',
    duty: 'Write an honest, data-backed post-trade summary (entries, exits, R-multiples, fees, rule compliance) in under 400 characters (Rule 10).',
    rules: [
      'Ship JournalEntry in 1 fast step; never invent numbers.',
      'Flag any recurring loss pattern so the Meta-Agent can fix it systematically.',
    ],
    jobs: [
      { id: 'journal', name: 'Cycle journal', on: ['WindowEnd'], ships: ['JournalEntry'], deadlineMs: 90000 },
      { id: 'evaluation', name: 'Period review', on: ['PeriodEnd'], ships: ['PeriodDigest'], deadlineMs: 120000 },
    ],
    reads: ['*'],
    ships: ['JournalEntry', 'PeriodDigest'],
    asks: ['lead'],
    tools: ['account_status', 'trade_history', 'journal_query', 'setup_candidates', 'md_write', 'md_read'],
    safe: 'compliance "unclear", with what was missing in the notes',
    may: ['write the journal and period digests'],
    mayNot: ['edit code directly', 'place orders'],
  },
];

const BY_ID = new Map(AGENTS.map((a) => [a.id, a]));
const agent = (id) => BY_ID.get(String(id || '')) || null;
const modelOf = (a) => (a && a.system1 ? 'jev-latest' : (MODELS[a.model] || DESK_MODEL.id));
const askedBy = (id) => AGENTS.filter((a) => a.asks.includes(id)).map((a) => a.id);
const canRead = (a, type) => a.reads.includes('*') || a.reads.includes(type);

module.exports = { DESK_MODEL, MODELS, CODE_TYPES, AGENTS, agent, modelOf, effortOf, modelLabel, askedBy, canRead };
