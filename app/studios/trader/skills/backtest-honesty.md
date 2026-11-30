---
id: backtest-honesty
title: Honest replays
use: Judge nightly replays and evaluation numbers without fooling yourself (costs, sample size, overfitting, regimes)
sources: tradermonty/claude-trading-skills · backtest-expert (punish the strategy, sample sizes, out-of-sample warning signs), strategy-pivot-designer (plateau, overfitting and cost-defeat triggers); Trading-Grundlagen §6, §7
license: MIT, adapted from claude-trading-skills, Copyright (c) 2026 TraderMonty
---
From `backtest-expert`: look for a strategy that **breaks the least**, not one that profits the most on paper. Add friction and see what survives.

## Punish the replay
- Fees higher than real, slippage 1.5–2× normal, the worst plausible fill (one tick against).
- Candle replays ignore the order book, queue position and latency (research §6), so they flatter intraday setups. Say so whenever a replay result looks good.

## Sample size
| Trades | What you may say |
|---|---|
| under 30 | Nothing about edge. Describe, don't judge |
| 30–100 | A first signal, with wide uncertainty |
| 100–200 | A reasonable estimate |
| 200+ | High confidence |
With one trade a day, 100 trades take about five months. Patience is part of the method.

## Warning signs
- Out-of-sample results under half of in-sample.
- Results that live on one or two great days.
- A result that changes a lot when a rulebook number moves a little (a spike, not a plateau).
- **Leakage:** a model judging days from before its training cutoff may remember them. Judge the reviewer only on later days, with dates and symbols stripped.

## Pivot triggers (from strategy-pivot-designer), as questions for the strategist only
- Plateau: many rule tweaks, no improvement.
- Overfitting: great in-sample, weak robustness.
- Cost defeat: the edge before fees disappears after fees.
- Tail risk: drawdown beyond what the strategist accepts.
You never propose a new strategy; you name the trigger and the evidence.
