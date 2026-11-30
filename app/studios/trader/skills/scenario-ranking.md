---
id: scenario-ranking
title: Ranking scenarios
use: Build and rank up to three scenarios (up, down, sideways), then check them for blind spots, before you ship a ChartAnalysis
sources: tradermonty/claude-trading-skills · agents/scenario-analyst, agents/strategy-reviewer (scenario structure, probability checks, bias detection); Beta.Derneff.Strategie §6, §7
license: MIT, adapted from claude-trading-skills, Copyright (c) 2026 TraderMonty
---
The strategy's preparation step (§6): mark zones and FVGs, then number **up, down and sideways by probability**, then wait for the setup. Adapted from `scenario-analyst` (build) and `strategy-reviewer` (second look), done in one pass and for one trading window instead of 18 months.

## Build
At most three scenarios, one per kind. Each has:
- `rank` 1–3, unique. Rank 1 is the most likely.
- `kind`: `up`, `down` or `sideways`.
- `prob` between 0 and 1. All probabilities together are **at most 1** (code checks). Leftover probability is "none of these".
- `trigger_zone`: the kept zone where the setup would start (long from a lower zone, short from an upper zone). A sideways scenario may have none.
- `invalidation`: one concrete line, for example "15m close below Z3" or "two 15m closes above 592.40".

## Probability sense
- A clear structure with a clean kept zone close by can carry 0.5–0.6. Rarely more.
- Up and down at 0.4 and 0.4 means you don't know. Say so: the Desk Lead will plan nothing, which is a fine result (§7, "only the clearly best chance").
- A sideways phase (`derneff-indicators`) moves weight to `sideways`.
- No scenario at all is the safe answer: nothing gets traded.

## Second look (from strategy-reviewer)
Before shipping, read your own scenarios as a different trader would:
| Check | Question |
|---|---|
| Total | Do the probabilities add up to at most 1? |
| Status-quo bias | Did rank 1 get weight only because it's "what has been happening"? |
| Lazy symmetry | Are up and down equal because you didn't decide? |
| Confirmation bias | Did you look only for evidence for rank 1? |
| Trigger | Is each trigger zone one you actually kept? |
| Invalidation | Could code check it on a closed candle? "If it gets weak" can't be checked. |
| Tail | Is there an obvious fast move (gap, news) you ignored? Then lower all probabilities. |
Fix what fails, then ship.

## Re-read after a broken scenario
Code posts `ScenarioBroken` when an invalidation is hit. Re-rank with the new bars; don't defend the old view. The bus raises the version.
