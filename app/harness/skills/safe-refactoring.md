---
id: safe-refactoring
title: Safe refactoring
use: Clean up, deduplicate, and modularize existing code in small behavior-preserving steps without breaking callers or contracts
sources: FlorianBruniaux/claude-code-ultimate-guide refactor (MIT); Jeffallan/claude-skills legacy-modernizer (MIT); affaan-m/everything-claude-code change-impact (MIT)
---
Improve structure, clarity, and maintainability only inside files you own, leaving external contracts and public behavior unchanged.

- **Map blast radius first:** Search every caller, test, CSS selector, and export referencing a symbol before renaming or moving it; treat files owned by other active builders as read-only and report issues to their owner via message.
- **Lock behavior before editing:** Run existing tests/checks for a baseline first; if critical legacy logic has zero tests, add a small characterization check before restructuring it.
- **Fix root smells, not cosmetic churn:** Eliminate duplicated branches (extract parameterized helpers), deep nesting (invert with early returns), dead variables/imports, and oversized mixed-concern functions.
- **Tiny verifiable steps:** Refactor one cohesive module or extraction per edit, re-running tests or lint checks after each logical batch so regressions isolate cleanly.
- **Respect existing conventions:** Match repository style, formatting, and naming rather than sneaking in new frameworks, rewrites, or style churn across untouched files.
- **Before/after parity proof:** Verify exports, endpoints, and test outputs match baseline cleanly plus any new coverage added.
