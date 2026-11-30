---
id: replay-odds
title: Replay odds
use: Read replay odds (target first, stop first, neither) correctly when a replay result is in your order
sources: jakeschincariol/day-trader-skill · trader-timemachine (past sessions as a pool, target-first and stop-first odds, seed, verdict wording, not a prediction)
license: MIT, adapted from day-trader-skill, Copyright (c) 2026 Jake Schincariol
---
Reference. `trader-timemachine` replays a plan over past sessions to get honest odds. The desk's `replay_run` (planned) does the same with the rules. Read its output like this:

## The odds
- **Target first:** share of replays that touched the target before the stop and before the time exit.
- **Stop first:** the mirror.
- **Neither:** closed at the time exit; report the median result.
- With 1:1 reward to risk, target-first must be clearly above 50 % after fees to mean anything.

## Rules from the source
- **Every number comes from the run.** Never round a coin flip up into an edge.
- **Say the seed and the sample** (how many past sessions), so the run can be repeated.
- **Not a prediction.** Simulated odds describe the past days used; say it once, plainly.
- **One plan per run.** A changed entry, stop, target or day is a new run.
- If more than about 40 % of replays end at the time exit, the target is probably too far for the window: worth a question for the strategist.
