---
id: open-design-resources
title: Open design resources
use: Free fonts, icons, pictures and libraries, and how to ship them
sources: Google Fonts and Fontsource (OFL); Lucide (ISC); Phosphor, Tabler, Heroicons (MIT); Wikimedia Commons; Radix Colors, Open Props (MIT); GSAP; three.js (MIT)
---
Read the licence line before you ship and credit where it asks.

**Type** (SIL Open Font License)
- Google Fonts: link it with a system fallback stack so the page works offline: `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,700&display=swap">`.
- To ship fonts, download the .woff2 with web_fetch save_as into `assets/fonts` and declare `@font-face`. Fontsource: `https://cdn.jsdelivr.net/fontsource/fonts/<family>@latest/latin-400-normal.woff2` (lower case, hyphens: `fraunces`, `manrope`, `plus-jakarta-sans`).

**Icons** (one set, one stroke width; never emoji)
- Lucide (ISC), Phosphor (MIT), Tabler Icons (MIT), Heroicons (MIT); inline the SVG so that it takes `currentColor`.

**Pictures**
- image_search: freely licensed Wikimedia Commons photographs with author and licence; save into `assets/` and credit (a small line or a credits slide). Your own diagrams and shapes as inline SVG: sharper and lighter.

**Colour**
- Radix Colors and Open Props (MIT): tested scales; take the values you need, not the library.

**Motion and 3D** (store the file in `lib/` for pages opened from disk)
- GSAP (free for all use) timelines; Motion (MIT) small animations; three.js (MIT) 3D. CSS transitions and the Web Animations API cover most needs with no library.

**Behaviour**
- Radix Primitives and shadcn/ui (MIT): accessible patterns for menus, dialogs and tabs; follow their keyboard and focus behaviour.
