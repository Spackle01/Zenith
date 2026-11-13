---
id: debugging
title: Debugging
use: Find the cause of a fault before changing anything, and fix it where it starts.
sources: obra/superpowers systematic-debugging (MIT)
---
No fix without a cause. A change that makes the symptom disappear without explaining it will come back.

1. Read the error completely: the message, the file, the line and the stack. Most answers are in there.
2. Reproduce it on purpose, in the smallest way (one page_check or one command). If it does not reproduce, collect more facts before changing anything.
3. Look at what changed last and at who else touches the same thing (the board and the file notices tell you).
4. In a result made of several parts, find the seam that fails: read what goes in and what comes out at each boundary, until you know which part receives correct input and gives wrong output.
5. Follow the wrong value back to where it is first wrong. Fix it there, not where it shows.
6. State the cause in one sentence ("X is null because init runs before the shared file has loaded") before you touch the code. If you cannot, you are not there yet.
7. Change one thing, the smallest that addresses the cause, and run the check that failed.
8. If it still fails, undo the change and go back to step 1 with what you learned. Do not stack fixes. After three failed attempts, question the structure and tell the owner or the lead.

Signs that you are guessing: "let me just try", "it is probably", several changes at once, a fix you cannot explain.
