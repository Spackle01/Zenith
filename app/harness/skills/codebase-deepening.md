---
id: codebase-deepening
title: Codebase Deepening
use: Use when auditing or refactoring codebase architecture to replace shallow wrappers with deep, testable, AI-navigable modules.
tags: architecture, refactoring, modules, seams, design, technical-debt
triggers: improve architecture, deepen modules, refactor codebase, shallow modules, architectural friction, deletion test
sources: mattpocock/skills improve-codebase-architecture & codebase-design (MIT)
---
Turn shallow, fragmented code into **deep modules** (simple interface, rich implementation) that maximize locality and testability.

Scope by Hot Spots (YAGNI)
- If the user did not name a target module, inspect recent `git log --oneline` hot spots first—deepen where active changes experience friction, not dormant code.
- Read existing ADRs, docs, and domain vocabulary before proposing structural changes.

Diagnostic Signals
- **Shallow module**: interface is nearly as complex as its implementation, forcing readers to bounce across 4+ files to trace one concept.
- **Deletion test**: if deleting a wrapper/indirection layer concentrates complexity rather than just moving it, collapse it.
- **Hypothetical seam**: one adapter behind an interface is usually premature abstraction; two real implementations earn a seam.
- **Broken locality**: pure helpers extracted solely for unit testing while real bugs hide in the caller glue; prefer testing through the module's real interface.

Refactor Proposal Format
- For each candidate, state: affected files, concrete friction, deepened interface/module shape, testability & locality gain, and strength (`Strong`, `Worth exploring`, or `Speculative`).
- Use the codebase's domain vocabulary verbatim; never invent generic wrapper names (`ServiceManagerHelper`).
- Flag conflicts with existing ADRs only when real friction justifies reopening them.
