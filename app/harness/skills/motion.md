---
id: motion
title: Motion
use: Interruptible, purpose-built UI motion with tactile curves instead of reflex slop
sources: pbakaus/impeccable (Apache-2.0); emilkowalski/skills; jakubkrehel/make-interfaces-feel-better; benjitaylor/skills stageshow
---
"Dynamic" means responsive physics and clear continuity, not everything floating on screen.
- One authored focal entrance or 1–2 tactile micro-moments per screen; never bounce-animate every card in a grid.
- Curves: ALWAYS use strong `ease-out` (`cubic-bezier(0.16, 1, 0.3, 1)`) for entrances, popovers, drawers, and user-triggered opens — never `ease-in` on entrance. Use `ease-in-out` for elements moving/morphing already on screen; exits run ~30% faster than entrances.
- Interruptible physics: prefer CSS transitions and interruptible spring curves over locked keyframe sequences so rapid hovers, clicks, and cancellations feel instant.
- Spatial continuity: anchor `transform-origin` at the trigger or edge where the element emerged; animate directional flow (forward/back) consistently.
- Compositor-only: animate `transform`, `opacity`, and `clip-path` only (`filter` sparingly); never transition `width`, `height`, `top`, `left`, or `all`.
- Timing bands: 100–150 ms micro-presses/hovers; 160–280 ms state changes/menus; 320–500 ms view/stage transitions; stagger sibling items 40–70 ms (cap at 5 items; a slide on a 1920×1080 stage takes the deck's 60–100 ms).
- Scope & safety: pause ambient loops off-screen, honor `@media (prefers-reduced-motion: reduce)` with crisp opacity fades, and never put decorative pulsing dots on static labels.
