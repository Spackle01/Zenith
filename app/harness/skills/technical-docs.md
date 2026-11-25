---
id: technical-docs
title: Technical documentation
use: Write accurate, task-driven READMEs, API references, tutorials, and developer guides matched directly to verified code
sources: magnus919/agent-skills technical-documentation (MIT); affaan-m/everything-claude-code docs-governance (MIT)
---
Write documentation readers can act on immediately without guessing missing steps or hitting stale flags.

- **One job per document or section:** Separate tutorials (guided learning), how-to guides (accomplish one task fast), conceptual overviews (how parts connect), and references (exhaustive parameters/responses).
- **Working path first:** Open READMEs and integration guides with what it does in one sentence, prerequisites/versions, install steps, and the shortest working example before configuration tables.
- **Verify against real code:** Match every documented file path, CLI flag, env variable, port, endpoint, and JSON response shape directly against implemented files; never document planned or imagined flags.
- **Self-contained code examples:** Give complete runnable commands and payloads with realistic sample inputs and expected output (including common error codes and how to recover).
- **Scannable headings and tables:** Write task-shaped headings ("Configure database backups", not "Backups") and compact option/error tables (`Field | Type | Default | Meaning`) instead of long walls of prose.
- **Run documented commands:** Before finishing, execute the install/start/test commands verbatim on a clean workspace state to verify they succeed.
