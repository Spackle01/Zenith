---
id: derneff-entry
title: The entry setup
use: Know exactly what a valid two-candle zone entry is, and what excludes one, before you review a SetupCandidate
sources: Beta.Derneff.Strategie §7, §8, §9; Trading/plan 03 §7 (rulebook defaults for "kräftig")
license: Own (strategy by P. G. Derneff)
---
## The setup (§7)
- **Long:** price reaches a **lower** volume zone. **Candle 1 closes inside the zone.** **Candle 2 leaves the zone strongly upward.** Entry only after candle 2 has closed.
- **Short:** the mirror image at an **upper** zone: candle 2 leaves it strongly downward.
- Both candles are **fully closed 5-minute candles**. Never a running candle.

## "Kräftig": what strong means (rulebook defaults; code measures, you judge the picture)
| Measure | Default |
|---|---|
| Close beyond the zone edge | ≥ 25 % of the zone height |
| Body | ≥ 60 % of the bar's range |
| Range | ≥ 1.0 × ATR(14, 5m) |
| Close position | in the outer 25 % of the bar (near the high for a long) |
Code has checked the numbers before you see the candidate. Your job is to see whether it *looks* like a real exit from the zone or a wick fake: a long upper wick on a long, a close back at the edge, a candle that only looks big because the zone was thin.

## Exclusions (§7)
- No entry **between zones**, and none **inside an FVG alone** without a zone signal.
- **Very small FVGs** are an exclusion (size in the rulebook).
- **Round numbers** ("Magic Points") inside the first third of the target distance: a caution flag. It usually fails `rr_ok` or goes into the bear case.
- **News blackouts beat the zone signal.**
- Equally good alternatives or conflicting signals: no entry.

## Stop and target (§9), already set by code
- Stop: long at the lower zone edge, short at the upper edge (plus the rulebook buffer).
- Target: the first edge of the next zone in the trade direction, or the middle of an FVG between when that zone looks unrealistic.
- You never change entry, stop, target or size. You judge whether the target is **reachable before the time exit** given ATR and the time left (`rr_ok`).

## Size (§8): code's job
Tick range of the 5m or 15m chart → lots, from a confirmed table (under 125 ticks: 4 lots; 125 to under 165: 2; 165 to 215: 1; over 215: no trade). The table was written for futures; for SPY, GLD and BTC/USD the rulebook carries per-instrument numbers. If the risk check says BLOCK, the answer is skip.
