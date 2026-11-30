---
id: process-coach
title: Process and behaviour patterns
use: Look for process slips and behaviour patterns in the desk's own decisions, each tied to evidence, without blame
sources: tradermonty/claude-trading-skills · trade-performance-coach (process adherence, risk discipline, behaviour tags, human decision gate); agiprolabs/claude-trading-skills · trade-journal (FOMO, revenge and tilt signs); Trading-Grundlagen §4
license: MIT, adapted from claude-trading-skills, Copyright (c) 2026 TraderMonty, and agiprolabs/claude-trading-skills, Copyright (c) 2026 AGIPro
---
Adapted from `trade-performance-coach` and `trade-journal`. The "trader" here is the desk: its agents and its rules. Separate **clean-process losses** (fine) from **process mistakes** (worth a note).

## Process adherence
- Setup confirmation skipped (candle 2 not closed, or not strong)?
- Taken against the plan, a blackout or the risk state?
- A stop moved by anything other than the two code steps?
- Record quality: review without `bear_case`, missing cited ids, a journal line without evidence?

## Behaviour tags (only with evidence; non-diagnostic words)
| Tag | Evidence that supports it |
|---|---|
| `fomo_entry` | Entry after price already ran more than about 1 ATR; vague rationale |
| `revenge_trade` | A take soon after a loss, or larger risk after a loss (should be impossible with one trade a day: if seen, it's a code bug too) |
| `premature_exit` | An exit request without a fast counter-move; disposition effect: winners cut early |
| `holding_loser` | A losing trade kept past a clear extreme move (disposition effect) |
| `overconfidence_after_winner` | Lower checklist standards the day after a win |
| `rule_drift` | The same "almost" item true again and again (for example `rr_ok` taken at exactly 1.0) |
| `no_pattern_detected` | The default |

## Research to keep in mind (§4)
- Loss aversion: losses weigh about 2.25× as much as equal gains.
- Disposition effect: take profit too early, sit on losses.
- Narrow framing: judging each trade alone instead of as part of a long series.
- Attention and FOMO: chasing top movers right after the open.

## Output
Findings go into `notes`; suggested guardrails go into `questions` for the strategist. **The default decision is journal only.** You never change a rule; the user and the strategist decide.
