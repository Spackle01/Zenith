---
id: integration
title: Integration
use: Assemble parts into a result that starts: wiring order, the first run, checking seams, sending back what does not fit.
sources: Zenith harness; obra/superpowers verification-before-completion (MIT)
---
- Assemble as you go: wire each part in the moment it arrives instead of waiting for all of them. The first assembled run shows the real problems.
- Load order is part of the contract: libraries → shared file → parts → main. A part runs nothing at load that needs another part; it provides `init`, and main calls the inits in order.
- The first run: open the result exactly as the user will (page_check on the entry file, or the start command) and read the console. Load errors come first; one missing file hides ten other problems.
- Then walk the seams one by one against the contract: does each part provide exactly the promised names with the promised shapes? Measure positions and sizes in the running result (page_check expression) instead of reading code.
- A seam that does not fit: a small mismatch in your own files you fix yourself; a wrong part goes back to its builder with the exact difference ("contract: `spawn(x, z)`; you provide `spawn({ x, z })`"). Do not bend three parts around one that is wrong.
- Remove what assembly leaves behind: stubs, placeholder text, test hooks, unused files, console noise.
- Hand over a result that starts by itself, with a short note: how to start it, what each file is, and what was measured.
