# Zenith Studios Architecture

Each studio in Zenith is self-contained inside `app/studios/<id>/` with its own capabilities, harness routing, system prompt, tools, skills, and renderer UI hooks. Studios stay cleanly separated while sharing atomic building blocks through `app/studios/shared.cjs`.

## Layout

- `registry.cjs` — Ordered master catalog of all studios (`base`, `design`, `trader`, `content`, `automation`), capability flags, and lazy lookup helpers.
- `shared.cjs` — Shared tool/prompt/helper bridge re-exporting Base harness building blocks (`fs`, `shell`, `view`, `images`, `web`, `browser`, `designs`, `skills`, `managers`, `brain`, `plugins`, `decision`, `todo`, `goal`, `present`, `ask_user`). Any studio can import exact pieces it needs from here (or from another studio).
- `base/` — **Base Studio**: Default Zenith multi-agent studio (subagents/swarm, Brain vault, Incognito, orbital stage, Managers Studio, full skill library).
- `design/` — **Design Studio**: Reverse-engineered OpenDesign + Claude Code design/design-system harness + Base agent primitives. Single-agent mode only (no subagents, no Brain mode, no Incognito, no middle orb). Drives the Left Components Board and Middle Preview Board.
- `trader/` — **Trader**: Separated empty template studio with its own isolated `harness.cjs`, `backend.cjs`, and empty left/middle UI panes.
- `content/` — **Content Studio** (placeholder)
- `automation/` — **Automation** (placeholder)

## Adding or Adapting a Studio

1. Create `app/studios/<id>/index.cjs` exporting `{ id, name, placeholder, tagline, capabilities, systemPrompt, defsFor, call, describe, isLooking, skillsDir }`.
2. Reuse any existing toolpacks from `../shared.cjs` (`shared.fs`, `shared.shell`, `shared.web`, `shared.designs`, etc.) or pull helpers from another studio (`../design/...`).
3. Register the studio in `registry.cjs` and mirror its metadata/UI panel in `app/renderer/studios/`.
