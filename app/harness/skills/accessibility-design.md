---
id: accessibility-design
title: Accessibility design
use: Build WCAG 2.2 AA compliance into design tokens, contrast, focus indicators, keyboard navigation, and target sizing
sources: Community-Access/accessibility-agents wcag-guide, contrast-master, keyboard-navigator (MIT)
---
Design accessibility into tokens and layout rules upfront rather than patching ARIA attributes at the end.

- **Color contrast ratios (WCAG 2.2 AA):** Normal body text >= 4.5:1; large text (>= 24px or >= 18.67px bold) >= 3:1; UI borders, active controls, icons, and chart marks >= 3:1 against adjacent background. Verify numerically, especially over gradients or translucent panels.
- **Never color alone:** Pair color status with text labels, icons, patterns, or distinct shapes so red/green color blindness keeps full meaning.
- **Focus visibility (2.4.7 & 2.4.11):** Define a shared `:focus-visible` ring token (>= 2px solid outline with 2px offset and >= 3:1 contrast); never strip outlines (`outline: none`) without a stronger custom replacement; keep focused items uncovered by sticky headers/footers.
- **Pointer target size (2.5.8):** Ensure clickable controls (buttons, tabs, pagination dots, close boxes) occupy at least 24x24 CSS px (prefer 40x40+ px touch targets) with clear gaps.
- **Semantics before ARIA:** Use native `<button>`, `<a>`, `<input>`, `<nav>`, `<main>`, `<header>`, and logical `<h1>`–`<h3>` order; label icon-only controls with `aria-label`.
- **Reduced motion parity:** Include `@media (prefers-reduced-motion: reduce)` in theme CSS so animations collapse safely without hiding content.
