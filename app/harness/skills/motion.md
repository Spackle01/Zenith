---
id: motion
title: Motion
use: Motion in pages and apps, not films: a few well-timed movements instead of everything moving
sources: pbakaus/impeccable (Apache-2.0); vercel-labs/web-interface-guidelines; zarazhangrui/frontend-slides (MIT)
---
"Dynamic" means the piece responds and has rhythm, not that everything moves.
- One authored moment per view: the main element's entrance, or a transition that explains where things go; the rest appears quietly. Motion that answers the user (press, hover, drag, next step) is always welcome; motion that plays by itself needs a reason.
- Durations: 100–150 ms for feedback; 150–300 ms for a change of state; 300–500 ms for a view or slide; up to 800 ms for the one focal entrance. Leaving is faster than arriving.
- Easing: arrivals `cubic-bezier(0.16, 1, 0.3, 1)`; departures ease-in; movement across the screen ease-in-out; linear only for continuous loops. No bounce or elastic by reflex.
- Stagger a group 60–100 ms apart, five or six steps at most.
- Animate `transform` and `opacity` only (`filter` sparingly): never width, height, top or left, never `transition: all`. `transform-origin` sits where the movement physically starts.
- Direction means something: forward one way, back the other; new things come from where the user acted. Input always interrupts; navigation never waits for an animation.
- Ambient motion (drifting particles, slow parallax) stays slow, low in contrast and pausable; nothing blinks or pulses.
- 60 frames per second: `will-change` only on what moves right now; pause loops when the view is hidden (`visibilitychange`, IntersectionObserver).
- `@media (prefers-reduced-motion: reduce)`: a short fade instead of movement, ambient loops stopped.
