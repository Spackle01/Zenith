---
id: circuit-breaker-awareness
title: Losses and the brakes
use: Read the desk's risk state and recent losses correctly, so a plan never asks for new risk while the brakes are on
sources: tradermonty/claude-trading-skills · drawdown-circuit-breaker (rule set, realised damage only, fail closed, advisory); Beta.Derneff.Strategie §12, §13
license: MIT, adapted from claude-trading-skills, Copyright (c) 2026 TraderMonty
---
Adapted from `drawdown-circuit-breaker`. Code keeps the risk state and decides; you read it and plan accordingly. You never compute a limit yourself.

## Risk states
| State | Meaning for your plan |
|---|---|
| ACTIVE | Normal planning |
| REDUCING | Plan at most one instrument, rank-1 only, and only with a clear lead |
| HALTED | Plan nothing. `scenarios: []`, notes say why |
You may ask code to move down (`halt_request`, when it exists); never up.

## The kind of rules behind it (source defaults, the desk's real numbers live in the rulebook)
| Rule | Source default | Effect |
|---|---|---|
| Max daily loss | 2 % of the account | halted until the next trading day |
| Losing streak | 2 losses in a row | cooldown 24 h |
| Weekly drawdown | 5 % | halted until next Monday |
| Monthly drawdown | 8 % | halted until next month |
The strategist hasn't set the desk's own limits yet (§13). Until then code uses the rulebook values. The strategy's own month view (§12): about −10 % in a month is a warning; −30 % or −50 % is not acceptable; six losing months in a row means a deep review.

## Principles from the source
1. **Realised damage only.** Closed trades count, open paper profit doesn't.
2. **Survival first.** The brakes exist to stop escalation after losses.
3. **Fail closed.** If the state is missing or contradictory, treat it as HALTED and say so in `notes`.
4. **Advisory to you, binding for code.** You don't override it in either direction.

## With one trade a day
The strategy already caps exposure: one trade, one position, no re-entry after a result (§4). So the brakes mostly matter across days. Yesterday's loss is no reason to "win it back" today; that's the revenge pattern the Journal Reviewer looks for.
