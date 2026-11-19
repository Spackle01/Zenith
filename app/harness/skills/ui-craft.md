---
id: ui-craft
title: Interface craft
use: States, focus, feedback and wording that make an interface feel finished
sources: vercel-labs/web-interface-guidelines; pbakaus/impeccable (Apache-2.0)
---
- Keyboard for all actions + `:focus-visible` rings; nothing essential hover-only.
- Hit areas ≥24 px (≥44 px touch) despite smaller visuals.
- States: rest, hover, active, focus, disabled (hover/active > rest contrast); loading buttons keep label + indicator.
- Feedback ≤100 ms, progress >300 ms; confirm destructive actions or undo.
- Action labels ("Save changes", not "OK"/"Submit"); errors give what, why, next (no apologies/`!`). Design empty, loading, error states.
- Click-to-focus `<label>` per field, mobile inputs 16 px, allow paste/zoom. Native `button`, `a`, `label`, `input`, `dialog` before ARIA.
- Image dimensions + `alt`; hide decor from screen readers. Crisp border + shadow (translucent on dark); `inner radius = outer − padding`.
- Check widths: 375, 768, 1280, 1920 px.
