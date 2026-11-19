---
id: visual-qa
title: Visual checks by measurement
use: Find visual defects by measuring (overflow, overlap, contrast, broken pictures, misplaced 3D), then look once
sources: WCAG 2.2 contrast definition; vercel-labs/web-interface-guidelines; pbakaus/impeccable (Apache-2.0)
---
Run page_audit across views (`slides: N` or `views: [...]`), plus 1280×720 if small screens matter. Judge flags for real harm (faint decorative page numbers may be intentional).

Measure via page_check (`getBoundingClientRect()`, `getComputedStyle()`):
- Clip/overflow: `scrollWidth > clientWidth`, `scrollHeight > clientHeight`, `document.documentElement.scrollWidth > innerWidth`. Boxes stay in stage/window; no non-nested text overlap.
- Minimums: text 16 px (20 px on 1080 px slides), targets 24 px.
- Contrast `(L1 + 0.05) / (L2 + 0.05)` from computed `color` and actual background: ≥4.5 text, ≥3 large; plain area/scrim on images.
- Images/canvas: broken `img.complete && img.naturalWidth === 0`; stretched >2% without `object-fit`; empty views or undrawn canvases.
- Flag repeated layouts, placeholders ("Lorem", "TODO", "Title here"), design-direction tells. Recheck motion at 1.5 s: full opacity, on-stage, no needless motion.
- 3D: `new THREE.Box3().setFromObject(part)` vs shared sizes/anchors; grounded, in view.

Look once via page_check (`screenshot: true`) for balance and flaws numbers miss.
