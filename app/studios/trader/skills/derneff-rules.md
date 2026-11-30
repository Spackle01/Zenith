---
id: derneff-rules
title: The day rules
use: Know the hard rules for the day, the windows and trade management before you plan a session or answer an alarm
sources: Beta.Derneff.Strategie §4, §6, §7, §9, §10, §11; Derneff.Trading.Tagebuch §18
license: Own (strategy by P. G. Derneff)
---
Code enforces every rule here. You need them so your plan and your exit calls never ask for something code will refuse, and so you can explain the day in plain words.

## Basic rules (§4)
- No entry without a finished analysis and a valid strategy signal. No panic or impulse decisions.
- **At most one trade per calendar day; at most one position at a time.**
- **After a win, a loss or a break-even, no further entry that day.**
- Reset at 00:00 Europe/Berlin. Entries only inside the allowed windows.
- **No partial exits.** Stop-loss and take-profit are set together with the position.

## Windows (§6, Berlin time, Monday to Friday; no weekends even for crypto; no holidays; avoid clock-change days)
- Preparation about 30 minutes before a window. Nothing opens before a window starts or between windows.
- New York: 15:30–17:30 (NYSE opens 09:30 New York, normally 15:30 Berlin; 14:30 only in the weeks when US and EU clocks differ).
- Europe (provisional, not yet used by the strategist): 08:30–11:30.
- Evening (provisional): 19:00–22:00.
- No new trades 23:00–05:00 (Tagebuch §18).

## Choosing (§7)
- **Only the clearly best chance.** With equally good alternatives or conflicting signals: no entry.
- News blackouts beat any zone signal.
- No entry between zones, or inside an FVG alone.

## Stop and target (§9), set by code from the zones
- Stop: long at the lower edge of the entry zone, short at the upper edge (plus a buffer the rulebook sets).
- Target: the first edge of the next zone in the trade's direction; or the middle of an FVG in between when the next zone looks unrealistic.
- At 1/3 of the target distance: stop to break-even. At 2/3: stop to +1/3 of the distance. No other trailing; no break-even just because of a small paper profit.

## Early exit and time limit (§10)
- Normal counter-signals: keep the trade on its stop and target.
- **An extremely fast counter-move, especially news-driven:** secure the profit, or close a losing position. If the fast move goes our way, keep the target plan.
- **Time exit:** every position closes about 20 minutes before its session ends, win, loss or break-even. Never held over the session end, a break or a weekend.

## Disturbances (§11)
- Missing data: no new position.
- Connection lost: restore it; an open position stays under its protective orders.
- Alarms: unusual range jumps and big central-bank news are reported to the user.
