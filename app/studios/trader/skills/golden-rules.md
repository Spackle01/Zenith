---
id: golden-rules
title: 10 Golden Rules for Trading
use: Mandatory trading rulebook obeyed by every agent and enforced deterministically in desk/risk.cjs.
sources: 10_golden_rules_for_trading.md
license: internal
---
# 10 Golden Rules for Trading

1. **No Borrowing / No Leverage:** Cash-only buying power (`leverage <= 1.0`). Never risk emergency reserves.
2. **Risk 0.5%–2% Per Trade:** Position size is computed deterministically from `entry - stop` distance (`qty = (equity * riskPct) / |entry - stop|`), never arbitrary dollar amounts.
3. **Cut Losses Fast, Let Winners Run:** Minimum `R:R >= 1.5`. Respect hard stop-losses immediately. Trail stops monotonically in profit; do not scalp tiny gains while absorbing full stops.
4. **Never Add to a Losing Position:** Averaging down is strictly forbidden in code and behavior. If a trade moves against the thesis, exit—never double down.
5. **Plan Entry, Exit, and Stop Before Buying:** Every trade requires explicit `entry`, `stop`, `target`, and `rationale` before order submission. Never cancel or widen a stop-loss.
6. **Trade Less, Not More:** Respect hourly/daily trade caps, cooldowns, and fee+spread hurdles (`>= 0.75%` upside for crypto). Waiting is a valid position.
7. **Follow the Trend:** Trade with momentum (`EMA20`, `VWAP`, higher-low structure). Never buy a falling knife simply because it looks "cheap" vs past prices.
8. **Ignore Hype, Verify Structure:** Check liquidity, volatility (ATR), and price structure directly—never chase viral spikes or headlines.
9. **Diversify & Keep Charts Simple:** Cap concurrent positions (`<= 2`), single-position exposure (`<= 20%`), and total risk (`<= 4%`). Use clean price action, S/R, and 1–2 core indicators (`EMA20`, `VWAP`).
10. **Protect Mental Capital & Journal Every Trade:** Respect daily max-loss and 3-consecutive-loss circuit breakers. Log every trade's rationale, R-multiple, fees, and outcome in `journal.jsonl` for systematic review.
