# Jev Harness, `smart_call`, and Session Handoff Architecture

This document describes how Zenith selects, injects, refreshes, and persists agent capabilities across `base`, `design` (Open CoDesign), and `skillcreator`.

> Excluded studios (`trader`, `content`, `automation`) stay outside `jevRouter.ACTIVE_STUDIOS` and are intentionally untouched.

## End-to-End Turn Flow

```text
1. Load prior workspace handoff (if new non-incognito main session)
   └─► prepend "[Zenith Previous Session Handoff]" to user message (sys prompt stays invariant)
2. Build inventory & query Jev (/v1/systemone) or offline fallback
   ├─► source === "jev" -> set opts.jevRouted = true (suppress loose heuristic regex unlocks)
   ├─► inject unlocked groups/tools + fetch CoDesign resource bodies (markLoaded dedup)
   └─► prepend "[Zenith Jev Route]" summary to user message (or subagent brief)
3. Model runs with `smart_call({ need })` at tool index 0
   ├─► `smart_call` resolves plain-English needs, exact names, skills, resources, "list", "previous session handoff"
   └─► Direct gated tool calls check `harness.policy.can_auto_unlock`; legal calls unlock transparently
4. Live MCP notification
   └─► `mcp-bridge.cjs` advertises `tools.listChanged: true` and emits `notifications/tools/list_changed`
5. Turn end (non-incognito, non-plan, non-cancelled, non-empty)
   └─► `harness.handoff.save` writes FNV-1a workspace handoff (`7d` TTL)
```

## `smart_call` Contract

- **Schema** (`rust/crates/zenith-tools/src/tool_defs.rs`): Single property `{ need?: string }` so models describe what they want in plain language (`"browse docs"`, `"search the web"`, `"export_artifact and brand:linear"`, `"list skills"`, `"previous session handoff"`).
- **Position**: Index `0` in `assembleDefs` (both plan and normal modes) and `SMART_CALL` prompt guidance across `base`, `design`, `skillcreator`, and swarm orchestrator briefs (`rust/crates/zenith-swarm/src/orchestrator/brief.rs`).
- **Backward compatibility**: `parse_smart_call` also still accepts legacy `{ action, intent, unlock_tools, include, load_skills }`.
- **Zero-duplication formatting**: `format_smart_call_result` merges newly unlocked tools/groups into canonical `injectedTools` / `injectedGroups`, skips re-emitting skills/resources already marked loaded, and delegates reading external skills cleanly.

## Jev vs. Offline Routing & Tool Groups

- **Jev live authority (`jevRouted: true`)**:
  - `decode_jev_route` parses Jev scores (threshold `>= 0.55`) plus explicit `/commands`, installed/loaded skill unlocks, and `priorHandoffGroups` continuity—without forcing regex keyword overrides.
  - `studio_tool_policy` (`rust/crates/zenith-harness/src/policy.rs`) honors `jevRouted: true` by keeping heuristic regex flags (`browser`, `web`, `webResearch`, `design`, `skills`, `plugins`, `managers`, `portions`, `decision`, `shell`, `design_lib`, `scaffold`, `tweaks`, `ui_kit`, `export`, `research`, `github_import`, `manage`) off unless Jev, explicit `/commands`, subagent `decision` (`role != "main"`), or explicit user unlock enabled them.
- **Offline fallback (`source === "offline"`)**: Uses regex heuristics when Jev `/v1/systemone` is unavailable.
- **Per-studio groups**:
  - `base`: Core keeps `smart_call` at index 0 plus workspace essentials. Gated groups are `web_research` (`web_search`, `web_fetch`, `image_search`), `web` (`page_check`, `page_audit`), `jobs` (`job_output`, `job_input`, `job_kill`), `browser` (`browser_open`..`browser_close`), `design` (`design_list`, `design_get`, `design_use`, `design_save`), `skills` (`skill_save`), `plugins` (`plugin_list`, `plugin_read`, `plugin_write`, `plugin_reload`, `connect_mcp`), `managers` (`manager_list`..`manager_open`), `portions` (`team_portions`), and `decision` (`decision_ask`).
  - `design`: Open CoDesign studio keeps core inspection/kit tools and gates `shell` (`shell`, `job_output`, `job_input`, `job_kill`), `web` (`web_search`, `web_fetch`, `image_search`), `design_lib` (`design_list`, `design_get`, `design_use`, `design_save`), `scaffold`, `tweaks`, `ui_kit` (`decompose_to_ui_kit`), and `export` (`export_artifact`). CoDesign resources selected by Jev (`brand:*`, kits, tokens) have bodies loaded into `[Zenith Jev Route]` and tracked via `designTools.markLoaded`.
  - `skillcreator`: Keeps `smart_call` at index 0 alongside skill creation workflow tools, gating `research` (`web_search`, `web_fetch`, `github_search`), `github_import` (`skill_import_github`), and `manage` (`skill_rename`, `skill_delete`).

## Auto-Unlock & Live MCP Refresh

- **Transparent auto-unlock**:
  - `callStudioTool` (`app/chat.cjs`) and `swarm.call` (`app/swarm.cjs`) consult `harness.policy.can_auto_unlock` whenever a tool is currently gated.
  - Legal calls for the active studio, role, `plan`, `solo`, and `hasDecision` state unlock and execute immediately without failing the turn. Privileged unlocks remain blocked in `plan` mode and restricted `worker` roles.
- **Background job auto-unlock**: `harness.policy.unlock_from` detects background `shell` job starts and automatically unlocks `job_output`, `job_input`, and `job_kill`.
- **MCP `list_changed`**:
  - `app/engine.cjs` tracks per-caller tool signature (`bridgeToolSigs`) inside `ensureBridge`.
  - `app/harness/mcp-bridge.cjs` declares `capabilities: { tools: { listChanged: true } }` in `initialize` and sends `notifications/tools/list_changed` whenever `tools/call` changes the unlocked tool signature.
  - `zenith-codex` (`build_claude_spec`) configures `--allowedTools mcp__zenith__*` so Claude CLI immediately permits newly unlocked Zenith tools.

## Workspace Session Handoff

- Implemented in `rust/crates/zenith-harness/src/handoff.rs` (`SessionHandoff`).
- Keys handoffs per workspace via FNV-1a hex hash, expiring entries older than 7 days.
- Skipped for `incognito: true`, `plan` turns, automation turns, cancelled turns, or empty replies.
- Loaded at the start of a fresh session into the user message (`[Zenith Previous Session Handoff]`) while preserving static system prompt KV-cache invariance, and accessible anytime via `smart_call({ need: "previous session handoff" })`.

## Rust JSON-RPC Reference

All methods are registered in `rust/crates/zenith-backend/src/dispatch.rs`:

- `harness.smart_call_defs` — Returns `{ smart_call }` definition(s).
- `harness.jev.inventory` — Builds studio group/skill/resource inventory (`ACTIVE_STUDIOS` only).
- `harness.jev.format_listing` — Formats compact inventory listing for Jev `/v1/systemone` or `"list"` replies.
- `harness.jev.build_request` — Constructs Jev routing request payload including `priorHandoff` and `alreadyLoaded`.
- `harness.jev.decode_route` — Decodes Jev response (`>= 0.55` threshold, explicit command groups, handoff continuity).
- `harness.jev.route_offline` — Deterministic offline fallback routing when Jev is unreachable.
- `harness.jev.resolve_unlocks` — Maps plain-English / exact tokens to canonical groups, tools, skills, and resources.
- `harness.jev.parse_smart_call` — Normalizes `{ need }` or legacy `smart_call` parameters.
- `harness.jev.format_smart_call_result` — Formats deduplicated `smart_call` JSON response.
- `harness.jev.format_route_note` — Formats `[Zenith Jev Route]` note (including loaded CoDesign resources).
- `harness.policy.unlock_from` — Unlocks tools triggered by skill reads or background `shell` job starts.
- `harness.policy.studio_tool_policy` — Computes allowed tool flags honoring `jevRouted`.
- `harness.policy.can_auto_unlock` — Validates safe transparent unlock for direct gated tool calls.
- `harness.policy.guard_pre` / `harness.policy.guard_post` / `harness.policy.guard_drop` — Pre/post tool guardrails.
- `harness.handoff.save` — Persists `SessionHandoff` for workspace.
- `harness.handoff.load` — Loads non-expired workspace `SessionHandoff`.
- `harness.handoff.format_note` — Formats bounded (`<= 900` chars) `[Zenith Previous Session Handoff]` banner.
