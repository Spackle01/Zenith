---
id: e2e-browser-qa
title: End-to-end browser QA
use: Verify live web apps and flows using resilient selectors, real readiness checks, console/network gates, and reproducible traces
sources: testdino-hq/playwright-skill (MIT); affaan-m/everything-claude-code e2e-testing (MIT); obra/superpowers systematic-debugging (MIT)
---
Test built web pages and apps like a real user trying to break them, catching silent runtime errors alongside visual glitches.

- **Assert zero runtime errors automatically:** Treat any uncaught `pageerror`, `console.error`, failed local script/image request (`status >= 400`), or unhandled promise rejection during interaction as a concrete defect.
- **Drive real interactive flows:** Click visible controls, submit forms with valid + invalid inputs, toggle filters/tabs, test empty states, resize between desktop (`1280x800`) and mobile (`390x844`), and reload to verify persisted state.
- **Wait on real readiness, never blind sleeps:** Synchronize after navigation/clicks on visible UI state changes, network idle, or target DOM assertions rather than fixed `sleep(1000)` waits that hide race bugs.
- **Prefer user-facing selectors:** Target semantic roles, labels, headings, and visible text (`getByRole`, `getByLabel`) so tests catch unlabeled buttons or inaccessible controls automatically.
- **Measure overflow and media:** Verify `document.documentElement.scrollWidth <= window.innerWidth`, all `<img>` have `complete && naturalWidth > 0`, and fonts loaded cleanly offline (`file://` or local server).
- **Write minimal repro for owners:** Report failing URL/action step, expected behavior, observed DOM/console error, and screenshot crop without editing files owned by builders unless trivial/safe per manager rules.
