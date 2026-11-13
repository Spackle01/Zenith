---
id: open-design-resources
title: Open design resources
use: Free, openly licensed fonts, icons, pictures and libraries, and how to ship them with a piece.
sources: Google Fonts and Fontsource (OFL); Lucide (ISC); Phosphor, Tabler, Heroicons (MIT); Wikimedia Commons; Radix Colors, Open Props (MIT); GSAP; three.js (MIT)
---
Free material that lifts a piece above the default look. Read the licence line before you ship and credit where the licence asks for it.

**Type** (SIL Open Font License)
- Google Fonts: link in the page, always with a system fallback stack so that the page still works offline: `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,700&display=swap">`.
- To ship fonts with the piece, download the .woff2 files with web_fetch and save_as into `assets/fonts` and declare them with `@font-face`. Fontsource serves them at `https://cdn.jsdelivr.net/fontsource/fonts/<family>@latest/latin-400-normal.woff2` (family in lower case with hyphens: `fraunces`, `manrope`, `plus-jakarta-sans`).

**Icons** (one set, one stroke width; never emoji as icons)
- Lucide (ISC), Phosphor (MIT), Tabler Icons (MIT), Heroicons (MIT). Put the SVG inline so that it takes `currentColor`.

**Pictures**
- image_search finds freely licensed photographs on Wikimedia Commons with author and licence. Save them into `assets/` and credit them (a small line or a credits slide).
- Simple diagrams and shapes you draw yourself as inline SVG: sharper and lighter than any picture.

**Colour**
- Radix Colors and Open Props (both MIT) offer tested scales; take the values you need, not the whole library.

**Motion and 3D** (store the file in `lib/` for pages opened from disk)
- GSAP (free for all use) for timelines; Motion (MIT) for small animations; three.js (MIT) for 3D.
- CSS transitions and the Web Animations API cover most needs without any library.

**Behaviour to learn from**
- Radix Primitives and shadcn/ui (both MIT) show accessible behaviour for menus, dialogs and tabs; follow their patterns for keyboard and focus.
