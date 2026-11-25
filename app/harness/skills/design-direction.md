---
id: design-direction
title: Design direction
use: Choose an unmistakable domain look and eliminate AI-slop tells
sources: anthropics/skills frontend-design (Apache-2.0); pbakaus/impeccable (Apache-2.0); Leonxlnx/taste-skill; Nutlope/hallmark; benjitaylor/skills stageshow; nextlevelbuilder/ui-ux-pro-max-skill
---
Pick the visual world before writing a single style:
1. Domain match: ground mood, surface warmth, type pairing and layout mechanics in the subject's world ("anodized audio synth", "botanical field monograph", "Swiss railway timetable") — never a generic "modern SaaS" template.
2. Commit on the board (`board_post`): mood line, 4–6 named hex tokens (with role), type roles, and 1 structural signature.
3. Viewport discipline: hero fits cleanly above the fold (`100svh` / `1440×900`) with zero awkwardly peeking second-section headings; give each band one clear focal point.
4. Asymmetric tension: let content set the grid (5:1 display-to-body contrast, deliberate negative space, unequal column splits) instead of uniform card symmetry.

**Don't ship these tells**
- Type & Copy: Inter/Geist/Roboto/Arial defaults; tracked ALL-CAPS eyebrows above every heading; fake placeholder metrics (`"99.9% Uptime"`, `"10x Faster"`, `"Acme Corp"`, `"Lorem"`, `"Card 1"`); captions or explainer prose beneath UI previews or renders.
- Colour & Surfaces: purple/cyan neon on near-black, gradient headline text, glow halos, uniform muddy grey shadows, glassmorphism blobs over blank grounds, vertical accent stripes on card edges.
- Layout & Motion: hero + 3 identical icon cards, centered pill badge above every title, decorative dot grids, nested cards-in-cards, hover lift on every box, pulsing status dots.

**Instead**
- Write sparse, hyper-real domain copy (`142 ms`, `v2.4.1`, actual filenames/statuses) and authentic miniature UI states rather than empty wireframe rectangles.
- Use flat ink/paper contrast, structural hairlines or deliberate depth, and restrict shaders/canvas loops strictly to interactive tools, games, hardware or 3D scenes.

User wishes win. If a design system or template (`design_get`, `design/<id>/DESIGN.md`) is picked, follow its tokens and rules faithfully even when its signature contrasts with general rules.
