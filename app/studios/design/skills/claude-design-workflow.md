---
id: claude-design-workflow
title: Claude Design Studio Workflow
use: End-to-end Claude Code / frontend-design artifact creation process
sources: Anthropic Claude Code frontend-design skill & OpenDesign studio workflow
---
Follow this sequence for every UI, page, prototype, deck, or system request in Design Studio:

1. **Explore first (never design blind)**: Inspect workspace files (`list`, `design_preview { action: "list" }`), active `DESIGN.md`, and any user attachments/screenshots once and completely.
2. **Material clarification only**: Call `ask_user` ONLY when an unresolved answer changes the medium (deck vs dashboard vs landing), core audience, or brand direction. If an active design system is selected or the brief is crisp, skip straight to building.
3. **Lock the system & vocalize it**:
   - Picking from Zenith library: `design_use` -> copy `design/<id>/DESIGN.md` -> bind `:root` variables verbatim.
   - New brand or URL reference: `design_brand_extract` -> generates `DESIGN.md`, `variables.css`, `tokens.json`, `kit.html`.
   - Before writing artifact HTML, state the palette, fonts, and layout posture in one concise sentence.
4. **Build inspectable deliverables**:
   - Name files semantically (`pricing-page.html`, `product-deck.html`, never default `index.html` unless required).
   - Add unique `data-od-id="kebab-case-id"` to regions, headings, buttons, inputs, links, cards, and repeated rows.
   - Include a single `/*EDITMODE-BEGIN*/{...}/*EDITMODE-END*/` JSON defaults block for key visual knobs (accent, radius, dark/light, type scale).
   - Never use `scrollIntoView()`. Avoid generic tropes (Inter/Roboto defaults, purple neon glows, 3 identical icon cards, Lorem ipsum, fake "99.9%" metrics).
5. **Verify & show live**:
   - Save reusable parts with `design_component { action: "save", ... }` so they appear in the Left Components Board.
   - Run `design_validate` once on your HTML / `DESIGN.md` (and `page_audit` when layout risk warrants).
   - Push the live artifact with `design_preview { action: "open", path }`.
