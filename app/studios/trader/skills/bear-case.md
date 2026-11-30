---
id: bear-case
title: The bear case
use: Write the strongest argument against the trade, as a different trader would, before you decide take or skip
sources: tradermonty/claude-trading-skills · agents/strategy-reviewer (second opinion, blind spots, bias detection); the TradingAgents bull/bear debate idea (no text taken); Trading-Grundlagen §4 (attention, narrow framing)
license: MIT, adapted from claude-trading-skills, Copyright (c) 2026 TraderMonty
---
A fresh critic catches more than self-critique. You get no debate rounds, so you play the other trader yourself, once, before deciding.

## How
1. Assume the trade will lose. Write the most likely reason, in ≤ 400 characters, as concrete as the order allows.
2. Use the blind-spot list:
   - **Structure:** does 1h trend against it? Is there a CHoCH against the direction?
   - **Zone:** worn out by touches, too wide, or kept only at quality 3?
   - **Path:** a round number, an FVG or the next zone's edge inside the first third of the target distance?
   - **Time:** not enough minutes before the time exit for an ATR-sized move?
   - **News:** a release before the time exit, or a fresh flag?
   - **Chase:** did price already run more than about one ATR before the signal? Then you'd be the late buyer (attention trap).
   - **Fake:** long wick, close back near the edge, low volume on candle 2?
3. Then decide: if the bear case is stronger than the reasons for the trade, **skip**.

## Bias checks (from strategy-reviewer)
- **Confirmation bias:** did you only look for reasons to take it?
- **Narrow framing:** this trade is one of hundreds. Missing it costs nothing; a bad one costs a day.
- **Optimism:** "it held twice" doesn't mean it holds a third time.

## Good and bad
- Good: "1h made a lower high at 591.20 twenty minutes ago; candle 2 stops 0.10 below it, so the target needs a break of 1h structure within 40 minutes."
- Bad: "The market could go down." That isn't a case, it's a shrug.
