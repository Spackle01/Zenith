---
id: trade-journaling
title: Structured Trade Journaling & Review
use: Post-trade logging and systematic error elimination obeying Golden Rule 10.
sources: 10_golden_rules_for_trading.md
license: internal
---
# Structured Trade Journaling & Review

- **Mandatory Record:** Every closed trade is logged to `journal.jsonl` with: `symbol`, `dir`, `entry`, `stop`, `target`, `exit`, `qty`, `plannedRiskUsd`, `realizedPnlUsd`, `realizedR`, `feesUsd`, `holdSec`, `rationale`, `exitReason`, and `outcome`.
- **Honest Metrics:** Never invent numbers. Measure win rate, average winner R vs average loser R, expectancy, and fee drag from actual broker fills and `journal.jsonl`.
- **Systematic Improvement:** Identify recurring error patterns (e.g., entering too close to resistance, stops inside noise, trading during chop) and feed concrete hypotheses to the Meta-Agent rather than randomly switching strategies.
- **Mental Capital:** Respect the daily max-loss limit and the 3-consecutive-loss pause without exception.
