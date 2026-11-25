---
id: design-system-architect
title: Design System Architect
use: Author 3-tier token architecture and compliant 8-section DESIGN.md specs
sources: Claude Code design-system skill & OpenDesign validateDesignRules
---
Every design system created via `/design-system`, `/brand`, or `/design-creator` uses a strict 3-tier token contract and passes OpenDesign's 8-section rule check (`design_validate`):

**Three-Layer Token Architecture (`variables.css` + `tokens.json`)**
1. **Primitives**: Raw color scales (`--brand-accent-1`..`--brand-accent-10`), type font stacks, spacing units, radii.
2. **Semantic aliases**: Role tokens mapped to primitives (`--bg`, `--surface`, `--fg`, `--muted`, `--border`, `--accent`, `--accent-hover`). Include a `.dark` override block when supporting dark mode.
3. **Component tokens**: Scoped tokens (`--btn-radius`, `--card-pad`) referencing semantic aliases—never raw hardcoded hex values inside component CSS.

**Required `DESIGN.md` Sections (`##` H2 headings, >= 800 bytes total)**
1. `## Product & Context` — domain, surface posture, target surfaces
2. `## Color Palette` — role table with hex values, contrast ratio (`>= 4.5:1`), 10-step accent ramp
3. `## Typography` — display, body, mono families, type scale (`>= 5:1` hero-to-body ratio), weights, tracking
4. `## Spacing & Layout Grid` — base grid unit, concentric radii (`inner = outer - padding`), asymmetric rhythm
5. `## Components` — canonical `:root` + component CSS + HTML markup with states (`hover`, `focus-visible`, `active`, `disabled`)
6. `## Motion & Interaction` — easing curves (`ease-out` on entry), duration bands, reduced-motion discipline
7. `## Voice & Brand` — tone adjectives, real data formatting (`tabular-nums`)
8. `## Anti-patterns` — explicit things never to emit in this design system

**Mandatory Anti-AI-Slop Standards (OpenDesign + Hallmark)**
Before finalizing any new Design System (`DESIGN.md`, `variables.css`, `tokens.json`, `kit.html`):
- Call `skill_get { id: "anti-ai-slop" }` and `skill_get { id: "design-craft-gates" }` when inventing a new system from scratch.
- Never use Tailwind default indigo (`#6366f1` / `#4f46e5` / `#8b5cf6`), purple-to-cyan hero gradients, emoji icons inside buttons/headings, left-bordered KPI slop cards, `transition: all`, or cliché copy (`"99.9% uptime"`, `"Acme Corp"`, `"Lorem ipsum"`).
- Cap `--accent` usage per screen (<= 2 focal elements), enforce 4.5:1 body contrast, keep a clear 80% proven ergonomics + 20% distinctive soul balance, and audit every deliverable with `design_validate`.
