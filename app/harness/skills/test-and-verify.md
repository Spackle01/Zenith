---
id: test-and-verify
title: Test and verify
use: Check a finished result against what was promised, with evidence from real runs instead of assumptions.
sources: obra/superpowers verification-before-completion (MIT); anthropics/skills webapp-testing (Apache-2.0)
---
No claim without evidence from a fresh run. "Should work" is not a finding, and neither is another agent's report.

**Method**
1. Read what was promised: the user's request word for word, the blueprint, and each part's done-when list. Turn them into a checklist of things that can be seen to be true or false.
2. Start the result exactly as the user will: page_check on the entry file from disk, or the start command for a program. Console errors, files that fail to load and a blank view are defects of the first rank; nothing else counts until it starts cleanly.
3. Walk through every promised thing once, through the real interface. Drive the page with a page_check expression (click the button, press the key, go to slide 7, start the game) and read the result back (which slide is current, did the score change, is the element visible).
4. Count what can be counted: "10 slides" means the page reports 10; "two weapons" means two can be selected.
5. Try the edges: the first and the last item, going back past the start, a second run after a restart, a small window (1280×720) and a large one (1920×1080), an empty input, a double press.
6. Measure how it looks instead of judging by eye: one page_audit over all views, then single measurements where needed (see visual-qa).
7. Write each finding down the moment you have it: what you did, what you expected, what happened.

**Rules**
- Independent checks run side by side: several page_check calls in one step.
- A check you could not run is reported as not run, never as passed.
- After a fix, run the failed check again, and the ones around it. A fix is done when the check passes, not when the code looks right.
- Stop when everything promised has been checked once and every defect of rank 1 and 2 is fixed and checked again. Do not test what nobody asked for.
