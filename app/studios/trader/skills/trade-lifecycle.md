---
id: trade-lifecycle
title: Trade lifecycle
use: Follow one setup from candidate to close through the bus events, so every journal line links to its evidence
sources: tradermonty/claude-trading-skills · trader-memory-core (lifecycle states, record fields, outcome with MAE/MFE); agiprolabs/claude-trading-skills · trade-journal (minimum fields, rationale before entry)
license: MIT, adapted from claude-trading-skills, Copyright (c) 2026 TraderMonty, and agiprolabs/claude-trading-skills, Copyright (c) 2026 AGIPro
---
Adapted from `trader-memory-core` (a thesis moves IDEA → ENTRY_READY → ACTIVE → CLOSED) and `trade-journal` (record the rationale before the entry). On this desk the bus is the memory; you don't keep a second store.

## States and the events behind them
| State | Bus evidence |
|---|---|
| Planned | `SessionPlan` lists the zone and direction |
| Candidate | `SetupCandidate` (code) |
| Reviewed | `SignalReview` take or skip, with its checklist and bear case |
| Expired | `JobExpired` for the review order: counts as skip |
| Open | the fill (from `trade_history`) |
| Managed | `Alarm`, `ExitRequest`, stop moves by code |
| Closed | the closing fill: target, stop, time exit or exit request |

## One line per setup
- **Taken:** `{ ref: <candidate id>, outcome: "+1.8R, target 16:20" }`. R = result ÷ initial risk. Add MAE/MFE (worst and best paper move during the trade, in R) when the bars are in the order.
- **Skipped:** `{ ref: <candidate id>, why: "reviewer: news_clear false (CPI 16:00)" }`, naming who skipped and the first failed item.

## Rules
- **Rationale before entry.** The reason for a take is the review's `why` and `bear_case`, written before the fill. Never rewrite it with hindsight.
- **Every candidate gets a line.** Missing a candidate breaks completeness (target: 100 %).
- **Link, don't copy.** Cite event ids; quote at most a short phrase.
