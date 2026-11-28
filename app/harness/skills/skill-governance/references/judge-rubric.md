# Skill Judge 120-Point Rubric & AGENTS.md Refactoring

Adapted from `softaworks/agent-toolkit` (`skill-judge` & `agent-md-refactor`) and `agentskills.io`.

## Core Formula

`Good Skill = Expert-Only Knowledge - What the Model Already Knows`

Classify every paragraph before keeping it:
- **Expert (keep):** decision trees, non-obvious trade-offs, version-specific breaking changes, failure modes, exact CLI flags, `NEVER`/`MUST` invariants.
- **Activation (keep only if 1 line):** things the model knows but forgets under pressure.
- **Redundant (delete):** definitions of standard concepts, generic best practices ("handle errors", "write clean code"), boilerplate walkthroughs.

## 120-Point Scoring Breakdown

| Dimension | Max | High-Score Criteria | Red Flags (Score <= 5) |
|---|---:|---|---|
| **D1: Knowledge Delta** | 40 | Pure expert trade-offs, decision tables, anti-patterns, exact thresholds/flags | "What is X?", basic library tutorials, generic advice |
| **D2: Progressive Disclosure** | 40 | `SKILL.md` <= 150 lines; deep docs in `references/`; deterministic helpers in `scripts/`; all companion files linked | Monolithic 400+ line `SKILL.md`, unlinked files, README/CHANGELOG inside skill dir |
| **D3: Trigger Precision** | 40 | `use:` starts with `Use when...` (<=220 chars), 3-8 focused `tags`, 3-6 realistic `triggers`, explicit negative boundary | Vague summary ("helps with coding"), XML `<>` in frontmatter, missing negative boundary |

Grades: **S** (105-120), **A** (90-104), **B** (75-89), **C** (60-74), **D** (<60).

## Refactoring Bloated `AGENTS.md` / `CLAUDE.md`

1. **Find contradictions first:** quote conflicting rules and ask which takes precedence.
2. **Keep only universal essentials at root (<120 lines):** one-line project summary, non-standard build/test commands, critical overrides that apply to 100% of tasks.
3. **Move domain rules to linked files** (3-8 topic files: `testing.md`, `architecture.md`, `security.md`, etc.).
4. **Prune dead weight:** delete any line whose removal would not cause a concrete mistake.
