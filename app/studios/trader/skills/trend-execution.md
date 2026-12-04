---
id: trend-execution
title: JEV Whole-Graph Execution & Placement Vision
use: System-1 entry & exit timing using Whole-Graph Vision (4h/45m sparklines + explicit BUY/SELL placement ladders) and Desk Lead corridors.
sources: 10_golden_rules_for_trading.md, TypeSafe JEV System-1
license: internal
---
# JEV Whole-Graph Execution & Placement Vision

- **See the Whole Graph Before Acting:** Every entry decision evaluates BOTH (1) `place_<sym>` (`good_pullback` vs `buying_high`) from `buy_placement_ladder`, `graph_45m`, `graph_4h`, `asymmetry_ratio`, and Desk Lead's corridor (`buy_zone_lo..buy_zone_hi`, `avoid_above`, `support`, `sell_zone`), AND (2) `dir_<sym>` (`higher` vs `lower`) from `recentMids` and `returnsBps`.
- **Never Buy Highs:** Hard-blocked if price exceeds Desk Lead's `avoid_above` or `buy_zone_hi`, or sits in the top third of the 45m/1h graph, or has poor upside-vs-downside asymmetry.
- **Never Sell Lows:** Open-position management inspects `sell_placement_ladder` (`>>> SELL HERE NOW <<<` vs `1h_HIGH`, `OUR_ENTRY`, `1h_LOW`, `OUR_STOP`) and blocks panic-selling in the bottom 20% of the 45m graph while safely above the planned stop.
- **Execution Quality:** Crypto uses `LIMIT` buy orders to avoid paying market-order ask spread; unfilled limit buys cancel cleanly after 60s.
