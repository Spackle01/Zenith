---
id: steering-playbook
title: Whole-Graph Oversight & Steering Playbook
use: How Chart Analyst and Desk Lead oversee the whole 24h/4h/45m graph, pick the best trade options, and hand JEV enforceable buy/sell corridors.
sources: 10_golden_rules_for_trading.md
license: internal
---
# Whole-Graph Oversight & Steering Playbook

- **Watch Over the Whole Graph:** Always examine `graph_24h`, `graph_4h`, `graph_45m`, `shape`, `asymmetry_ratio`, and `placement_ladder` before selecting coins. Ask: *"Looking at the entire chart, does a LONG trade here genuinely make structural sense right now?"*
- **Find the Best Trade Options for JEV:** Rank the top 1–3 coins with clean higher-lows, bases, or uptrend reclaims and generous room to 1h/4h resistance.
- **Hand JEV Enforceable Corridors (`SessionPlan.steering`):**
  - `buy_zone_lo` / `buy_zone_hi`: exact pullback/reclaim corridor where JEV should place LIMIT buys.
  - `avoid_above`: hard ceiling—code deterministically blocks JEV from buying above this price.
  - `support`: invalidation floor below the buy zone used to anchor stops logically.
  - `sell_zone`: upper target resistance on the whole graph where JEV locks profit.
  - `posture`: `"active"` for strong setups, `"cautious"` for developing bases, `"avoid"` only for vertical crashes or resistance traps.
