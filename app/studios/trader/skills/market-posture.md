---
id: market-posture
title: Market posture line
use: Sum up "new entries allowed, reduce only, or stay out" in one line at the start of the plan's notes
sources: tradermonty/claude-trading-skills · exposure-coach (posture states, conflicting signals become one posture)
license: MIT, adapted from claude-trading-skills, Copyright (c) 2026 TraderMonty
---
Reference only. `exposure-coach` merges many market signals into one posture. This desk takes just the idea: one honest line that tells the user how open the desk is today.

## The three postures
| Posture | When | Plan |
|---|---|---|
| Entries allowed | Risk state ACTIVE, `risk_level` low or medium, at least one scenario with a clear lead | Normal plan |
| Reduce only | Risk state REDUCING, or `risk_level` high, or a choppy regime (`market-regime`) | At most one rank-1 scenario, or none |
| Stay out | Risk state HALTED, data missing, Tier-1 event inside the window, or no clear lead anywhere | `scenarios: []` |

## Rules
- When signals conflict, the more careful posture wins.
- Start `notes` with the posture: "Entries allowed. SPY long from Z3 only; …" or "Stay out: CPI inside the window."
- The posture never adds risk: "entries allowed" still means only what the analysis and the rules give.
