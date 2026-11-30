---
id: review-checklist
title: The review checklist
use: Answer the eight checklist questions honestly for every SetupCandidate; one false is a skip
sources: tradermonty/claude-trading-skills · pre-trade-discipline-gate (blocking checks: no plan, no predefined stop, oversized, revenge window, regime and breaker blocks; missing input is not a pass); Trading/agents 4-signal-reviewer §3; Derneff.Trading.Tagebuch §12, §17
license: MIT, adapted from claude-trading-skills, Copyright (c) 2026 TraderMonty
---
Adapted from `pre-trade-discipline-gate`. That gate blocks planless, oversized, revenge and regime- or breaker-blocked entries. Here the same idea is eight yes/no questions. **A take needs every item true** (code checks), plus `cross_check: "agree"` and `cited_ids`.

| Item | True only if |
|---|---|
| `zone_clean` | The zone is narrow and dense, the Chart Analyst kept it, and it isn't worn out by many touches today |
| `candle2_strong` | Candle 2 left the zone strongly by the numbers **and** in the picture (`derneff-entry`) |
| `htf_agrees` | 15m and 1h structure don't fight the direction (Tagebuch §17) |
| `no_conflict` | No opposite setup or scenario of similar strength, no conflicting signal (§7) |
| `news_clear` | No blackout now, no news alarm, no Tier-1 event before the time exit |
| `not_sideways` | Not in a sideways phase: fewer than about 6 mostly sideways 15m candles (Tagebuch §12) |
| `rr_ok` | Reward to risk ≥ 1.0 **and** the target is reachable before the time exit given ATR and minutes left; no round number blocking the first third |
| `in_plan` | This zone and direction are in today's `SessionPlan` |

## Rules carried over from the gate
- **Missing is not true.** If an input needed for an item is missing (no plan, no news brief, no 1h structure), the item is false. "Not applicable" doesn't exist here.
- **Revenge window.** If today already had a result, code won't even send a candidate (one trade a day). If it somehow does, `no_conflict` is false and you skip.
- **Blocked upstream is blocked.** Risk state REDUCING or HALTED, or a BLOCK from the risk pre-check → skip, whatever the chart says.
- **Answer each item on its own.** Don't let a beautiful candle 2 make you generous on `news_clear`.

## Confidence
`confidence` is your honest chance that this trade reaches its target before its stop or the time exit. A take below 0.55 is usually a sign you should skip. A skip costs nothing.
