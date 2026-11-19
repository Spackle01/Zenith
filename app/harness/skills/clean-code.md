---
id: clean-code
title: Clean code
use: Write a part that fits its contract, reads easily and is checked before it is reported
sources: Zenith harness; goldbergyoni/nodebestpractices (CC BY-SA)
---
- Read the contract and shared file first; use their exact names and values.
- One job per file, one task per function. Split functions longer than a screen.
- Use descriptive names (`spawnInterval`, not `si` or `data2`). Name meaningful constants; put tunables in the shared file.
- Keep state central, changed via a few functions; no hidden globals. Wrap classic scripts and export only the contract: `(function (App) { … App.Player = { init, update }; })(window.App);`.
- Fail clearly on real edge errors (missing elements, failed loads, bad input); no silent catch-all try/catch.
- No dead code, commented-out blocks, stray `console.log` or ownerless TODOs.
- Meet checks simply: no unasked-for features, options or abstractions.
- No library for twenty lines of work; no two hundred lines for a platform feature.
- Before reporting: `node --check file.js` per file, one real run (page_check with minimal HTML), and verify every done-when item.
- Report others' faults with the exact line; never work around them.
