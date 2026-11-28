---
id: systematic-debugging
title: Systematic Debugging
use: Use when encountering any bug, failing test, build error, crash, or unexpected behavior before proposing or editing fixes.
tags: debugging, bug, root-cause, errors, diagnostics, troubleshooting
triggers: fix bug, debug error, test failing, crash, unexpected behavior, root cause, troubleshoot
sources: obra/superpowers systematic-debugging (MIT); addyosmani/agent-skills debugging-and-error-recovery (MIT)
---
Iron Law: NO FIXES WITHOUT ROOT CAUSE INVESTIGATION FIRST. Symptom patches waste time and mask deeper defects.

Phase 1: Root Cause Investigation
- Read the complete error message, exit code, and stack trace verbatim; note exact file paths and line numbers.
- Reproduce consistently with the smallest command; if it does not reproduce, gather more evidence instead of guessing.
- Inspect recent changes (`git diff`, `git status`, dependency/config changes) that could introduce the regression.
- For multi-component pipelines (UI -> IPC -> backend -> DB), instrument each boundary (inputs, outputs, env/config) and run once to isolate WHICH layer fails before touching code.
- Trace bad values backward up the call chain until you find the true origin; fix at the source, never at the symptom.

Phase 2: Pattern Analysis
- Find a working reference in the same codebase and compare every difference (types, config, call order, async timing).
- Never dismiss a small difference as "probably unrelated" until verified.

Phase 3: Single-Hypothesis Testing
- State one concrete hypothesis ("X fails because Y").
- Make the smallest possible change to test that hypothesis; never bundle multiple speculative fixes at once.
- If a fix fails twice, stop patching—re-examine your root-cause assumption from Phase 1.

Phase 4: Fix & Guard
- Write a failing regression test reproducing the root cause (watch it fail first).
- Apply the minimal root-cause fix, re-run the regression test + full affected suite, and confirm zero regressions.
