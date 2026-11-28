---
id: grill-me
title: Design-Tree Grilling
use: Use when the user wants to stress-test a plan, design, or idea through structured rounds of clarifying questions before building.
tags: interview, planning, design-tree, questions, requirements, review
triggers: grill me, stress test plan, interview me, ask clarifying questions, design tree, align on plan
sources: mattpocock/skills grilling (MIT); addyosmani/agent-skills interview-me (MIT)
---
Interrogate a plan, feature, or architecture as a **design tree** until every branch is settled and nothing is silently assumed.

Work the Frontier in Rounds
- Map open decisions as a tree where each choice unlocks downstream decisions.
- Identify the current **frontier**: every decision whose prerequisites are already settled.
- Ask the entire frontier in one round (via `ask_user` when clickable options fit, or numbered Q1/Q2/Q3 blocks); never ask downstream questions that depend on an unanswered question in the same round.
- Include one concrete **recommended answer** per question, worded so "yes" accepts your recommendation.

Facts vs Decisions
- Finding *facts* is your job, never the user's: inspect the codebase, configs, git history, and docs yourself before asking.
- Reserve questions strictly for human *decisions* (product tradeoffs, UX direction, scope cuts, risk tolerance).
- If an exploration is needed for one branch, gather that fact first or ask only the independent frontier questions now.

Convergence
- After each round, prune resolved branches, recompute the new frontier, and ask the next round.
- Stop when the frontier is empty: summarize the settled decisions concisely and confirm shared understanding before implementing.
