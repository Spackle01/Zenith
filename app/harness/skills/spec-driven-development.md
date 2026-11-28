---
id: spec-driven-development
title: Spec-Driven Development
use: Use when starting a new feature, project, or multi-file change with unclear requirements, drafting a PRD/spec, or decomposing multi-capability initiatives.
tags: spec, planning, prd, architecture, requirements, decomposition
triggers: write a spec, spec driven, draft prd, clarify requirements, capability map, new feature design
sources: addyosmani/agent-skills spec-driven-development (MIT)
---
Write a concrete specification before coding whenever requirements are ambiguous or a change spans multiple modules. Skip for trivial 1-line fixes.

Phase 0: Scope Check (Multi-Capability Only)
- If one request bundles several independently testable capabilities (e.g., identity, billing, reporting), produce a concise Capability Map table first: `Module id` (stable kebab-case), `Responsibility`, `Depends on` (acyclic), and `Build order`.
- Gate the Capability Map with the user before writing per-module specs (`spec/SPEC-<module>.md`).

Phase 1: Specify & Surface Assumptions
- Before drafting, explicitly list `ASSUMPTIONS I'M MAKING:` (requirements, stack, architecture, scope) and invite correction.
- Cover six concrete areas in every spec:
  1. Objective: what we are building, who it serves, and measurable success criteria.
  2. Commands: exact executable build, test, lint, and typecheck commands with flags.
  3. Project Structure: concrete directories for source, tests, and docs.
  4. Code Style: one real codebase example showing naming, error handling, and structure.
  5. Testing Strategy: test levels, locations, and pass criteria.
  6. Three-Tier Boundaries: **Always do** (tests, validation), **Ask first** (schema changes, new deps, CI edits), **Never do** (secrets, deleting failing tests).

Phase 2–4: Gated Plan -> Tasks -> Implement
- Break the approved spec into small, independently verifiable vertical slices with explicit acceptance checks.
- Do not silently expand scope or refactor orthogonal code; defer V2 ideas to a short backlog section.
- Verify each slice against its acceptance criteria before moving to the next.
