---
id: slide-decks
title: Slide decks
use: Build a presentation that runs in the browser: a scaled stage, one message per slide, navigation, and motion with purpose.
sources: zarazhangrui/frontend-slides (MIT); assertion-evidence slide structure; reveal.js conventions (MIT)
---
A deck in the browser: `index.html` (styles and scripts may sit in files next to it), opened by double-click.

**Stage**
- A fixed stage of 1920×1080 px inside the window, scaled to fit with one `transform: scale()` and centred (letterboxed). Sizes on the stage are in px and never reflow, so every slide looks the same on every screen.
- Slides are sections stacked in the stage. The current one is shown through a class that switches `opacity`, `visibility` and `pointer-events` (not `display`, which kills transitions).
- Nothing scrolls and nothing overflows a slide. Too much content means two slides, never smaller type.

**Slides**
- One message per slide, written as a short sentence that states the point ("Male seahorses carry the young"), with a picture, a number or a diagram as the evidence. Not a topic word with bullets underneath.
- Text budget: a headline of at most 12 words, plus at most 35 words or three short points. Type on the stage: headline 72–120 px, text 28–40 px, captions 20–24 px.
- Vary the layout through the deck: full-bleed picture, split, big number, diagram, quote, comparison. The same layout ten times is a document, not a talk.
- A deck has an arc: an opening that raises a question, a middle that builds, a clear end. Title and closing slides are designed, not left as defaults.
- Real pictures and drawn diagrams from the subject; picture credits on the last slide.

**Moving through it**
- Keys: → ↓ Space PageDown go on; ← ↑ PageUp go back; Home and End; F for full screen. Click or tap on the right and left halves, and swipe on touch. The slide number lives in the address (`#4`) so that reloading keeps the place.
- A thin progress bar or "4 / 10", outside the content.
- A slide may build up in steps: the next key reveals the next element before it changes the slide.

**Motion ("dynamic")**
- One transition for the whole deck (300–500 ms) with direction: forward and back move opposite ways.
- The elements of a slide enter staggered (60–100 ms apart) when the slide becomes current and reset when it is left.
- One or two slides get a special moment: a counter that runs up, a diagram that draws itself, a picture that is revealed. Not every slide.
- Transform and opacity only; `prefers-reduced-motion` is honoured.

**As a team**
- The engine (stage scaling, navigation, progress, transitions) is one file. Each slide is one section with its own id and class prefix (`.s04-…`), in its own file, so that builders of different slides cannot collide. The page loads the slide files in order.
- The engine exposes a small handle for checking, for example `window.Deck = { count, current, go(n) }`, and opening the page at `#n` shows slide n at once (with its entrance finished within a second), so that page_audit with `slides: n` can measure every slide.
