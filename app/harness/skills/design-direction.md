---
id: design-direction
title: Design direction
use: Choose a look with a point of view and avoid the machine-made tells
sources: anthropics/skills frontend-design (Apache-2.0); pbakaus/impeccable (Apache-2.0); zarazhangrui/frontend-slides (MIT)
---
Pick the look in 5 minutes before coding:
1. Draw from the subject's world, not a generic "modern website".
2. Post three lines on the board: mood ("field notebook of a marine biologist"), 4–6 named hex colours, type roles (display and text).
3. Pick one bold idea (layout, large image treatment or expressive type); keep the rest quiet.
4. Replace each default below with a choice you can justify.

**Don't ship these tells**
- Type: default Inter, Roboto, Arial, Geist or system UI; one italic or coloured word per headline; tracked ALL-CAPS labels above headings; monospace as a "technical" costume.
- Colour: purple-to-blue gradients, gradient text, neon cyan/magenta/acid green on near-black, glow halos, default cream and terracotta.
- Surfaces: glassmorphism, glowing borders, uniform soft grey shadows on cards, thin borders with wide blur, coloured stripes down card sides.
- Layout: everything centred, hero plus three identical icon cards, filler number with a small label, "01 / 02 / 03" without a sequence, pill badge above headline, nested cards, decorative grid backgrounds.
- Motion: uniform fade-and-slide-up, hover lift on every card, pulsing dots, logo marquees.
- Decoration: emoji icons, meaningless borders, numbers or dividers.

**Instead**
- Let content set layout: asymmetry, one dominant element per view, size contrast (5:1 between largest and smallest text is normal).
- One or two distinct typefaces with character.
- Flat colour; depth from layers and overlap, not blur or glow.
- Subject material: photos, diagrams, data, quotes.

User wishes win. If they pick a design system or slide template (`design_get`, `design/<id>/DESIGN.md`), follow its tokens and rules even if they match a tell.
