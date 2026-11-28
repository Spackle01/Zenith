---
id: skill-governance
name: skill-governance
title: Skill Governance, Judging & Progressive Disclosure
use: Use when auditing, refactoring, or improving SKILL.md files, AGENTS.md/CLAUDE.md configs, or reviewing skill observations. Do not use for writing domain code unrelated to agent instructions.
license: MIT
tags:
  - skills
  - governance
  - skill-judge
  - progressive-disclosure
  - agents-md
  - self-improvement
triggers:
  - audit skill
  - judge skill quality
  - refactor agents.md
  - review skill observations
  - improve skill from correction
  - progressive disclosure
rules:
  - NEVER silently overwrite an existing skill without presenting a diff for user approval.
  - Keep SKILL.md bodies <= 150 lines; offload deep tables, rubrics, and examples to references/.
  - Score every skill by Knowledge Delta (Expert Knowledge minus What Models Already Know).
---

# Skill Governance & Progressive Disclosure

Distills `agentskills.io`, `one-skill-to-rule-them-all`, `softaworks/agent-toolkit` (`skill-judge`, `agent-md-refactor`), and `opencode-rune` harness separation into one lean router.

## Harness vs. Skill Split (Core Law)

- **Runtime Harness (code):** startup metadata indexing (Tier 1), progressive loading (Tier 2/3), active-skill rule tracking, pre-completion constraint checks, and observation logging.
- **Skill Files (markdown):** domain decision trees, edge cases, non-obvious invariants, and deterministic scripts loaded only on demand.
- **System Prompt Budget:** keep base prompts terse and universal (applies to 100% of tasks); move everything domain-specific into skills.

## Route by Task

| Need | Action | Load on demand |
|---|---|---|
| Audit / score a `SKILL.md` | Apply 120-pt rubric (Knowledge Delta, Progressive Disclosure, Trigger Precision) | `references/judge-rubric.md` |
| Turn user corrections into skill updates | Scan observation headers, draft minimal diff, stage for user approval | `references/observation-loop.md` |
| Trim bloated `AGENTS.md` / `CLAUDE.md` | Resolve contradictions -> keep universal root (<120 lines) -> link topic docs | `references/judge-rubric.md` |
| Validate folder spec (`agentskills.io`) | Check kebab-case id, `use: Use when...`, no XML `<>`, flat `references/`/`scripts/` | Run `skill_validate` |

## Hard Rules

- **NEVER** include basic tutorials ("what is X", "step 1: open file", "write clean code") — every line must earn its tokens.
- **NEVER** silently modify a live skill file from an observation; always present a unified diff and wait for explicit approval.
- **ALWAYS** declare a negative boundary ("Do not use for..." or "What to Avoid") so skills do not over-trigger.
- **ALWAYS** keep `references/` and `scripts/` one directory level deep and link every companion file from `SKILL.md`.
