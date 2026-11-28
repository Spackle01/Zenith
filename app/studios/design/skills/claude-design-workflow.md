---
id: claude-design-workflow
title: Design Studio End-to-End Workflow
use: Concise step-by-step execution sequence for websites, 3D scenes, custom fonts, decks, and design systems
sources: OpenDesign & Zenith Design Studio
---
1. **Inspect first**: Check workspace (`list`, `design_preview { action: "list" }`), active `DESIGN.md`, and attached images (`view_image`). Clarify with `ask_user` only for material unknowns.
2. **Pick the right medium & scaffold**:
   - New Design System: `design_brand_extract` first -> customize -> `design_save`.
   - 3D WebGL / Three.js scene: `design_scaffold { template: "3d" }` + `get_skill { id: "3d-and-generative-craft" }`.
   - Custom `.ttf` font: `design_font { action: "build" }` + `get_skill { id: "custom-font-foundry" }`.
   - Website / Slides / Animation / Document: `design_scaffold` with the matching template.
3. **Chunk large files safely**: Never dump >250 lines into a single `write` or `apply_patch`; scaffold first or write in chunks (`append: true`) and refine with `edit`.
4. **Instrument, validate & preview**: Add semantic `data-od-id` targets + `/*EDITMODE-BEGIN*/.../*EDITMODE-END*/`, save reusable parts with `design_component`, run `design_validate`, open live via `design_preview { action: "open", path }`, and call `present`.
