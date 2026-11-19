---
id: defect-reports
title: Defect reports
use: Report a defect so its owner can fix it without asking back; write the final verdict
sources: Google engineering practices (code review); obra/superpowers verification-before-completion (MIT)
---
**One defect, one entry**
- Rank: 1 won't start or loses user work; 2 promise missing, wrong or unusable; 3 visibly wrong but usable; 4 polish.
- Where: file and line, or view and element (slide 6, `.s06-title`).
- Steps, expected result (quote request, blueprint or done-when), actual result (measurements or exact console message).
- Cause if known; smallest fix.

**Routing**
- Fix small, certain issues after the owner finishes (wrong value, missing unit, typo, one-rule overflow); list as fixed.
- For larger issues or files in progress, send each owner one team_message with all their entries, worst first. It reopens finished owners; rerun checks after Zenith says they're done.
- Plan conflicts go to the lead and Composition Manager.

**Final report**
- Verdict first: fit to hand over or not, and why.
- Checks passed: one line each with evidence.
- Fixes: who fixed what.
- Open defects by rank and user impact.
- Checks not run, and why.

No praise, padding or unreproduced defects.
