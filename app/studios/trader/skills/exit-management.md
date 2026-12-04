---
id: exit-management
title: Exit Discipline & Risk Management
use: Open-position management obeying Golden Rules 3, 4, and 5 (cut losses fast, let winners run, never average down).
sources: 10_golden_rules_for_trading.md
license: internal
---
# Exit Discipline & Risk Management

- **Hard Stop First (Rule 5):** The pre-planned stop-loss is sacred. It is checked on every tick and can NEVER be cancelled or widened against the position.
- **Never Average Down (Rule 4):** Adding to a losing position is banned. If price breaks structure against your thesis, exit cleanly.
- **Let Winners Run & Lock Peaks (Rule 3):**
  - While price is pushing to new highs with green momentum, HOLD and trail the stop upward.
  - At `+0.30R`: ratchet stop to breakeven + buffer (`+0.04R`) so a solid winner never turns into a full stop-out.
  - At `+0.55R`: ratchet stop to lock `+0.25R`.
  - At `+0.85R`: ratchet stop to lock `+0.50R`.
  - Above `+1.20R`: trail monotonically keeping at least 65% of open gain.
  - The moment a meaningful green gain (`High: >= +0.20R / $14`, `Med: >= +0.30R / $20`, `Low: >= +0.45R / $30`) stalls, prints upper rejection wicks, or pulls back from its peak, SELL to lock profit before it fades back to entry.
- **Cut Losses Fast (Rule 3):** If JEV flags a high-probability breakdown (`cut_loss`, `rev >= 72%`) while down `<= -0.55R`, exit before full stop-out.
