---
id: weekly-digest
title: Period digest
use: Write the weekly or monthly digest in words around numbers that code has already computed
sources: tradermonty/claude-trading-skills · weekly-performance-digest (closed trades only, no double counting, R-multiple, attribution, descriptive not prescriptive)
license: MIT, adapted from claude-trading-skills, Copyright (c) 2026 TraderMonty
---
Adapted from `weekly-performance-digest`. **Code computes every number; you write the words.** If a number you need isn't in the order, say it is missing; never compute or estimate it yourself.

## The numbers (from code)
| Metric | Meaning |
|---|---|
| Trades, wins, losses, break-evens | Closed trades only, counted on the exit date |
| Win rate | wins ÷ trades |
| Expectancy | average result per trade, in R and in money, after fees |
| Profit factor | gross wins ÷ gross losses |
| R-multiple | result ÷ initial risk (entry to stop × size) |
| Max drawdown | largest peak-to-trough fall of the account in the period |
| MAE / MFE | worst and best move during trades, in R |

## Three baselines, same days (plan 03 §8)
- **Rules only:** every valid candidate taken.
- **Rules plus review:** what the desk actually did.
- **Never trade:** zero.
The review earns its cost only if it beats rules only after fees.

## How to write it
- Lead with the result against the baselines, then what drove it (instrument, window, which checklist items failed most).
- **Descriptive, not prescriptive.** "Three of four losses came in the first 15 minutes of the window" is fine; "stop trading the open" is a question for the strategist, not your call.
- Week: 5–8 sentences. Month: add the month-level judgement from `derneff-review` (−10 % warning).
- Small samples: below 20 sessions, say plainly that nothing can be concluded yet (`reality-check`).
