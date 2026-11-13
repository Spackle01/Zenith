---
id: motion
title: Motion
use: Make a piece feel alive and responsive with a few well-timed movements instead of everything moving.
sources: pbakaus/impeccable (Apache-2.0); vercel-labs/web-interface-guidelines; zarazhangrui/frontend-slides (MIT)
---
"Dynamic" means the piece responds and has rhythm, not that everything moves.

- One authored moment per view: the entrance of the main element, or a transition that explains where things go. The rest appears quietly.
- Motion that answers the user (press, hover, drag, next step) is always welcome; motion that plays by itself needs a reason.
- Durations: 100–150 ms for direct feedback; 150–300 ms for a change of state; 300–500 ms for a change of view or slide; up to 800 ms for the one focal entrance. Leaving is faster than arriving.
- Easing: arrivals `cubic-bezier(0.16, 1, 0.3, 1)` (fast start, soft landing); departures ease-in; movement across the screen ease-in-out. No bounce or elastic by reflex. Linear only for continuous loops.
- Stagger: the elements of a group enter in sequence, 60–100 ms apart, five or six steps at most.
- Animate `transform` and `opacity` only (and `filter` sparingly). Never width, height, top or left; never `transition: all`.
- `transform-origin` sits where the movement physically starts.
- Direction has meaning: forward moves one way, back the other; new things come from where the user acted.
- Ambient motion (drifting particles, slow parallax) stays below attention: slow, low in contrast, pausable. Nothing blinks or pulses.
- Keep 60 frames per second: `will-change` only on what is moving right now; pause loops when the view is hidden (`visibilitychange`, IntersectionObserver).
- `@media (prefers-reduced-motion: reduce)`: replace movement with a short fade and stop ambient loops.
- The user's input can always interrupt an animation; navigation never waits for one to finish.
