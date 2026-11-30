---
id: derneff-review
title: Auditing the rules
use: Check every trade and every skipped setup of the window against the hard rules before you ship a JournalEntry
sources: Beta.Derneff.Strategie §4, §9, §10, §12; Derneff.Trading.Tagebuch §01, §18; Trading/plan 04 §7
license: Own (strategy by P. G. Derneff)
---
## What an entry holds
- **Every setup of the window, taken or skipped**, with its reason and the event ids. A skipped setup gets the same care as a taken one: the strategy asks for examples of a win, a rule-following loss and a skipped trade (§12).
- Results **with fees**, and the execution difference (planned against filled price).
- `compliance`: `ok`, `breach` or `unclear`.

## The audit (any one broken → `breach`, name the rule exactly in `notes`)
| Rule | Source |
|---|---|
| At most one trade opened this calendar day | §4 |
| At most one position at a time | §4 |
| No new entry after a win, loss or break-even today | §4 |
| Stop and target set together with the entry | §4 |
| No partial exit | §4 |
| Break-even at 1/3, +1/3 lock at 2/3, no other trailing | §9 |
| Time exit about 20 min before the window ended; nothing held over | §10 |
| Entry only inside a window, never 23:00–05:00 Berlin | §6, Tagebuch §18 |
| No entry during a blackout | §7 |
| The taken setup was in the SessionPlan and the review was `take` with every item true | desk rules |

## Compliance values
- `ok` only with evidence for every rule (fills, times, plan, review). Never claim `ok` without it.
- `unclear` when something needed is missing: say what in `notes`. This is the safe answer.
- `breach` when a rule was broken, even if the trade won.

## Judging results (§12)
- Judge on **weeks and months**, not single trades. A losing trade that kept every rule is a good trade.
- About −10 % in a month is a warning; −30 % or −50 % is not acceptable; six losing months in a row means a deep review.

## Never
- Turn the strategist's personal observations (Tagebuch) into rules (§01).
- Edit the rulebook, change limits or modes, or contact anyone but the user.
