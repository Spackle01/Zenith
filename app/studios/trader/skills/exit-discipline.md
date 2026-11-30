---
id: exit-discipline
title: Exit calls
use: Decide hold, tighten or close on an Alarm against an open trade within 20 seconds
sources: jakeschincariol/day-trader-skill · trader-exit (stop and target before entry, never widen, refuse with the reason); agiprolabs/claude-trading-skills · exit-strategies (exits defined before entry, time exits); Beta.Derneff.Strategie §9, §10
license: MIT, adapted from day-trader-skill, Copyright (c) 2026 Jake Schincariol, and agiprolabs/claude-trading-skills, Copyright (c) 2026 AGIPro
---
From `trader-exit`: the stop and the target are set before the entry and are never moved further away. From `exit-strategies`: every exit is decided before the trade, so no exit is decided by mood. What is left for you is the one case the strategy leaves to judgement (§10): an **extremely fast counter-move**.

## The decision
| Situation | Call |
|---|---|
| Normal counter-signal, ordinary speed | `hold`. The trade runs on its stop and target |
| Extremely fast move **against** us, in profit | `tighten`: secure the profit |
| Extremely fast move against us, in loss, still running | `close` |
| Fast move **in our favour** | `hold`. Keep the target plan |
| You can't tell, or time is short | `tighten` (the safe answer) |

"Extremely fast" means news-driven, or a range jump that code flagged in the `Alarm`. It doesn't mean "a red candle".

## What code already does (never ask for it)
- Break-even at 1/3 of the target distance, +1/3 lock at 2/3.
- The time exit about 20 minutes before the window ends.
- If you don't answer in time: in profit → lock at least 1/3; in loss and running → close.

## What you may never ask for
- Widening the stop or moving the target further away. Code refuses it.
- A partial exit (§4: no partial exits). The scaling-out tables in the source skills don't apply to this strategy.
- A trailing stop beyond the two code steps (§9).

## The reason
≤ 200 characters, facts only: "Fed emergency statement 15:42, price 0.6 % against in 2 min, in loss." Name the alarm id in `causes`.
