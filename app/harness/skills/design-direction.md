---
id: design-direction
title: Design direction
use: Choose a look with a point of view before any code, and keep the result from reading as machine-made.
sources: anthropics/skills frontend-design (Apache-2.0); pbakaus/impeccable (Apache-2.0); zarazhangrui/frontend-slides (MIT)
---
Decide the look before anyone writes code. A design without a decision behind it comes out as the average of everything, and that average is what people recognise as machine-made.

**Method (five minutes, then build)**
1. Name the subject's own world: what does it look and feel like there? Take the look from that, not from "modern website".
2. Write the direction in three lines: a mood in a few words (for example "field notebook of a marine biologist"), 4–6 named colours with hex values, the type roles (display and text). Post it on the board.
3. Spend the boldness in one place: one strong idea (an unusual layout, one large image treatment, one typeface with character). Everything else stays quiet so that it shows.
4. Check the plan against the tells below and replace every default with a choice you can give a reason for.

**Tells of machine-made design: do not ship these**
- Type: Inter, Roboto, Arial, Geist or system UI as the "choice"; one italic or coloured word in every headline; ALL-CAPS tracked-out labels above headings; monospace as a "technical" costume.
- Colour: purple-to-blue gradients; gradient text; neon cyan, magenta or acid green on near-black; glow halos behind content; cream with terracotta as the safe default.
- Surfaces: glassmorphism; glowing borders; the same soft grey shadow under every card; a thin border plus a wide blur; a coloured stripe down the side of cards.
- Layout: everything centred; a hero with three identical icon cards; a big number with a small label as filler; "01 / 02 / 03" where there is no sequence; a pill badge above the headline; cards inside cards; decorative grid backgrounds.
- Motion: the same fade-and-slide-up on every block; hover lift on every card; pulsing dots; logo marquees.
- Decoration: emoji as icons; borders, numbers and dividers that carry no information.

**What to do instead**
- Let the content set the layout: asymmetry, one dominant element per view, real size contrast (a 5:1 step between the largest and the smallest text is normal).
- One or two typefaces with character, clearly different from each other.
- Flat, confident colour areas; depth from layering and overlap, not from blur and glow.
- Real material from the subject: photographs, diagrams, data, quotes.

The user's own wishes win over this list: if they ask for neon, make the best neon there is. A design they picked (a design system or a slide template: `design_get` reads it, `design/<id>/DESIGN.md` holds it) is the direction: skip the method above and take its tokens and rules as they are, even where they match a tell.
