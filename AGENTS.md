# Zenith Agent Guide

Authoritative pickup guide for coding agents and future AI sessions working in this repository.

## Architecture & Source-of-Truth Boundaries

- **Rust-first harness**: `zenith-backend` (`rust/crates/*`) owns tool schemas, Jev routing, `smart_call` argument parsing and result formatting, studio tool policies, auto-unlock checks, session handoff persistence, swarm orchestration, and Codex/Claude CLI launch specs.
- **Thin JS adapters (`app/*.cjs`, `app/harness/*.cjs`)**: Hold only Electron UI, HTTP transport (`app/decision.cjs`), filesystem/workspace runtime state, MCP stdio IPC, and legacy bridge wiring. Put new logic in Rust first, then call it over `app/rust-bridge.cjs`.
- **Release binary rule**: `app/rust-bridge.cjs` executes `rust/target/release/zenith-backend`. After any edit under `rust/`, you **must** rebuild `zenith-backend --release` before Node or Electron tests will observe the change.
- **Active vs. excluded studios**: Changes to Jev routing, `smart_call`, and harness gating apply **only** to `base`, `design`, and `skillcreator` (`jevRouter.ACTIVE_STUDIOS`). Do **not** modify `trader`, `content`, `automation`, `rust/Cargo.lock`, or excluded studio crates unless explicitly asked.
- **KV-cache invariance**: Static system prompts must stay byte-for-byte identical across turns in the same mode and workspace. Inject dynamic capability routes (`[Zenith Jev Route]`), studio resources, and prior session handoffs (`[Zenith Previous Session Handoff]`) into user messages or subagent briefs—never into the system prompt.

## Capability Injection & `smart_call` Pipeline

1. **Tool index 0**: `smart_call` is placed at index 0 across core and plan tool definitions in `base`, `design`, and `skillcreator`, using a single primary parameter `{ need?: string }` (legacy fields `action`, `intent`, `unlock_tools`, `include`, `load_skills` remain accepted for backward compatibility).
2. **Upfront Jev auto-injection**: At turn/subagent start, `jev_router` queries Jev `/v1/systemone` (`app/decision.cjs`) with tool groups, skills, studio resources, `alreadyLoaded`, and `priorHandoff`.
   - When Jev responds (`source === 'jev'`, `jevRouted: true`), loose heuristic regex flags in `studio_tool_policy` are suppressed so Jev decides what is injected.
   - Explicit `/commands`, user-installed/loaded skill triggers (`unlock_from`), and background `shell` job starts still unlock safely.
3. **Just-in-time `smart_call({ need })`**: Plain-English needs, exact tool/group/skill/resource names (e.g. `export_artifact and brand:linear`), `"list"` / `"list skills"`, and `"previous session handoff"` are resolved in Rust (`parse_smart_call`, `resolve_unlocks`, `format_smart_call_result`) with zero duplicate skill/resource bodies.
4. **Transparent auto-unlock**: Calling a legal gated tool directly in `callStudioTool` (`app/chat.cjs`) or `swarm.call` (`app/swarm.cjs`) checks `harness.policy.can_auto_unlock` and unlocks automatically unless blocked by role (e.g. `worker`) or `plan` mode.
5. **Live MCP refresh**: `app/engine.cjs` and `app/harness/mcp-bridge.cjs` track per-caller tool signatures, advertise `capabilities.tools.listChanged: true`, emit `notifications/tools/list_changed` on unlocks, and launch Claude CLI with `--allowedTools mcp__zenith__*`.
6. **Workspace Session Handoff**: `zenith-harness/src/handoff.rs` stores per-workspace FNV-1a handoffs (`7d` TTL), injects `[Zenith Previous Session Handoff]` on fresh non-incognito sessions, and serves `smart_call({ need: "previous session handoff" })`.

## Key File Map

| Area | Primary Files |
|---|---|
| Tool schemas | `rust/crates/zenith-tools/src/tool_defs.rs` |
| Jev router & `smart_call` | `rust/crates/zenith-harness/src/jev_router.rs`, `app/harness/jev-router.cjs` |
| Gating & auto-unlock policy | `rust/crates/zenith-harness/src/policy.rs`, `app/harness/index.cjs` |
| Session handoff | `rust/crates/zenith-harness/src/handoff.rs`, `app/chat.cjs` |
| Prompts & descriptions | `rust/crates/zenith-harness/src/{prompts.rs,describe.rs}`, `rust/crates/zenith-studios/src/{codesign.rs,skillcreator.rs}` |
| Swarm & Codex specs | `rust/crates/zenith-swarm/src/orchestrator/*`, `app/swarm.cjs`, `rust/crates/zenith-codex/src/{chat.rs,engine.rs}` |
| Live MCP stdio bridge | `app/engine.cjs`, `app/harness/mcp-bridge.cjs` |
| JSON-RPC dispatch | `rust/crates/zenith-backend/src/dispatch.rs` |
| Architecture & RPC spec | `docs/jev-harness.md` |

## Build & Verification Commands

```bash
# 1. Rust workspace tests (must pass with 0 warnings)
cargo test --manifest-path rust/Cargo.toml --workspace

# 2. Rebuild release backend (required before Node/Electron tests!)
cargo build --release --manifest-path rust/Cargo.toml --bin zenith-backend

# 3. Headless full suite (Node unit tests + Electron integration tests)
xvfb-run -a npm test

# Targeted harness verification
xvfb-run -a npx electron test/jev-harness.test.cjs
xvfb-run -a npx electron test/harness.test.cjs
```

- **Windows cross-compile** (when building installer binaries): `cargo build --release --manifest-path rust/Cargo.toml --target x86_64-pc-windows-gnu --bin zenith-backend` (verify `.cargo/config.toml` / toolchain first).

## Current Continuity State

- Active feature branch: `feat/jev-rust-harness` (branched off `4336b4b`).
- Full Jev + `smart_call` + MCP `list_changed` + workspace session handoff implementation lives here; inspect `docs/jev-harness.md` and `git log -n 5` at session start.
