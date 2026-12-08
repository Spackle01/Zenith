---
id: frontend-composition
title: Frontend composition and wiring
use: Assemble multi-file web apps cleanly with deterministic load order, explicit view states, event delegation, and offline safety
sources: affaan-m/everything-claude-code frontend-patterns (MIT); vercel-labs/agent-skills composition-patterns (MIT)
---
Wire independent components, sheets, and logic scripts into a single cohesive web application that opens cleanly without runtime surprises.

- **Deterministic asset load order:** Load theme tokens CSS -> base layout CSS -> feature CSS, and shared constants/helpers before the scripts that call them (classic scripts in order, or `defer`). A page opened from disk gets no ES modules, import maps or `fetch` of local files: browsers block them on `file://`. Open it from disk the way the user will, and over local HTTP when it is served.
- **Single source of visual truth:** Every section uses only published `:root` tokens and shared component classes from the Design Manager; reject inline duplicate palettes or mismatched spacing.
- **Wire all four view states:** Every dynamic list, feed, search, or form handles loading, populated, empty (clear helpful action), and error (recoverable message) views seamlessly.
- **Composition via slots/callbacks, not booleans:** Parameterize reusable panels/cards with content/callbacks rather than proliferating fragile flag combinations (`isCompactPrimaryNoHeader`).
- **Delegate dynamically mounted events:** Attach listeners on stable parent containers or clean up previous listeners during re-renders so repeated interactions never stack duplicate handlers or leak memory.
- **Guard initialization carefully:** Wait once on DOM readiness, recover corrupted localStorage JSON with `try/catch`, and surface a clear status fallback instead of blank screens.
