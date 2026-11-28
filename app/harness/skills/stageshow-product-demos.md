---
id: stageshow-product-demos
title: Stageshow Faux Product UI & Demos
use: Use when building faux/mocked product UI illustrations, marketing hero product shots, feature cards, bento grids, or cursor-driven product walkthrough animations.
tags: ui, product-demo, illustration, animation, bento, marketing, stageshow, cursor
triggers: faux ui, product demo, product shot, animated cursor, walkthrough animation, feature card ui, bento grid, stageshow
sources: benjitaylor/skills stageshow (MIT)
---
Build miniature product UI that reads as a real product, simplified to what the viewer needs, framed with intent, where every motion has a cause.

Avoid the 5 Failure Modes
- **Too much**: real text in every row looks generated; budget 3–7 real strings for the focal story and use varied-width placeholder `Bar`s (60/45/70/52%) for supporting rows (never bars where the eye lands).
- **Wireframe**: keep recognizable product chrome, icons, and real hierarchy—never two gray blobs and a button.
- **Boxed**: never shrink a whole window into a card with even air on all four sides or float it on a tinted plate; let the window fill `>= 2/3` of the stage and bleed filler off an edge while keeping focal UI inside.
- **Flat / Bland**: build depth with lighter surface steps on dark themes (not drop shadows), honor the brief's character, and ban generic AI clichés (sparkles, purple AI themes, hand-drawn icons, letter-in-square invented logos).

Typography & Optical Alignment
- Use real UI sizes (`11–15px`) scaled by the stage; never `7px` micro-text or real `<h1>`–`<h6>` headings inside a faux app.
- Trim labels/badges/avatars (`text-box: trim-both cap alphabetic`), hang currency signs outside centered numeric boxes, and match nested radii (`outerRadius = innerRadius + padding`).
- Keep `>= 12px` word insets from edges and `8–12px` fixed gaps (never sloppy `space-between` touching).

Choreography & Verification Gate
- Plan 3–5 beats + payoff in 10–16s; animate relationships (a new row pushes siblings down; never hard-swap elements); measure cursor targets dynamically via `rect()`, never hard-code pixels.
- Set the `poster` frame first (the single frame showing the payoff cleanly for thumbnails and reduced motion) and ship a redesigned `compact` mobile variant (~358px), not a scale-down.
- Film a contact sheet / keyframe sequence and check for layout overlaps, tight insets, text clipping, and loop seam jumps before handoff.
