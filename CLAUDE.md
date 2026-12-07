# CLAUDE.md

Start here when opening Zenith in Claude Code or another AI coding agent.

- **Read first**: [`AGENTS.md`](./AGENTS.md) (rules, workspace boundaries, file map, and exact verification commands) and [`docs/jev-harness.md`](./docs/jev-harness.md) (Jev auto-injection, `smart_call`, MCP `list_changed`, session handoffs, and Rust RPC contracts).
- **Non-negotiables**:
  - Put tool schemas, routing, gating policy, and handoff logic in Rust (`rust/crates/*`), keeping `app/*.cjs` as thin Electron/runtime adapters.
  - Rebuild `zenith-backend` in release mode (`cargo build --release --manifest-path rust/Cargo.toml --bin zenith-backend`) before running Node or Electron tests—`app/rust-bridge.cjs` executes that release binary directly.
  - Limit Jev/`smart_call` harness work to the three active studios (`base`, `design`, `skillcreator`). Never modify `trader`, `content`, `automation`, or `rust/Cargo.lock` unless asked.
  - Keep static system prompts byte-for-byte invariant for KV-cache efficiency; place dynamic routes, studio resources, and session handoffs in user turn messages or subagent briefs.
- **Quick check loop**:
  1. `cargo test --manifest-path rust/Cargo.toml --workspace`
  2. `cargo build --release --manifest-path rust/Cargo.toml --bin zenith-backend`
  3. `xvfb-run -a npx electron test/jev-harness.test.cjs`
  4. `xvfb-run -a npm test`
