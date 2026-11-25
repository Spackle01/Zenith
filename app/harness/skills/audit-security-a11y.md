---
id: audit-security-a11y
title: Security and WCAG audit gate
use: Run final pre-ship security and WCAG 2.2 AA accessibility checks on built apps, APIs, and pages before sign-off
sources: Community-Access/accessibility-agents wcag-guide (MIT); affaan-m/everything-claude-code security-review (MIT)
---
Catch high-severity security exposures and blocking accessibility barriers before the user ever opens the result.

- **Secrets and client exposure scan:** Check built HTML/JS/config and repo files for hardcoded API keys, tokens, credentials, debug endpoints, or `.env` files left inside client-served directories.
- **Injection and boundary checks:** Verify user input rendered to DOM escapes HTML (`textContent` / sanitizer, zero unguarded `innerHTML` on untrusted data), backend SQL uses parameterized queries, uploads validate MIME/path traversal, and auth/ownership checks wrap protected endpoints.
- **Keyboard-only smoke pass:** Tab from page top through every header link, form control, modal/drawer, and footer CTA; confirm visible focus indicator at every stop, Enter/Space activation, Escape closes overlays cleanly, and focus never traps or falls behind sticky bars.
- **Semantics, labels, and landmarks:** Confirm one `<main>`, valid heading nesting without skipped levels, `<label>`/`aria-label` on every input and icon-only button, meaningful `alt` on informative images (`alt=""` on decorative), and `aria-live` on dynamic status alerts.
- **Contrast and reduced motion check:** Flag low-contrast text (< 4.5:1) or controls (< 3:1), tiny hit targets (< 24x24 px), and animations missing `prefers-reduced-motion`.
- **Rank issues strictly:** Classify exploitable leaks / XSS / missing auth as Rank 1 blockers, keyboard traps / broken labels as Rank 2, minor contrast/polish as Rank 3.
