---
id: debugging
title: Debugging
use: Find the cause before changing anything and fix it where it starts
sources: obra/superpowers systematic-debugging (MIT)
---
1. Read the full error: message, file, line and stack.
2. Reproduce with one minimal page_check or command. If it won't recur, gather facts before editing.
3. Check the last changes and who touches the same area (board and file notices).
4. Inspect inputs and outputs at each seam; find the part that turns correct input into wrong output.
5. Trace the bad value to where it first goes wrong. Fix it there, not at the symptom.
6. State the cause in one sentence before editing ("X is null because init runs before the shared file has loaded"). If you can't, keep tracing.
7. Make one minimal fix; rerun the failed check.
8. If it fails, undo the fix and return to step 1 with what you learned. Don't stack fixes. After three failures, question the structure and tell the owner or lead.

Guessing signs: "let me just try", "it is probably", multiple changes at once, or an unexplained fix.
