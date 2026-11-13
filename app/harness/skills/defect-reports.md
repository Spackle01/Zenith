---
id: defect-reports
title: Defect reports
use: Report a defect so that its owner can fix it without asking back, route it to the right agent, and write the final verdict.
sources: Google engineering practices (code review); obra/superpowers verification-before-completion (MIT)
---
A defect report is good when its reader can fix the problem without asking a question.

**One defect, one entry**
- Rank: 1 does not start, or loses the user's work; 2 a promised thing is missing, wrong or unusable; 3 visibly wrong but usable; 4 polish.
- Where: file and line, or the view and element (slide 6, `.s06-title`).
- What you did; what you expected (quote the line of the request, blueprint or done-when list); what happened (the measured numbers or the exact console message).
- The cause, if you found it, and the smallest change that would fix it.

**Routing**
- Small and certain (a wrong value, a missing unit, a typo, an overflow that one rule fixes): fix it yourself once the owner has finished, and list it as fixed.
- Anything larger, and anything in a file whose owner is still working: send that owner all its entries in one team_message, most serious first. An owner who has finished is brought back by your message; Zenith tells you when they are done, and then you run those checks again.
- A fault in the plan itself (two parts were told different things) goes to the lead and to the Composition Manager.

**The final report**
- The verdict first: fit to hand over or not, and why.
- Checked and passed: one line each, with the number or the evidence.
- Found and fixed: who fixed what.
- Still open, by rank, with what it means for the user.
- Not checked, and why.

No praise, no padding, and no defect you did not reproduce.
