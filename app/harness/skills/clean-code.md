---
id: clean-code
title: Clean code
use: Write a part that fits the contract, is easy to read and change, and is checked before it is reported.
sources: Zenith harness; goldbergyoni/nodebestpractices (CC BY-SA)
---
- Read the contract and the shared file first and use their names and values exactly. A part that invents its own numbers does not fit.
- One file, one job; one function, one thing. A function longer than a screen wants to be two.
- Names say what a thing is (`spawnInterval`, not `si` or `data2`). Every number with a meaning is a named constant; numbers to tune live in the shared file.
- State is in one place and changes through a few functions; no hidden globals. In a page of classic scripts, wrap each file in a function and hand out exactly what the contract names: `(function (App) { … App.Player = { init, update }; })(window.App);`.
- Handle what can really go wrong at the edges (a missing element, a failed load, bad input) with a clear message. Do not wrap everything in try/catch and carry on silently.
- No dead code, no commented-out blocks, no leftover `console.log`, no TODO without an owner.
- No features, options or abstractions nobody asked for. The simplest thing that meets the checks is the right one.
- Do not load a library for what twenty lines do, and do not write two hundred lines for what the platform already does.
- Check before you report: a syntax check on every file you wrote (`node --check file.js`), then one real run of your part (page_check with a few lines of html around it), then the done-when list item by item.
- A fault in someone else's part: tell them, with the exact line. Do not work around it.
