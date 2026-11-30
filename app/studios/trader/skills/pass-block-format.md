---
id: pass-block-format
title: Verdict format
use: Write the SignalReview so every failed reason is visible, not only the first one
sources: jakeschincariol/day-trader-skill · trader-risk (every check runs, every failure is listed, a PASS is not a yes, numbers only from inputs)
license: MIT, adapted from day-trader-skill, Copyright (c) 2026 Jake Schincariol
---
Adapted from `trader-risk`: every check runs every time and every failure is named. A PASS there only means "may be shown to the user". Here a `take` only means "may go to the risk gate", which rebuilds every number itself.

## Shape
```json
{ "candidate_id": "evt_…", "verdict": "skip", "confidence": 0.35,
  "checklist": { "zone_clean": true, "candle2_strong": false, "htf_agrees": true, "no_conflict": true,
                 "news_clear": false, "not_sideways": true, "rr_ok": true, "in_plan": true },
  "bear_case": "…", "cross_check": "agree", "cited_ids": ["Z3"],
  "why": "Skip: candle 2 closed back at the zone edge (wick fake); CPI at 16:00 falls before the time exit." }
```

## Rules
- **Fill every checklist item**, even after the first false. The Journal Reviewer counts which items fail most.
- `why` starts with the verdict, then **every** false item in a few words, in checklist order. ≤ 300 characters.
- `cited_ids`: the ids your reasons rest on (zones, FVGs, levels, news ids). Only ids from the order.
- `cross_check`: `agree` when the snapshot and the brief match; otherwise `differ: <what>` (≤ 200 characters). A `differ` is always a skip.
- **No numbers you didn't get.** Every price, ratio or count you quote comes from the order. Never write a new entry, stop, target or size.
- Plain words. "Candle 2 body 45 % of range, below the 60 % rule", not "momentum lacking".
