---
id: verification-before-completion
title: Verification Before Completion
use: Use before claiming any task is complete, fixed, built, or passing, and before committing, creating PRs, or handing off agent work.
tags: verification, testing, quality, qa, completion, evidence, shipping
triggers: verify work, claim complete, before finishing, tests pass, ready to commit, done check
sources: obra/superpowers verification-before-completion (MIT); garrytan/gstack completion protocol (MIT)
---
Iron Law: NO COMPLETION CLAIMS WITHOUT FRESH VERIFICATION EVIDENCE. Confidence is not evidence.

The 5-Step Gate Function
1. IDENTIFY: Name the exact command or check that proves the claim (test suite, build, lint, runtime check, screenshot).
2. RUN: Execute the full command fresh *after* your final edit—never rely on an earlier run before the last change.
3. READ: Inspect full output, exit code, and failure count; a clean linter does not prove compilation or runtime behavior.
4. VERIFY: Hold every requirement and acceptance check against actual tool output (and `git diff` for delegated agent work).
5. REPORT: Only then state the verified result with concrete counts, paths, and commands.

Structured Completion Status
- **DONE**: All checks passed on the final state; cite exact commands and counts.
- **DONE_WITH_CONCERNS**: Completed, but list specific caveats, skipped checks, or edge cases.
- **BLOCKED**: Cannot verify or proceed; state exact blocker, what was attempted, and recommended next step.
- **NEEDS_CONTEXT**: Missing required user input or credentials; state exact need.

Red Flags — Stop Immediately
- Saying "should work", "probably fixed", "looks correct", or "all set" without a fresh exit-0 command output.
- Trusting a subagent's "success" claim without inspecting the diff or running the check yourself.
- Claiming a regression test works without confirming it fails when the fix is absent.
