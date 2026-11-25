---
id: architecture-boundaries
title: Architecture boundaries and ADRs
use: Define clean module ownership, dependency direction, explicit seams, and brief decision records for multi-part builds
sources: Jeffallan/claude-skills architecture-designer (MIT); vercel-labs/agent-skills composition-patterns (MIT); magnus919/agent-skills adr-authoring (MIT)
---
Design module boundaries so parallel builders never step on each other's files or couple domain rules directly into UI/transport glue.

- **Strict one-way dependency flow:** Separate core domain models/rules from IO adapters (storage, network) and presentation views; UI/routes import domain, never the reverse, and circular imports are forbidden.
- **Narrow explicit interfaces:** Expose minimal typed/documented functions and events per module (`createOrder(input) -> Order | Error`); keep internal helpers and mutable state private.
- **File ownership before parallel fan-out:** Assign every shared file (entry HTML, shared types/constants, theme tokens) to one owner and lock its exported shapes before downstream workers start coding.
- **Record non-obvious decisions briefly (ADR):** When choosing storage, framework, state sync, or protocol shape, note in 4 lines: context, chosen option, rejected alternative + why, and cost to reverse later.
- **Resist speculative abstraction:** Extract a shared helper only for real duplication or a published boundary; never build plugin architectures or enterprise wrappers the brief did not ask for.
