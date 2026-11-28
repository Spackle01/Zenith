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

**Deterministic Build Order (Prevents Truncation & Broken Kits)**
1. **Scaffold first**: Call `design_brand_extract` with `name`, extracted hex colors (`accent`, `bg`, `fg`), `scheme`, font families, and `write: true` to deterministically create `design/<slug>/{variables.css, tokens.json, DESIGN.md, kit.html}` and open `kit.html` live on the Preview Board.
2. **Customize safely**: Refine `variables.css`, `DESIGN.md`, and `kit.html` with targeted `edit` calls or chunked `write` (`append: true`, <= 250 lines per call). Never dump an entire large `kit.html` in one `write` or `apply_patch` call.
3. **Save & archive**: Save core components with `design_component`, validate with `design_validate`, open live with `design_preview`, and permanently archive with `design_save`.

**Mandatory Anti-AI-Slop Standards (OpenDesign + Hallmark)**
Before finalizing any new Design System (`DESIGN.md`, `variables.css`, `tokens.json`, `kit.html`):
- Call `get_skill { id: "anti-ai-slop" }` and `get_skill { id: "design-craft-gates" }` when inventing a new system from scratch.
- Never use Tailwind default indigo (`#6366f1` / `#4f46e5` / `#8b5cf6`), purple-to-cyan hero gradients, emoji icons inside buttons/headings, left-bordered KPI slop cards, `transition: all`, or cliché copy (`"99.9% uptime"`, `"Acme Corp"`, `"Lorem ipsum"`).
- Cap `--accent` usage per screen (<= 2 focal elements), enforce 4.5:1 body contrast, keep a clear 80% proven ergonomics + 20% distinctive soul balance, and audit every deliverable with `design_validate`.
