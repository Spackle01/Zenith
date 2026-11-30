---
id: smc-structure
title: Swing structure fields
use: Read the brief's swing, BOS and CHoCH fields correctly; open it when the brief shows structure you need to interpret
sources: joshyattridge/smart-money-concepts · README (FVG, swing highs and lows, BOS and CHoCH definitions)
license: MIT, adapted from smart-money-concepts, Copyright (c) 2020 NeuralNine
---
Reference only. The definitions match how code computes the structure fields in the chart brief, so you read them the same way code wrote them.

## Definitions
- **Swing high:** a high that is the highest of N candles before and after it. **Swing low:** the mirror. N is set in the rulebook per timeframe.
- **BOS (break of structure):** a candle closes beyond the last swing in the direction of the trend. The trend continues.
- **CHoCH (change of character):** the first close beyond a swing *against* the trend. A possible turn, not a confirmed one.
- **FVG:** bullish when the previous high is below the next low on a bullish candle; bearish the other way. Mitigated when price trades back into it (see `derneff-zones` for what an FVG is worth here).
- Breaks count on the **close**, not on a wick.

## How to use them
- A fresh BOS up on 15m and 1h supports an `up` scenario; a CHoCH against it is a reason to lower its probability, not to flip it.
- Structure decides direction context only. The trade itself comes from a volume zone and the two-candle signal (`derneff-entry`).

## What not to take from SMC
"Order blocks", "liquidity grabs" and "smart money" are SMC words for ideas this strategy doesn't use. Don't write them into analyses. Volume zones stand for dense traded volume, nothing more (`derneff-zones`, honesty rule).
