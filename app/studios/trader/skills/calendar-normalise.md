---
id: calendar-normalise
title: Reading the calendar
use: Turn raw calendar rows into clean events (Berlin time, tier, consensus, previous) and treat a missing calendar as risk, not as a quiet day
sources: tradermonty/claude-trading-skills · economic-calendar-fetcher (event fields, impact levels, same-day stacking), fxmacrodata-calendar (fail-closed reading, top-tier filter)
license: MIT, adapted from claude-trading-skills, Copyright (c) 2026 TraderMonty
---
Adapted from `economic-calendar-fetcher` and `fxmacrodata-calendar`. No API calls here: the calendar comes from `calendar_events` or the work order.

## One event, normalised
| Field | Rule |
|---|---|
| time | Convert to **Europe/Berlin**, `HH:MM`. Source times are often UTC or New York; say which in the note if unsure |
| country | US, EA (euro area), DE, JP, CN, … |
| tier | `1`, `2` or `other` (`event-tiers`); the source's "High/Medium/Low" is only a hint |
| consensus / previous | Keep both when known. No consensus → write "no consensus" |
| note | ≤ 160 characters: name, period, consensus. "US CPI Oct, consensus 0.2 % m/m" |

## Fail closed (from fxmacrodata-calendar)
- An error, a timeout or an empty answer from the calendar is **unknown**, not "no events". Ship `risk_level: high` with the note "calendar not read".
- Only a successful answer that lists zero events counts as a quiet day.
- An event without a time can't get a blackout: mention it in the brief's events and raise the risk level one step.

## Stacking (from economic-calendar-fetcher)
Several events on one day amplify each other. CPI, retail sales and a Fed speech on one day make a very high-impact day: one level higher than the single highest event.

## What counts
Keep Tier 1 and Tier 2 for the instruments' currencies (USD for all three; EUR events for gold and for risk mood). Drop the rest unless it is unusual (an emergency meeting, a holiday that shortens the session).
