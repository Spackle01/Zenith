---
id: logic-testing
title: Logic verification and TDD
use: Test stateful modules, algorithms, and edge cases cleanly before calling behavior done, without flaky sleeps or weak assertions
sources: obra/superpowers test-driven-development (MIT); affaan-m/everything-claude-code tdd-workflow (MIT)
---
Prove core rules, invariants, and boundary cases directly with fast deterministic tests instead of assuming code works from reading it.

- **Verify failure before claiming a fix:** Write or reproduce the failing case against the real module/contract first so you know the check actually catches the bug, then make it pass.
- **Separate pure logic from DOM/I/O:** Export state transitions, parsers, validators, and scoring math cleanly so unit tests exercise dozens of edge inputs in milliseconds without booting full UI shells.
- **Seed randomness in simulations:** Accept an injectable seed/clock for games, shuffles, layouts, and retries so failed scenarios replay identically.
- **Cover boundaries and failure transitions:** Test empty input, zero/negative limits, duplicate/out-of-order events, concurrent cancellation, and invalid state transitions alongside the happy path.
- **Zero brittle sleep syncing:** Never stabilize flaky async tests with `setTimeout(500)`; synchronize on state events, promises, or fake timers (`vi.useFakeTimers()` / deterministic ticks).
- **Never relax assertions:** If a strict check fails, fix the code under test rather than deleting or broadening expectations to pass.
