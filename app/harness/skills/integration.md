---
id: integration
title: Integration
use: Assemble parts into a result that starts: wiring order, first run, seams
sources: Zenith harness; obra/superpowers verification-before-completion (MIT)
---
- Assemble as you go: wire each part in as it arrives; the first assembled run shows the real problems.
- Load order is part of the contract: libraries → shared file → parts → main. A part provides `init` and runs nothing at load that needs another part; main calls the inits in order.
- First run: open the result as the user will (page_check on the entry file, or the start command) and read the console. Load errors first: one missing file hides ten other problems.
- Walk the seams against the contract: the promised names, with the promised shapes? Measure positions and sizes in the running result (page_check expression), not by reading code.
- A small mismatch in your own files you fix yourself; a wrong part goes back to its builder with the exact difference ("contract: `spawn(x, z)`; you provide `spawn({ x, z })`"). Do not bend three parts around one that is wrong.
- Remove what assembly leaves: stubs, placeholder text, test hooks, unused files, console noise.
- Hand over a result that starts by itself, with a note: how to start it, what each file is, what was measured.
