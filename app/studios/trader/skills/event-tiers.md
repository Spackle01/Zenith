---
id: event-tiers
title: Event tiers and blackouts
use: Put every calendar event in its tier and know its blackout window before you ship a NewsBrief
sources: Trading/plan 03 §7 (rulebook defaults); Beta.Derneff.Strategie §6, §7, §10
license: Own (desk rulebook)
---
The calendar's blackouts are **code**. You may only **add or extend** blackouts, never shorten or remove one.

## Tiers (rulebook defaults)
| Tier | Events | Blackout (Berlin time) |
|---|---|---|
| 1 | Fed and ECB rate decisions and press conferences, NFP, CPI, PCE, GDP advance | 30 min before to 30 min after. Fed and ECB: until 60 min after the press conference **starts** |
| 2 | PMIs, retail sales, weekly jobless claims | 10 min before to 10 min after |
| other | Everything else on the calendar | none by default |

## Usual times (Berlin; check the calendar, daylight saving shifts US times by an hour for a few weeks a year)
| Event | Usual time |
|---|---|
| US NFP, CPI, PCE, GDP, retail sales, jobless claims | 14:30 |
| US ISM PMI | 16:00 |
| FOMC decision / press conference | 20:00 / 20:30 |
| ECB decision / press conference | 14:15 / 14:45 |

## When to add a blackout
- An **unscheduled** central-bank speech or statement is announced: from now until 60 min after it starts.
- Two Tier-2 events within 30 minutes of each other: one blackout covering both, plus 10 minutes either side.
- A Tier-1 event sits right after the window's time exit: no need; the time exit (code) closes positions about 20 min before the window ends.

## Windows (strategy §6, Berlin time, Monday to Friday, no holidays, no weekends, not even for crypto)
- New York window: 15:30–17:30 (preparation from about 15:00).
- Europe window (provisional): 08:30–11:30.
- Evening window (provisional): 19:00–22:00.
- No new trades 23:00–05:00 (Tagebuch §18).

## Risk level for the NewsBrief
- `high`: a Tier-1 event inside the window, an unscheduled central-bank event, or the calendar couldn't be read.
- `medium`: a Tier-1 event within 2 hours of the window, or Tier-2 events inside it.
- `low`: nothing above.
If the calendar is missing or unreadable, that is **not** "no events": ship `risk_level: high` and say what was missing.
