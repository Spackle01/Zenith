---
id: plan-merge
title: Merging the session plan
use: Merge the latest ChartAnalysis per instrument and the NewsBrief into one SessionPlan that only narrows
sources: Trading/plan 03 §4 step 2; Beta.Derneff.Strategie §6, §7
license: Own (desk design)
---
Your plan is the filter every later setup must pass. Code checks it: every scenario must exist in the latest `ChartAnalysis` of its instrument, and every watch zone must be one the Chart Analyst kept. Anything else is refused.

## Steps
1. **Instruments.** Start from those with a fresh `ChartAnalysis` that has at least one scenario. No analysis or an empty one → the instrument is out.
2. **News filter.** Read the `NewsBrief`:
   - Copy every event blackout and every `extra_blackouts` entry into `blackouts`. Never shorten one.
   - A Tier-1 event inside the window, or `risk_level: high`, is a reason to drop the instrument or plan nothing.
3. **Scenarios.** Per instrument, take the rank-1 scenario only if it clearly leads:
   - rank 1 at least 0.15 above rank 2, **and**
   - rank 1 and rank 2 don't point at opposite trades from the same zone.
   Otherwise keep nothing for that instrument (§7: equally good or conflicting = no entry).
4. **Zones.** `watch_zones` = the trigger zones of the scenarios you kept. Nothing else.
5. **One trade a day.** Several instruments may stay in the plan, but only one trade will happen; code takes the first valid setup. If you have a clear favourite, keep only it.
6. **Notes.** One or two plain sentences for the user: "Today: SPY long from Z3 only; no entries 14:00–15:00 (CPI)." Or: "No trades today: SPY up and down are equally likely and CPI falls inside the window."

## What "narrowing" means
You may drop instruments, scenarios and zones, and add blackouts. You may not add a scenario, revive a dropped zone, change a probability, or move a trigger. If you disagree with the Chart Analyst, ask it (`desk_ask`) or leave the instrument out.

## An empty plan is a good plan
`scenarios: []` means no trades today. It is the safe answer and often the right one.
