---
id: derneff-zones
title: Volume zones
use: Rate every volume zone in the brief (quality 1–5, keep or drop) before you ship a ChartAnalysis
sources: Beta.Derneff.Strategie §1, §3, §5, §7, §15
license: Own (strategy by P. G. Derneff)
---
A volume zone is the one thing this desk trades from. A zone you drop can't be traded today, and a zone you keep is a place the desk may risk money. Rate each one on its own.

## What a good zone looks like (§5)
- A **small to medium volume mountain** on a daily profile: **short** (few price levels) and **thick** (dense volume per level).
- It sits at a **sharp move or a turning point**: the market stopped, reversed or launched from it.
- Zones are **permanent**. A zone price ran through earlier is still a zone and can be used again.
- **Too wide or stretched out** volume areas are weak. Rate them 1–2, or drop them.

## Quality scale
| Quality | Meaning | Keep? |
|---|---|---|
| 5 | Narrow, very dense, clean turn from it, held more than once | keep |
| 4 | Narrow and dense, one clear reaction | keep |
| 3 | Usable but wider, or reacted only weakly | keep only if no better zone is near |
| 2 | Wide or smeared; touched so often it is worn out | drop |
| 1 | Not a zone, just volume spread over a range | drop |

If you can't judge a zone from the brief and the picture, set `keep: false` and say why in `note`. Unsure means drop.

## FVGs are second (§5, Tagebuch §15)
- A fair value gap is a three-candle gap: bullish when candle 1's high is below candle 3's low, bearish when candle 1's low is above candle 3's high.
- Larger FVGs and higher timeframes count more. A filled FVG is gone.
- **Very small FVGs don't count** (the rulebook sets the size).
- An FVG is orientation only. It never keeps a zone alive on its own, and nothing is traded inside an FVG without a zone signal.

## Round numbers (§7)
Round prices ("Magic Points", for example 590.00 on SPY or 2,700 on gold) are possible support or resistance. Name one in `note` when it sits inside or close to a zone.

## The strategist's own example (§15)
MES, 15-minute chart: four zones were marked 7,803.25–7,811.25, 7,765.75–7,773.25, 7,716.50–7,726.25 and 7,676.00–7,682.00. Each band is only 6–10 points tall. The 7,716.50 zone came from an older profile where it was a "medium to small, short and strikingly thick" volume mountain. That is the shape to look for: bands this narrow, not 40-point regions.

## Honesty rule (§1)
Profile volume doesn't prove who traded there. Write "zone with dense volume", never "the banks are buying here".

## Data limit on this desk
Alpaca's free IEX feed carries only part of the market's volume, so profiles look thinner than in ATAS, and there is no footprint. Judge the *shape* (short and thick against its neighbours), not absolute volume.

## Ship
One `zones[]` entry per zone in the brief, with the brief's id (Z1, Z2…). Never invent an id. A zone you think is missing goes into `zone_suggestion`; the user decides, it never becomes active by itself.
