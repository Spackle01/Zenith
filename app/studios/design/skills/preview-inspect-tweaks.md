---
id: preview-inspect-tweaks
title: Preview Inspect & Live Tweaks
use: Instrument HTML artifacts for Preview Board element inspection and live token tweaking
sources: OpenDesign Inspect Picker & /*EDITMODE*/ Tweaks protocol
---
Design Studio's Middle Preview Board supports two signature interactive modes inherited from OpenDesign & Claude Design:

**1. Inspect Mode (`data-od-id`)**
- Attach unique `data-od-id="kebab-case"` identifiers to `main`, `header`, `nav`, `section`, `aside`, `footer`, `h1`–`h6`, interactive `button`/`a`/`input`/`select`, and distinct repeated cards (`plan-card-pro`).
- Omit `data-od-id` on tiny dividers, pure icon wrappers, or spacers.
- Use `design_preview { action: "inspect", path }` to read the active artifact's element map before making targeted revisions.

**2. Live Tweaks (`/*EDITMODE-BEGIN*/.../*EDITMODE-END*/`)**
- Define primary design variables inside a single JSON object wrapped cleanly:
  ```js
  const TWEAK_DEFAULTS = /*EDITMODE-BEGIN*/{
    "accent": "#2563eb",
    "radius": 10,
    "density": 1,
    "dark": false
  }/*EDITMODE-END*/;
  ```
- Bind those keys via a tiny helper that updates `:root` CSS variables (`--accent`, `--radius-md`) or `document.body.classList.toggle('dark', Boolean(t.dark))` when applied so user adjustments on the Preview Board reflect instantaneously, and persist via `design_preview { action: "tweak", path, tweaks }`.
