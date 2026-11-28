---
id: anti-ai-slop
title: OpenDesign Anti-AI-Slop Rules
use: Hard visual craft gates distinguishing shipped human design from generic LLM slop
sources: nexu-io/open-design craft/anti-ai-slop.md & referodesign/refero_skill (MIT)
---
Apply these concrete, checkable rules to every Design System (`DESIGN.md`, `variables.css`, `kit.html`) and visual artifact:

## The Seven Cardinal Sins (P0 — Must-Fix / Enforced by `design_validate`)
1. **Default Tailwind indigo as accent**: Never emit unrequested Tailwind indigo/violet (`#6366f1`, `#4f46e5`, `#4338ca`, `#3730a3`, `#8b5cf6`, `#7c3aed`, `#a855f7`). Derive or commit to an authentic `--accent` token in `DESIGN.md`.
2. **Two-stop "trust" gradients on heroes**: No purple->blue, blue->cyan, or indigo->pink gradients behind headlines. Flat surface + sharp typography beats decorative wash every time.
3. **Emoji as UI/feature icons**: Never put `✨`, `🚀`, `🎯`, `⚡`, `🔥`, `💡` inside headings, buttons, list items, or `.icon` elements. Use 1.6–1.8px monoline SVG with `currentColor`.
4. **Generic sans on display headings when a real display font is bound**: Headings (`h1`, `h2`) MUST read `var(--font-display)`, never raw unstyled Inter / Roboto / Arial / `system-ui`.
5. **Rounded card with thick colored left-border accent**: The cliché AI dashboard tile (`border-radius` + `border-left: 3-6px solid accent`). Drop either the rounding or the colored stripe.
6. **Invented vanity metrics**: Never fabricate `"10× faster"`, `"99.9% uptime"`, `"3× more productive"`, `"10,000+ teams"`—only cite real metrics from context or transparent labeled slots.
7. **Filler copy**: Zero `lorem ipsum`, `feature one / two / three`, `Jane Doe`, `Acme Corp`, `placeholder text`, or buzzword stacks (`"seamless"`, `"empower"`, `"supercharge"`, `"next-generation"`, `"world-class"`).

## Soft Tells (P1 — Fix During Authoring)
- **Accent overdose**: Neutrals cover 70–90% of pixels; cap visible `var(--accent)` highlights to **at most 2 per viewport** (e.g. one active badge + one primary CTA).
- **Token bypass**: Never scatter >10 raw hex values outside `:root`. Every surface, border, and ink reads CSS variables (`--bg`, `--surface`, `--fg`, `--muted`, `--border`, `--accent`).
- **Standard SaaS boilerplate skeleton**: Break the predictable `Centered Hero -> 3 Equal Feature Cards -> Pricing -> FAQ -> Footer` cadence with domain-specific anatomy, asymmetrical grids, interactive demos, or varied section rhythm.
- **Recycled house clichés**: NEVER repeat the same decorative gimmick across different designs — no generic oscillating multi-strand SVG sine waves, no unrequested corner viewfinder brackets (`┌ ┐ └ ┘`), no default blueprint/graph-paper grids, and no copy-pasted `← 01 / 02 →` pagers unless the user explicitly asks for them. Every design system must invent its own distinct visual language.
- **External stock URLs**: Avoid fragile external `unsplash.com`, `placehold.co`, or `picsum.photos` URLs unless supplied by the user.

## Polish Tells & Adding Soul (P2 — 80% Proven + 20% Distinctive)
- Aim for **~80% solid convention + ~20% unmistakable signature**:
  - One memorable structural or typographic commitment (unexpected proportion, crisp hairline rules, tactile physical depth, or single bold chromatic posture).
  - Domain-authentic microcopy on triggers (`"Start tracking"` or `"Confirm Dose"` instead of `"Get started"` / `"Learn more"`).
  - Semantic `data-od-id` targets on every structural region, heading, card row, and button so Inspect mode targets cleanly.
  - Alternating rhythm: never repeat the exact same section gap, box count, and padding blindly across every band.
