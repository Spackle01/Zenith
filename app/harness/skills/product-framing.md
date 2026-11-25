---
id: product-framing
title: Product framing
use: Turn an open request into clear goals, constraints, non-goals, and testable acceptance criteria before execution
sources: obra/superpowers brainstorming (MIT); Jeffallan/claude-skills feature-forge (MIT)
---
Bridge a brief creative request and concrete building without over-engineering or inventing unasked scope.

- **User job and outcome:** Name who uses the result, the primary action in the first 30 seconds, and the concrete artifact or state that proves success.
- **Explicit boundaries (In / Out):** List everything the user asked for (mandatory) alongside explicit non-goals so builders do not drift into unrequested dashboards, auth, or extra pages.
- **Compare 2–3 real options once:** For open design or structure decisions, weigh materially different shapes (e.g., single-page narrative vs. interactive workbench), pick one, and state why.
- **Testable acceptance criteria (When / Expected):** Write 3–6 observable checks covering the happy path, empty/error states, and offline/viewport constraints rather than vague adjectives ("fast", "clean").
- **Assumption discipline:** Take the smallest reasonable default for unstated details, label it clearly, and preserve freedom inside component internals.
- **Invariants first:** State the fixed data model, visual rules, or timing budgets that downstream managers must not violate.
