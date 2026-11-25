---
id: design-craft-gates
title: Design System Craft & Hallmark Quality Gates
use: Color discipline, typographic weight jumps, surface ladders, motion physics, and structural UX gates
sources: nexu-io/open-design craft/* (color, typography-hierarchy, animation-discipline, laws-of-ux); Nutlope/hallmark gates.md
---
Use these exact quantitative & structural craft criteria whenever architecting a new Design System (`DESIGN.md` + components + starter kit) or auditing UI code:

## 1. Color & Contrast Craft (`color.md` + Hallmark Gates)
- **Four-layer allocation**: Neutrals 70–90% (`--bg`, `--surface`, `--fg`, `--muted`, `--border`), single Accent 5–10% (`--accent`), Semantic states 0–5% (`--success`, `--warn`, `--danger`), Effect <1%.
- **Contrast floors**: Body text (`<= 16px`) >= **4.5:1**; large display (`>= 18px` bold or `24px`) >= **3:1**; UI control borders/rings >= **3:1**.
- **No pure `#000`/`#fff` eye-strain defaults**: Prefer subtle tinted ink/ground (`#0c0d10`/`#0f0f0f` & `#f0f0f2` on dark, `#f9f6ee`/`#fafafa` & `#121417` on light); name semantic tokens by *role*, never hue (`--accent`, not `--blue-500`).
- **Avoid unprompted default aesthetic cliché**: Do not default lazily to cream + serif + terracotta when another domain posture fits better.

## 2. Typography Hierarchy (`typography-hierarchy.md`)
- **Weight jumps, not uniform ladders**: Avoid flat `400 -> 500 -> 600 -> 700` steps; create sharp contrast between dominant entry (`700` or light `400` serif at high scale) and quiet prose.
- **Line measure & scale**: Running prose stays inside `45–68ch` (`line-height: 1.5–1.65`); hero-to-body ratio `>= 3:1` (often `4.5:1–6:1`); uppercase headings must never clip (`line-height >= 1.0`).
- **No costume monospace**: Use `--font-mono` (`tabular-nums`) for timestamps, doses, prices, metrics, specs, and code—never wrap ordinary sentences in fake terminal fonts or abuse tracked uppercase badges everywhere.

## 3. Structure & Layout Anti-Templates (`gates.md`)
- **Vary surface separation**: Mix clean hairlines (`1px`), wide open negative-space breath gaps (`>= 1.5x`), and full-bleed surface shifts instead of putting everything inside identical padded boxes.
- **Zero nested card-in-card clutter**: One containment boundary per visual group; keep interactive hit targets accessible (`>= 24x24px` compact UI, `>= 44x44px` touch).
- **No `opacity: 0` hidden-at-rest elements tied solely to JS scroll listeners** without CSS fallback.

## 4. Motion & Interaction Discipline (`animation-discipline.md`)
- **Speed hierarchy**: `50–100ms` tactile press/hover -> `150ms` default state confirmation -> `200–300ms` surface entry -> `cubic-bezier(0.16, 1, 0.3, 1)` ease-out on entrances.
- **Compositor only**: Animate `transform`, `opacity`, and `clip-path` — ban `transition: all` and never transition `width`/`height`/`top`/`left`.
- **Mandatory fallbacks**: Every `:hover`/interactive control must include crisp `:focus-visible`, `:active`, and `@media (prefers-reduced-motion: reduce)` handling.
