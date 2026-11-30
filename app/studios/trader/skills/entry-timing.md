---
id: entry-timing
title: Entry timing
use: Check that the signal is on closed bars, still fresh, and inside the window
sources: jakeschincariol/day-trader-skill · trader-entry (closed bars only, one trigger per setup, waiting / triggered / expired, time limits); Beta.Derneff.Strategie §6, §7
license: MIT, adapted from day-trader-skill, Copyright (c) 2026 Jake Schincariol
---
Reference. Code times everything; this is so you notice when something is off.

## Rules from trader-entry
- **Only closed bars count.** A bar is closed when the clock passes its end (the 15:35 bar closes at 15:40). Never treat a bar as closed because it "looks like it will close" there.
- **One trigger per setup per day.** The first valid candle 2 is the signal; a later one at the same zone is not a new chance.
- **Status:** waiting (zone not reached or candle 1 not closed inside), triggered (candle 2 closed strongly out), expired (signal older than its validity).
- **Time limits.** No entries before the window opens or after its last entry time.

## On this desk
- A signal is valid for **60 seconds after candle 2's close**. Your deadline is 40 seconds. Late = skip.
- The window must still have room for the trade: the time exit is about 20 minutes before the window ends (`rr_ok` covers whether the target fits).
- If the candidate's timestamps don't line up (candle 2 not the bar right after candle 1, a bar missing, a time outside the window), set `cross_check` to `differ: timing` and skip.
