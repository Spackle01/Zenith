---
id: market-news
title: Weighing market news
use: Score how much a central-bank, macro, geopolitical or big-company story matters for SPY, GLD or BTC/USD today
sources: tradermonty/claude-trading-skills · market-news-analyst (event categories, source tiers, impact score, multi-asset reaction)
license: MIT, adapted from claude-trading-skills, Copyright (c) 2026 TraderMonty
---
Adapted from `market-news-analyst`: the same event categories and impact scoring, cut down from a 10-day report to one trading window and three instruments. No web searching: you only judge what the order and `news_headlines` give you.

## Categories and who they touch
| Category | SPY | GLD | BTC/USD |
|---|---|---|---|
| Fed / ECB / BOJ policy, speeches | strong | strong (rates and dollar) | medium to strong |
| US inflation, jobs, GDP data | strong | strong | medium |
| Geopolitics: war, sanctions, tariffs | medium to strong | strong (safe haven) | medium |
| Mega-cap earnings (top SPY weights) | medium | weak | weak |
| Commodity shocks (oil, OPEC) | medium | medium | weak |
| Crypto-specific (ETF flows, exchange failure, regulation) | weak | weak | strong |
| Bank stress, credit events | strong | strong | medium |

## Source trust
1. Official: Federal Reserve, ECB, BLS, BEA, Treasury, SEC filings.
2. Tier-1 wires: Reuters, Bloomberg, Dow Jones, Benzinga (our feed), AP.
3. Everything else: lead only; needs confirmation from 1 or 2 before it raises anything above `none`.

## Impact score (quick)
Price impact × breadth:
- Severe (10): a surprise rate move, an emergency statement, a market halt.
- Major (7): a Tier-1 release far from consensus, a central-bank path change.
- Moderate (4): an in-line Tier-1 release, a Tier-2 surprise, a geopolitical flare-up.
- Minor (2) / negligible (1): routine comments, stale stories.
Breadth ×1.5 when it touches all three instruments. Above 7 inside the window: `alarm`. 4–7: `blackout` if the window is open, otherwise a note in the brief. Below 4: `none`.

## Gold and bitcoin specifics
- **Gold** often rises on fear and on falling real rates; a hawkish surprise usually weighs on it.
- **Bitcoin** reacts to liquidity and risk appetite, and to its own news (ETF flows, exchanges, regulation). It trades 24/7, but this desk doesn't trade at weekends.

## Never
Never predict a price, and never write "buy" or "sell". Report what was published, its tier, its likely reach, and the risk level.
