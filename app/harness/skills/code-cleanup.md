---
id: code-cleanup
title: Code cleanup
use: Tidy code, tests and docs beside the builders without breaking what they call
sources: Zenith harness
---
Change how code is written, not what it does or what others call.

- Keep file names, exports, function names/signatures, ids, classes, selectors, data keys and blueprint names/positions. If one must change, ask the owner via team_message (file, reason).
- Save project check output before editing (tests, `node --check`, build, page_check). Rerun after each change group; undo at once if output differs.
- One change kind at a time, in order: drop dead files/imports/functions, commented code and stray logs; merge duplicates into one helper; clarify names; split >1-screen functions and 2-job files; format/lint via project config (add minimal config if missing).
- Others' owned or active files are read-only; tell the owner once (file, line, what).
- Write one test per promised behaviour against blueprint/shared names and numbers, not internals. Run on landing (team_wait owner); report failures once (file, line, expected, got).
- README: purpose, run steps, folder map, contract names from existing files (not plans). Comments explain why, not what.
- Add tooling only as needed: package.json start/test/lint scripts, ignore and editorconfig files.
- Report bugs to owners; no silent fixes or workarounds.

Report: changed files, matching before/after checks + new tests, and untouched items with why.
