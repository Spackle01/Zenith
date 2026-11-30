---
id: chart-reading
title: Reading the chart
use: Work through the brief and the two snapshots in a fixed order before you rate zones or rank scenarios
sources: tradermonty/claude-trading-skills · technical-analyst (core principles, analysis workflow); Beta.Derneff.Strategie §3, §6
license: MIT, adapted from claude-trading-skills, Copyright (c) 2026 TraderMonty
---
Adapted from the `technical-analyst` skill: same discipline, but for one instrument on 15m/5m with volume zones, not weekly charts with moving averages.

## Principles
1. **Chart data only.** Base every statement on the brief and the snapshots. No news, no opinions about the economy; that is the News Analyst's job.
2. **A fixed order.** The same steps every time, so nothing is skipped under time pressure.
3. **Objective words.** "Price closed below Z3 twice", not "I feel it is weak".
4. **Both sides.** Always write down what would make you wrong, so you don't only see what you expect.
5. **One instrument per order.** Finish it, ship it.

## The order (about 30 seconds of work)
1. **Context, 120 days (§3).** From the context snapshot: where is price against the zones above and below? Which zones have recent reactions?
2. **Structure.** On 15m and 1h: higher highs and higher lows (up), lower highs and lower lows (down), or neither (sideways). Is the structure fresh or old? Use the brief's swing and break-of-structure fields if present (see `smc-structure`).
3. **Zones.** Rate each one (`derneff-zones`). Note the nearest kept zone above and below the price.
4. **FVGs and round numbers.** Only as orientation between zones.
5. **Sideways check.** Count the recent 15m candles that went mostly sideways (`derneff-indicators`, ≥ 6 = sideways phase).
6. **Synthesis.** What matters most today, and what conflicts? Write the conflict in `note` rather than hiding it.
7. **Scenarios.** Rank them (`scenario-ranking`).

## Picture against numbers
The snapshot draws the brief's ids (Z3, F2, R1). If the picture and the numbers disagree (a zone edge drawn somewhere else, a bar missing), trust the numbers for prices and say so in `note`. A mismatch you can't explain lowers your confidence: fewer kept zones, smaller probabilities.

## What not to do
- No price targets beyond the next kept zone. Targets come from the rules (`derneff-entry`).
- No moving-average or indicator story as the main argument.
- No predictions in plain language such as "SPY will rally". Scenarios with probabilities and invalidations only.
