---
id: docs-and-tooling
title: Repo docs and tooling hygiene
use: Set up clean scripts, READMEs, env templates, ignores, and linters verified by real command execution
sources: magnus919/agent-skills technical-documentation (MIT); affaan-m/everything-claude-code docs-governance (MIT)
---
Leave every project easy for a human or fresh agent to understand, install, configure, and test on the first run.

- **Exact verified quickstart README:** Open with project purpose, runtime prerequisites, exact install command, required env vars, start command, URL/entry point, and test command — tested verbatim from the workspace root.
- **Clean `.env.example` and `.gitignore`:** List every required configuration variable in `.env.example` with safe placeholder descriptions (never real tokens/keys), and ignore build outputs, `node_modules`, logs, local `.db` files, and `.env*` secrets.
- **Deterministic runnable scripts:** Ensure `package.json` / `Makefile` exposes predictable `start`, `dev`, `test`, and `lint` scripts with pinned dependency versions rather than floating `*` ranges or dead entries.
- **No unrequested bloat:** Add only tooling that matches the stack already built (do not bolt heavy linters/build chains onto plain static HTML unless requested).
- **Document ownership boundaries:** Note folder roles briefly so future contributors know where content, theme tokens, app logic, and tests live.
