---
id: market-regime
title: Market regime
use: Place today in one of four regimes (trend or range, calm or wild) when deciding how much probability any scenario deserves
sources: agiprolabs/claude-trading-skills · regime-detection (two-axis regime grid, ATR percentile, volume and trend reading, crypto speed); Derneff.Trading.Tagebuch §12
license: MIT, adapted from agiprolabs/claude-trading-skills, Copyright (c) 2026 AGIPro
---
Adapted from `regime-detection`. Only the simple, no-model parts: what the brief's numbers already show.

## The grid
| | Calm (ATR low) | Wild (ATR high) |
|---|---|---|
| **Trending** | Clean trend: zone signals in the trend direction work best | Volatile trend: valid, but stops get hit by noise; prefer fewer, cleaner setups |
| **Ranging** | Quiet range: often the strategist's sideways phase; no trades (Tagebuch §12) | Choppy: the danger zone. Lower every probability; an empty plan is fine |

## Reading it from the brief
- **Volatility:** today's ATR(14, 15m) against its last 20 days. Below the 25th percentile = calm; above the 75th = wild.
- **Trend:** 15m and 1h structure (`smc-structure`): higher highs and lows, lower highs and lows, or neither.
- **Volume with trend** (IEX volume is partial, so compare only with itself):
  - high volume + trend: conviction.
  - low volume + trend: drift; less reliable.
  - high volume + range: building up; watch for a break.
  - low volume + range: dead; skip.

## Instruments
- **SPY, GLD:** regimes last weeks; one day rarely changes them.
- **BTC/USD:** regimes change in days. Re-check every prep. BTC trades at weekends, but this desk doesn't (strategy §6).

## How to use it
Regime is context for probabilities, like an indicator: it never makes a trade on its own. Name the regime in one word in `note` ("regime: choppy"). The Signal Reviewer may use it when judging `htf_agrees` and `no_conflict`.
