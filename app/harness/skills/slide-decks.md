---
id: slide-decks
title: Slide decks
use: A browser presentation: scaled stage, one message per slide, navigation, motion
sources: zarazhangrui/frontend-slides (MIT); assertion-evidence slide structure; reveal.js conventions (MIT)
---
A deck in the browser: `index.html` (styles and scripts may sit beside it), opened by double-click.

**Stage**
- A fixed 1920×1080 px stage inside the window, scaled to fit with one `transform: scale()` and centred (letterboxed). Stage sizes are px and never reflow, so every screen shows the same deck.
- Slides are sections stacked in the stage; the current one shows through a class that switches `opacity`, `visibility` and `pointer-events` (not `display`, which kills transitions).
- Nothing scrolls, nothing overflows: too much content means two slides, never smaller type.

**Slides**
- One message per slide as a short sentence that states the point ("Male seahorses carry the young"), with a picture, a number or a diagram as evidence; not a topic word with bullets underneath.
- Text budget: headline at most 12 words, plus at most 35 words or three short points. On the stage: headline 72–120 px, text 28–40 px, captions 20–24 px.
- Vary the layout: full-bleed picture, split, big number, diagram, quote, comparison. The same layout ten times is a document, not a talk.
- An arc: an opening that raises a question, a middle that builds, a clear end; title and closing slides designed, not left as defaults. Real pictures and drawn diagrams from the subject; picture credits on the last slide.

**Moving through it**
- Keys: → ↓ Space PageDown go on; ← ↑ PageUp go back; Home and End; F for full screen. Click or tap the right and left halves, swipe on touch. The slide number lives in the address (`#4`), so reloading keeps the place.
- A thin progress bar or "4 / 10", outside the content. A slide may build up in steps: the next key reveals the next element before it changes the slide.

**Motion**
- One transition for the whole deck (300–500 ms) with direction: forward and back move opposite ways.
- A slide's elements enter staggered (60–100 ms apart) when it becomes current and reset when it is left.
- One or two slides get a special moment (a counter that runs up, a diagram that draws itself, a picture revealed), not every slide. Transform and opacity only; `prefers-reduced-motion` honoured.

**As a team**
- The engine (stage scaling, navigation, progress, transitions) is one file. Each slide is one section with its own id and class prefix (`.s04-…`) in its own file, so builders of different slides cannot collide; the page loads the slide files in order.
- The engine exposes a small handle for checking, for example `window.Deck = { count, current, go(n) }`, and `#n` shows slide n at once (entrance finished within a second), so page_audit with `slides: n` can measure every slide.
