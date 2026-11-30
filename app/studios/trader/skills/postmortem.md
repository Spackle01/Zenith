---
id: postmortem
title: Setup postmortem
use: Classify each reviewed setup after the window (right take, wrong take, missed chance, regime mismatch) so the reviewer's value can be measured
sources: tradermonty/claude-trading-skills · signal-postmortem (outcome classes, feedback per source, improvement backlog)
license: MIT, adapted from claude-trading-skills, Copyright (c) 2026 TraderMonty
---
Adapted from `signal-postmortem`. Its four outcome classes map onto take and skip:

| Class | Here |
|---|---|
| True positive | Taken, and reached its target |
| False positive | Taken, and hit its stop (or a time exit at a loss) |
| Missed opportunity | Skipped, but the replay shows it would have reached its target first |
| Good skip | Skipped, and the replay shows it would have hit its stop first |
| Regime mismatch | Failed because the market changed regime during the trade (news, a sudden trend); name the event |

## How
- For a skipped setup, use the replay result (`replay_run`, when it exists) or the bars in the order: did price reach the planned target or the planned stop first, before the time exit?
- Attribute each class to **who decided**: the rules (code ranked it), the plan (Desk Lead left it out), the review (Signal Reviewer skipped it).
- Count which checklist item failed on missed opportunities. If one item causes most missed chances, that's a question for the strategist, not a rule change.

## What the counts are for
The reviewer earns its cost only if **"rules plus review" beats "rules only" after fees**, i.e. its skips avoid more losers than winners. Report the counts plainly; with fewer than 20 sessions, say the sample is too small to judge.
