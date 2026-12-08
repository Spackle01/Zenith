# Zenith V2 Rust Harness Upgrade & Optimization Plan

> **Status**: **Phases 1–4 COMPLETE & VERIFIED** (all 10 ranks implemented one change per commit, strict workspace Clippy + Rust tests + Node regression suites passing, Before vs. After benchmarks recorded in §6).  
> **Engine**: `rust/crates/*` (Zenith V2 Rust workspace)  
> **References**:
> - **OpenCode** (`anomalyco/opencode` @ `104bda5`, MIT) — TypeScript architecture rewritten idiomatically in Rust
> - **Codex** (`openai/codex` @ `dd6d2c3`, Apache-2.0) — `codex-rs` Rust crates adapted directly where applicable

---

## 1. What OpenCode & Codex Do Better Than Zenith

### 1.1 Agent Loop (Turn Structure, Streaming, Retries, Stop Conditions)

| Area | OpenCode (`104bda5`) | Codex (`dd6d2c3`) | Zenith Current State |
|---|---|---|---|
| **Streaming tool execution** | Forks each tool fiber **as soon as `tool-call` arrives on the SSE stream**, running tools in parallel with remaining model output (`packages/core/src/session/runner/step.ts:138-166`). | Streams items via `FuturesOrdered`, dispatching parallel read-only tools under an `Arc<RwLock<()>>` (`codex-rs/core/src/tools/parallel.rs:60,148-198`). | Waits for the entire API stream to finish (`app/engine.cjs:198`), then runs `runCalls()` in batches of up to 8 (`app/engine.cjs:214-228`). |
| **Parallelism gating** | Per-tool concurrency + cooperative cancellation (`step.ts:109-120`). | Explicit `supports_parallel_tool_calls()` per `ToolExecutor` + `RwLock` read/write lock (`parallel.rs:60`). | `app/harness/index.cjs:115` calls **non-existent RPC `harness.parallel`** (masked only because `chat.cjs`/`swarm.cjs` pass `swarm.parallel`). |
| **Doom-loop & error-streak guards** | Structured step outcomes (`Completed`, `Retry`, `RecoverFull`, `Compacted`, `OutputLimit`), max-steps enforcement (`step.ts:30-40,122-123`). | Terminal vs retryable classification (`responses_retry.rs:35-44`), server `Retry-After` deadline enforcement (`:143-145,181-184`). | `post_call_guard()` (`zenith-swarm/src/orchestrator/runtime.rs:1253-1313`) is **advisory-only** (warns at repeat 3/5 and `err_streak == 2`), never blocks runaway loops, and skips non-solo `main`. |
| **Dynamic output-token cap** | `outputLimit()` fits `max_tokens` to remaining context window headroom (`session/model-request.ts:96-104`), preventing strict-provider rejections. | Tracks remaining window via `context_window_token_status` and exposes `get_context_remaining` tool (`core/src/tools/handlers/get_context_remaining.rs:93-100`). | Fixed `max_tokens.unwrap_or(8192)` (`zenith-swarm/src/wires.rs:425`); no window-fit clamp. |

### 1.2 Tools (Schemas, Edit/Patch, Truncation)

| Area | OpenCode (`104bda5`) | Codex (`dd6d2c3`) | Zenith Current State |
|---|---|---|---|
| **Tool schema size & discovery** | Model-aware tool policy (`tool/model-policy.ts`) + concise tool guidance injected only for active tools (`session/system-prompt.ts:9-28`). | **4-pass JSON Schema compactor** (`codex-rs/tools/src/json_schema/compaction.rs:17-46`, 5 KB cap: strip descriptions -> drop `$defs` -> collapse depth >= 3 -> prune compositions) + **deferred `tool_search`** (`codex-rs/tools/src/tool_search.rs:14-132`). | Injects full schemas for **all** tool groups (including MCP/plugin schemas of unbounded size) on every turn (`app/harness/index.cjs:23-43`, `zenith-tools/src/tool_defs.rs`). `skill_get`/`skill_save` are duplicated in two crates (`tool_defs.rs` & `zenith-harness/src/runtime.rs:315-347`). |
| **Edit tool matching & miss hints** | **3-tier LF-view matcher** (exact -> Unicode smart-quote/dash/NBSP -> trailing-whitespace line match), **LCS line-ending preservation** for mixed CRLF/LF files, and **`missHint()`** (detects already-applied `newString` or votes on closest 12 numbered lines) (`tool/plugin/edit.ts:45-239`). | 4-pass `seek_sequence` (`apply-patch/src/seek_sequence.rs:12-111`). | `edit` (`zenith-tools/src/fs_tools.rs:490-564`) is **exact-only** (fails on smart quotes/trailing spaces, forcing extra re-reads) and `find_nearest_line` returns only 1 line (`:527`). `apply_patch` (`zenith-codex/src/patch.rs:254-308`) has 4-pass matching but skips `verify_read_fresh`. |
| **Output truncation & spill-to-disk** | Global 2,000-line / 50 KiB **UTF-8 grapheme-safe** truncation with **automatic spill-to-disk** + 7-day retention (`tool-output.ts:13-143,208-220`), returning `[showing lines 1-N of M; full output saved to <path>]`. | Token/byte middle truncation with `Warning: truncated output (original token count: ...)` + **MCP JSON-size-aware truncation** (`codex-rs/utils/output-truncation/src/lib.rs:54-163`). | Global `fit_result()` (`zenith-harness/src/runtime.rs:43-71`) spills at 40k UTF-16 units (30k head + 6k tail), **but `ShellManager` (`zenith-tools/src/shell_tools.rs:511-520`) drops the head completely (`0` head + 30k tail) with no spill-to-disk**, losing initial compiler/test errors. MCP tool outputs are not size-bounded before JSON wrapping. |

### 1.3 Context Engineering & Prompt Caching (Top Priority)

| Area | OpenCode (`104bda5`) | Codex (`dd6d2c3`) | Zenith Current State |
|---|---|---|---|
| **Stable system prompt prefix** | Ultra-minimal **16-line static `system.txt`** (`session/runner/prompt/system.txt:1-16`); dynamic updates go into synthetic user/system-update messages, never mutating the prefix. | Splits static prefix from dynamic `WorldStateUpdate` fragments (`core/src/session/world_state.rs:53-83`, `context_manager/updates.rs:20-48`), appending diffs as new items so the KV prefix cache stays hot. | `app/studios/base/index.cjs:15-17` injects **query-dependent `compactSkillList(opts.skillQuery)` and dynamic `team` roster into the middle of the system prompt**, busting the prompt cache whenever matched skills or roster change. `app/harness/index.cjs:117` also passes wrong keys to `harness.environment` (telling Windows agents they are on `Linux (), shell bash, date .`!). |
| **Anthropic / provider cache breakpoints** | Explicit cache-lifetime tracking (`CACHE_LIFETIME = 5m`, `CACHE_MARGIN = 30s`) + **hysteresis image pruning** (`boundImages` triggers at 25 MiB -> trims to 15 MiB so prefix stays identical between cuts, `session/model-request.ts:50-51,223-250`). | Deterministic UUIDv5 synthetic IDs (`normalize.rs:19,162-169`) so retries/resumes never mutate model-visible IDs and break cache reuse. | `zenith-swarm/src/wires.rs:420-451` puts `cache_control: ephemeral` on `system` and last turn, **but NOT on the `tools` array** (which is huge and static!). `deterministic_synthetic_id` in `zenith-codex/src/history.rs:21-27` exists as **dead code** (unwired). `compact_history()` mutates old messages in-place on every round once over threshold, thrashing the prefix cache. |
| **Compaction & overflow recovery** | **Background precomputed compaction** (`session/compaction.ts:160-173,347-350`) + **graduated transcript shrinking** (`OUTPUTS_CLIPPED -> OUTPUTS_REMOVED -> USER_ONLY -> OMITTED`, `SHRINK_STEPS = [0.85, 0.7, 0.5, 0.35]`) + crisp structured checkpoint template (`Objective / Requirements / Decisions / Work State / Next Move / Relevant Files <=15 / Important Context`, `:175-248`) + incremental checkpoint update prompt. | Inline auto-compaction with `retained_tool_outputs` (`compact_retained_tool_outputs.rs`) and `PreCompact`/`PostCompact` hooks (`compact.rs:200-240`). | Tier 1 `compact_history()` (`zenith-codex/src/history.rs:189-416`) uses a fixed 320k-char threshold (not model-window-aware!), no graduated shrink levels, no hysteresis (re-compacts every round once > 320k), and `P.COMPACT` (`zenith-harness/src/prompts.rs:144-157`) lacks incremental checkpoint reconciliation. |
| **Project instructions (`AGENTS.md`)** | Lazy per-directory discovery on `read`, injected as **durable synthetic messages** with metadata ledger so they aren't duplicated and auto-re-inject after compaction (`session/instructions.ts:40-113`, `tool/plugin/read.ts:163-187`). | `AGENTS.override.md` precedence + explicit byte budget with truncation warnings (`core/src/agents_md.rs:45-196`). | `zenith-vcs/src/agents_md.rs` loads `ZENITH.md`/`AGENTS.md` + `nested_notes()` on FS calls, but lacks `AGENTS.override.md` and `CLAUDE.md` fallback, and does not re-inject nested notes after compaction wipes them from visible history. |

### 1.4 Feedback Loops

- **OpenCode**: Auto-runs project formatters after edits (`formatter.ts:57-98`) and surfaces edit diffs + miss hints directly in tool results (`tool/plugin/edit.ts:197-239`).
- **Codex**: `diagnostics` crate (`codex-rs/diagnostics/src/lib.rs`) for runtime health gauges, plus structured exec output with exit code + duration + token-aware truncation.
- **Zenith**: Has visual web QA (`page_check` / `page_audit`), **but zero post-edit code feedback** (no optional lint/syntax/check hook after `edit`/`write`/`apply_patch`, and no compact unified diff returned from `edit` to confirm exact lines changed).

### 1.5 Safety & State

- **OpenCode**: Composable permission lattice (`permission/policy.ts:27-113`: `override` / monotone `restrict` / `fallback`, `deny > ask > allow`) + **shadow Git tree snapshots** (`snapshot.ts:102-230`) enabling instant per-step `files`, `diff`, and selective `restore` (undo) without touching `.git`.
- **Codex**: `ToolOrchestrator` approval -> sandbox -> retry-with-escalation (`core/src/tools/orchestrator.rs:114-220`) and `execpolicy` rule engine (`codex-rs/execpolicy`).
- **Zenith**: Binary `turbo` vs `ask` mode with **no command classifier / destructive-command guard**; `TurnTracker` (`zenith-vcs/src/changes.rs:433-470`) captures `BeforeFile` snapshots for every edited file **and then discards them in `finish()`** instead of supporting undo/revert!

### 1.6 Engine Cleanup, Active Bugs & Duplication

1. **Active Bug (`app/harness/index.cjs:117` vs `zenith-backend/src/dispatch.rs:3240-3246`)**: `harness.environment` receives `{ root, isWindows, hasRoot }`, while Rust reads `{ platform, release, date, root, seePrompt }` — Windows agents are told they are on Linux with `bash` and empty date.
2. **Active Bug (`app/harness/index.cjs:115`)**: Calls non-existent `harness.parallel` RPC.
3. **Duplicated code across crates**:
   - `SKIP_DIRS` / `IGNORE` lists maintained in **4 separate files** (`fs_tools.rs`, `workspace_map.rs`, `changes.rs`, `agents_md.rs`).
   - Path canonicalization / verbatim-prefix stripping / `is_inside` / `clip_chars` duplicated across `fs_tools.rs`, `changes.rs`, `orchestrator/mod.rs`, `harness/runtime.rs`, `codex/engine.rs`, and `zenith-core/src/textutil.rs`.
   - `skill_get` / `skill_save` schemas defined twice (`zenith-tools/src/tool_defs.rs` & `zenith-harness/src/runtime.rs:315-347`).
4. **Dead code**: `TurnFileTracker` (`zenith-codex/src/patch.rs:459-491`), `deterministic_synthetic_id` (`zenith-codex/src/history.rs:21-27`), and `remap_body()` (`zenith-swarm/src/wires.rs:551-578`).
5. **Unnecessary `serde_json::Value` cloning & O(N) rescans**: Repeated `.chars().count()` and full-Vec `Value` clones in `history.rs` and `wires.rs`.

---

## 2. Ranked Upgrade Plan

Each change is scoped to **one clean commit**, preserves all existing public RPC / JS / `test/*` contracts, and keeps `--locked` (`Cargo.lock` unchanged).

| Rank | Change | Target Files & Ref | Expected Gain | Effort | Risk |
|---|---|---|---|---|---|
| **1** | **Fix `harness.environment` & `harness.parallel` RPC bugs** — accept both `{ platform, release, date, root, seePrompt }` and `{ root, isWindows, hasRoot }` in `dispatch.rs`, omit volatile `date` from the static system prompt (move to dynamic turn context if needed), and wire `harness.parallel` to `zenith-harness` read-only classifier. | `zenith-backend/src/dispatch.rs`, `zenith-harness/src/runtime.rs`, `app/harness/index.cjs` | **Quality**: High (fixes Windows/PowerShell confusion)<br>**Tokens**: Low (stable prefix)<br>**Speed**: Low (correct parallel batching) | **S** | **Low** |
| **2** | **Prompt-cache stabilization (static system prefix + Anthropic `tools` breakpoint + deterministic synthetic IDs)** — (a) reorder `systemPrompt` in `app/studios/base/index.cjs` so static instructions (`standing`, `TEAM`/`SOLO`, `WORK`, `BASE`, `environment`, `projectNotes`) form an unbroken prefix and query-dependent `compactSkillList` + dynamic `team` roster move to the suffix (or first-turn user context); (b) add `cache_control: { type: "ephemeral" }` on the last Anthropic tool definition in `zenith-swarm/src/wires.rs:438-451`; (c) wire `deterministic_synthetic_id` in `zenith-codex/src/history.rs` (adapted from Codex `normalize.rs:162-169`). | `app/studios/base/index.cjs`, `zenith-swarm/src/wires.rs`, `zenith-codex/src/history.rs`<br>*Ref*: Codex `normalize.rs` (Apache-2.0), OpenCode `system.txt` (MIT) | **Tokens**: **Very High** (30–60% cached input token reduction on multi-turn coding)<br>**Speed**: Medium (faster TTFT on cache hits)<br>**Quality**: Neutral | **S** | **Low** |
| **3** | **Compact oversized tool schemas (MCP & plugin tools) + deduplicate `skill_*` defs** — port Codex's 4-pass `compact_large_tool_schema` (5 KB budget: strip nested descriptions -> drop `$defs` -> collapse depth >= 3 -> prune compositions) into `zenith-codex/src/engine.rs` (`function_schemas`) and remove duplicate `skill_tool_defs()` in `zenith-harness/src/runtime.rs`. | `zenith-codex/src/engine.rs`, `zenith-harness/src/runtime.rs`<br>*Ref*: Codex `codex-rs/tools/src/json_schema/compaction.rs` (Apache-2.0) | **Tokens**: **High** (saves 2k–15k tokens/turn when MCP/plugins are enabled)<br>**Quality**: Medium (less schema noise)<br>**Speed**: Low | **S** | **Low** |
| **4** | **Upgrade `edit` tool with 3-tier fuzzy matching, LCS line-ending preservation & multi-line `missHint()`** — port OpenCode's `matchView` (exact -> Unicode smart-quote/dash/NBSP -> trailing-whitespace line match), LCS `withRegionEndings`, and whitespace-voting `missHint` (already-applied check + up to 12 closest numbered lines) into `zenith-tools/src/fs_tools.rs`. Also enforce `verify_read_fresh` option cleanly and return concise +/- line summary. | `zenith-tools/src/fs_tools.rs`<br>*Ref*: OpenCode `tool/plugin/edit.ts` (MIT), Codex `seek_sequence.rs` (Apache-2.0) | **Quality**: **High** (far fewer failed edits)<br>**Tokens**: **High** (eliminates retry + full re-read round trips)<br>**Speed**: Medium (fewer turns) | **M** | **Low** |
| **5** | **Head+Tail truncation + spill-to-disk for `ShellManager` & MCP output bounding** — replace tail-only truncation in `zenith-tools/src/shell_tools.rs:511-520` with head+tail truncation (e.g. 8 KiB head + 22 KiB tail, preserving initial compiler/test errors AND final summary) + spill full output to `spillDir` (like OpenCode `tool-output.ts`), plus add Codex-style JSON-budget-aware truncation (`truncate_mcp_tool_result`) for MCP outputs in `zenith-tools/src/mcp.rs`. | `zenith-tools/src/shell_tools.rs`, `zenith-tools/src/mcp.rs`, `zenith-codex/src/truncation.rs`<br>*Ref*: OpenCode `tool-output.ts` (MIT), Codex `output-truncation/src/lib.rs` (Apache-2.0) | **Quality**: **High** (models stop missing root-cause errors at top of build logs)<br>**Tokens**: Medium (bounded MCP results)<br>**Speed**: Medium (fewer re-runs) | **M** | **Low** |
| **6** | **Hysteresis-based compaction, image bounding, graduated overflow shrinking & structured checkpoint prompt** — (a) add hysteresis to `compact_history()` in `zenith-codex/src/history.rs` (trigger at high-water mark, compact down to low-water target so it doesn't re-mutate history & bust cache on every subsequent turn); (b) port OpenCode's hysteresis `boundImages()` (25 MiB -> 15 MiB) for vision turns; (c) add graduated shrink levels (`OUTPUTS_CLIPPED -> OUTPUTS_REMOVED -> USER_ONLY`) on `400/413` overflow retries; (d) upgrade `P.COMPACT` in `zenith-harness/src/prompts.rs` with OpenCode's structured checkpoint template + incremental update reconciliation; (e) add dynamic `outputLimit` calculation in `zenith-codex/src/engine.rs`. | `zenith-codex/src/history.rs`, `zenith-codex/src/engine.rs`, `zenith-harness/src/prompts.rs`, `app/engine.cjs`<br>*Ref*: OpenCode `session/compaction.ts`, `session/model-request.ts` (MIT) | **Tokens**: **Very High** (prevents cache thrashing + tighter checkpoints)<br>**Quality**: **High** (better long-session continuity, fewer overflow crashes)<br>**Speed**: Medium | **M** | **Med** |
| **7** | **Hard doom-loop & error-streak circuit breaker + `AGENTS.override.md` / `CLAUDE.md` support** — (a) upgrade `post_call_guard()` in `zenith-swarm/src/orchestrator/runtime.rs` to cover all roles (including `main`), escalate repeated identical calls (warn at 3, hard-block at 5 with actionable message), and escalate consecutive tool errors (hint at 2, block repeat at 4); (b) add `AGENTS.override.md` precedence and `CLAUDE.md` fallback + compaction-safe nested-note re-injection in `zenith-vcs/src/agents_md.rs`. | `zenith-swarm/src/orchestrator/runtime.rs`, `zenith-vcs/src/agents_md.rs`<br>*Ref*: OpenCode `instruction-discovery.ts` (MIT), Codex `agents_md.rs` (Apache-2.0) | **Quality**: Medium (stops stuck loops & picks up repo conventions)<br>**Tokens**: **High** on failure cases (cuts runaway loops)<br>**Speed**: Medium | **S** | **Low** |
| **8** | **Command safety classifier (`execpolicy`-lite) & turn-level file undo/revert** — (a) add a fast Rust command risk classifier in `zenith-tools/src/shell_tools.rs` (classifies safe read-only commands for auto-allow in `ask` mode, and flags destructive patterns like `rm -rf /`, `git reset --hard`, `git push --force`, `format` even in `turbo` mode when guard is enabled); (b) retain `TurnTracker`'s `BeforeFile` map across turns (ring buffer of last N turns) in `zenith-vcs/src/changes.rs` and expose a `vcs.changes.revert` RPC for instant per-file or per-turn undo. | `zenith-tools/src/shell_tools.rs`, `zenith-vcs/src/changes.rs`, `zenith-backend/src/dispatch.rs`<br>*Ref*: OpenCode `permission/policy.ts`, `snapshot.ts` (MIT), Codex `execpolicy` (Apache-2.0) | **Quality**: **High** (safe undo + fewer unnecessary prompts in `ask` mode)<br>**Speed**: Medium (auto-allow safe read-only shell commands)<br>**Tokens**: Neutral | **M** | **Med** |
| **9** | **Optional post-edit lightweight syntax/lint feedback hook** — add an opt-in, fast, timeout-bounded (`<= 2s`) post-edit checker in `zenith-tools/src/fs_tools.rs` (e.g. JSON/TOML syntax validation in pure Rust with zero subprocess cost, plus optional configured formatter/linter command per extension like OpenCode's `formatter.ts`), appending any syntax error directly to the `edit`/`write`/`apply_patch` tool response so the model fixes broken JSON/TOML/syntax immediately without an extra shell round trip. | `zenith-tools/src/fs_tools.rs`<br>*Ref*: OpenCode `formatter.ts` (MIT) | **Quality**: Medium (catches broken JSON/TOML immediately)<br>**Tokens**: Low–Medium (eliminates syntax-fix turns)<br>**Speed**: Low | **S** | **Low** |
| **10** | **Engine cleanup & hot-path optimization** — (a) consolidate the 4 duplicated `SKIP_DIRS` lists and duplicated path/text helpers (`strip_verbatim`, `is_inside`, `clip_chars`, `one_line`) into `zenith-core`; (b) delete dead code (`TurnFileTracker`, unused `remap_body`); (c) eliminate redundant `Value` clones and repeated `.chars().count()` scans in `zenith-codex/src/history.rs` and `zenith-swarm/src/wires.rs`; (d) split `zenith-backend/src/dispatch.rs` into domain submodules (`dispatch/codex.rs`, `dispatch/tools.rs`, `dispatch/swarm.rs`, etc.) for maintainability. | `zenith-core`, `zenith-tools`, `zenith-vcs`, `zenith-codex`, `zenith-swarm`, `zenith-backend` | **Speed**: Medium (lower CPU/allocs per RPC)<br>**Quality**: High (maintainability, zero drift)<br>**Tokens**: Neutral | **M** | **Low** |

---

## 3. What We're Skipping (and Why)

| Idea | Source | Why We're Skipping It |
|---|---|---|
| **OS-level process sandboxing** (Seatbelt / Bubblewrap / Windows AppContainer) | Codex `codex-rs/sandboxing`, `windows-sandbox-rs` | Requires platform-specific native syscalls/crates not in Zenith's `--locked` `Cargo.lock` and deep OS privilege integration; high risk on Windows Electron packaging. Command-level classification + `ask` mode covers the practical 80/20 safely. |
| **Full LSP server fleet** (spawning `rust-analyzer`, `tsserver`, `pyright` per workspace) | OpenCode `lsp/` | Heavy RAM/startup cost inside a desktop Electron app, complex lifecycle management, and requires language-server binaries on user machines. Lightweight built-in JSON/TOML validation + opt-in formatter/check command gives fast feedback with zero bloat. |
| **OpenAI Responses WebSocket transport & native server-side compaction** | Codex `websocket-client`, `compact_remote_v2.rs`; OpenCode `model-transport.ts` | Zenith's HTTP transport currently lives in Electron `net.fetch` (`app/engine.cjs`) and `Cargo.lock` has no `reqwest`/`tokio-tungstenite`. Adding a new Rust HTTP/WS stack is out of scope for `--locked` harness optimization. |
| **Full Effect-TS / SQLite event-sourced session store rewrite** | OpenCode `database/`, `session/sql.ts` | Would break Zenith's JSON chat persistence and `test/*` contracts with no token/speed gain. |
| **V8 / JS Code Mode sandbox** | Codex `code-mode-runtime`, OpenCode `codemode/` | Huge complexity + binary size bloat for marginal gain over parallel direct tool calls. |
| **Shadow Git repo snapshots** | OpenCode `snapshot.ts` | Spawning `git` processes per turn is slow on Windows and fails on non-git folders; Zenith's existing in-memory `TurnTracker` (`BeforeFile`) already works on both git and non-git workspaces and only needs retention + a `revert` RPC. |

---

## 4. Phase 4 Verification Plan (Proposed Benchmark Tasks)

To measure before vs. after objectively, we will run a repeatable Rust/Node benchmark harness (capturing **input tokens, cached tokens, output tokens, turns, tool calls, wall time, and pass/fail**) across these **4 representative tasks** (please confirm or swap any of these):

1. **Multi-file targeted edit & refactor**: Add a new helper + update 3 call sites across `rust/crates` (measures `edit` miss-rate, prompt-cache hit ratio, and turns).
2. **Debug a failing build/test with large output**: Trigger a verbose `cargo test` failure (>40 KB output) and fix the root cause (measures head+tail shell truncation + spill-to-disk effectiveness).
3. **Long multi-turn investigation with MCP/plugin schemas enabled**: 12+ turn codebase exploration & edit session crossing compaction threshold (measures schema compaction, cache stability across turns, and hysteresis compaction).
4. **Error-recovery / messy-file edit**: Edit a CRLF file containing typographic quotes/trailing whitespace and fix an intentional JSON config typo (measures 3-tier fuzzy `edit`, `missHint`, and post-edit JSON syntax feedback).

---

## 5. Open Questions Before Phase 3

1. **Approve the plan?** Confirm if you'd like me to proceed with Ranks 1–10 in order (one change per commit, `cargo build` + `cargo test` + `cargo clippy -- -D warnings` passing after each commit).
2. **Public API rule**: Your last rule line was cut off at `"Don't change the engine's public API without"` — I am assuming **"without preserving backward compatibility / asking first"**. Let me know if you want any stricter rule.
3. **Benchmark tasks**: Confirm the 4 proposed tasks in §4 (or provide your preferred 3–5 tasks). Note: if you want live-LLM token numbers in Phase 4, let me know which configured provider/model to run against (or if you prefer deterministic offline/replay benchmarks on the Rust engine + exact token/byte/cache-prefix metrics).

---

## 6. Phase 4 Verification: Before vs. After Results

Measured deterministically against the release `zenith-backend.exe` (`x86_64-pc-windows-gnullvm`) before Rank 1 (`f0683d8`) and after Rank 10 (`894f575`) on the exact same 4 tasks:

| Task | Metric | Before | After | Delta |
|---|---|---|---|---|
| **Task 1: Multi-turn prompt-cache & Windows env** | Succeeded | `false` | **`true`** | **Fixed** |
| | Uncached input tokens (6 turns) | 8,037 | **5,204** | **-35.3%** |
| | System prefix stability across turns | 71.1% | **85.6%** | **+14.5 pp** |
| | Windows/PowerShell env correct | `false` (`Linux/bash`) | **`true`** | **Fixed** |
| | Wall time | 176.5 ms | 218.1 ms | +41.6 ms |
| **Task 2: Verbose build failure (>50 KB)** | Succeeded (root cause + summary preserved) | `false` | **`true`** | **Fixed** |
| | Turns / Tool calls | 2 / 2 | **1 / 1** | **-50%** |
| | Root-cause error at line 1 preserved | `false` | **`true`** | **Fixed** |
| | Full output spilled to disk | `false` | **`true`** | **Fixed** |
| | Output tokens | 7,507 | 7,550 | +0.6% |
| | Wall time | 1,312.9 ms | 1,475.3 ms | +162.4 ms |
| **Task 3: Heavy MCP schemas (12 tools) + 14-turn compaction** | Succeeded | `false` | **`true`** | **Fixed** |
| | Tool schema tokens per turn | 48,596 | **14,696** | **-69.8% (-33,900 tok/turn)** |
| | Avg history tokens (rounds 15–18) | 76,693 | **43,906** | **-42.8%** |
| | Prefix mutations across 4 rounds | 0 | 0 | Stable |
| | Wall time | 90.0 ms | **65.4 ms** | **-27.3%** |
| **Task 4: Messy CRLF edit + missHint + JSON check** | Succeeded | `false` | **`true`** | **Fixed** |
| | Turns / Tool calls | 4 / 5 | **2 / 5** | **-50% turns** |
| | Fuzzy edit (smart quotes + trailing spaces) | `false` | **`true`** | **Fixed** |
| | CRLF line endings preserved | `true` | `true` | Preserved |
| | `missHint` closest numbered lines shown | 1 | **3** | **3x context** |
| | Broken JSON caught without shell round trip | `false` | **`true`** | **Fixed** |
| | Wall time | 14.0 ms | 35.4 ms | +21.4 ms |

### Regression & Build Verification
- **Strict Clippy**: `cargo clippy --workspace --all-targets --all-features --locked -- -D warnings` — **0 warnings, 0 errors**.
- **Rust Test Suites**: `zenith-core` (16/16), `zenith-codex` (15/15), `zenith-harness` (5/5), `zenith-tools` (15/15), `zenith-vcs` (5/5), `zenith-swarm` (4/4) — **60/60 passed**.
- **Node Regression Suites**: `test/startup.test.cjs` (6/6), `test/wires.test.cjs` (17/17), `test/orb.test.cjs`, `test/engine-asar.test.cjs`, `test/mcp-command.test.cjs`, `test/portions.test.cjs` — **52/52 passed**.
- **Contract Safety**: `test/*` completely untouched; all existing public Rust/RPC/JS APIs preserved.

## 7. Harness Cleanup: Speed and Quality (2026-11-28)

A pass over everything an agent receives (system prompts, tool definitions, the environment block, skills) and over the round trip to the backend.

### Speed
- **Prompt cache stays warm.** The system prompt ranked the skill list against the latest message, so it changed every turn and dropped the cached history on Anthropic wires. It now lists skills against a fixed query, and the matches for the request travel with that user message (`requestNote` in `app/studios/base/index.cjs`, used by `app/chat.cjs`).
- **No team for focused work.** The lead had two choices: answer in the reply or start a team. A bug fix, a change in one area, one file or one command now has its own tier: goal_set, read, change, one real check, answer.
- **Fewer wasted steps.** goal_set goes in the same step as the first other calls. Team builds in an existing codebase may take one parallel look first, so the plan names real files.
- **30-second hang fixed.** A lone UTF-16 surrogate in a request (for example a cut emoji in tool output) made the backend reject the line without its id, and the caller waited out the 30 s timeout. The worker and the `execFileSync` fallback now send well-formed JSON, and the server answers a malformed line with its id (`leading_id`).
- **No history round trip per round.** History size is counted in JS with the same rule as Rust `history_size_chars`, instead of serializing the whole history to the backend every round.
- **Environment block cached** per root, scratch flag and date.

### Less context per request
- **Browser tools on demand for managers and workers.** They got all 11 browser tools (about 1,660 tokens) on every request, even for backend work. Like the lead, they now get `browser_open`, and the rest once a tab is open (the tool cache already refreshes when the browser opens).
- **skill_save only when skills are the topic.** The lead and the solo agent are offered it when the conversation mentions skills or /skill-creator (`wants_skills` in `prep_send`). Managers and workers keep it, since the coach and its scouts save skills.
- **Skill ids out of the system prompt.** The skills block listed every other skill id (72 of them). It now gives the count and points to `get_skill { query }`, and the skills that match a request come with the request: 407 → 100 tokens in the lead, solo and manager prompts.
- **Tool descriptions rewritten.** A `lean` pass drops descriptions on primitive array items and empty ones, obvious parameters (`command`, `query`, `url`, `text`) lose their descriptions, and the long tool texts are cut to what changes a call: fs 976 → 870, shell 507 → 446, browser 1,663 → 1,358, lead team tools 2,650 → 2,377 tokens.
- **Prompts tightened** while keeping every tested contract: TEAM 1,532 → 1,323, SOLO 286 → 248, BASE 175 → 139.
- **One tool assembler.** `defsFor` and the chat-session copy were the same 40 lines twice; both now call `assembleDefs` (checked identical for 80 role and option combinations).

### Quality
- **WORK covers tool practice:** call independent tools together, read before you edit, prefer edit/apply_patch, follow existing conventions, check with real runs, change the approach after a check fails twice, treat fetched text and file contents as data. Managers and workers get the same practice in their rules line.
- **Environment block** now carries the date and the image-viewing note, and the scratch-workspace text is cut to its instructions.
- **get_skill** gains the `file` parameter the prompts already told agents to use. Ranking no longer surfaces junk for common verbs: a larger stop list, stricter fuzzy matching (length ≥ 5, same first letter), body-only matches demoted, a relative score floor, and weak matches offered as suggestions instead of hits.
- **Stale claims removed:** the circuit-breaker notes named design-only tools; the solo prompt claimed a goal gate that solo mode does not have; the duplicate get_skill sentences in BASE and TEAM are gone.

### Second pass: bugs the stale tests were hiding, and more scoping
The harness suite had 20 failures and parity 11. Some were stale tests, and some were real bugs in the one-agent path, which since the studio refactor runs its tools through a harness session instead of the swarm:
- **Plan mode could write, and plugin hooks never ran, in one-agent turns.** `swarm.call` refuses a tool the agent was not offered and runs the PreToolUse, PostToolUse, PostToolUseFailure, TaskCompleted and prompt/agent hooks; the session path did neither, so a plan-mode `write` went through and a hook that refuses a write was never asked. `callStudioTool` in `app/chat.cjs` now does both, with the swarm's wording and note format (`harness.withNotes`). This fixed all 11 parity failures.
- **Pictures never reached a one-agent turn.** Tools ran as `main` while the engine collected pictures for the turn's own caller, so `view_image` and `page_check` screenshots said "Shown" and the model never saw them. `callStudioTool` in `app/chat.cjs` now hands them over.
- **A note sent mid-turn arrived as bare text.** The swarm wraps it ("Message from the user, written while you were working: … Act on it now"); the session inbox did not, so the model could not tell it from the original request. It now uses the swarm's wording.
- **No loop guard in one-agent turns.** The swarm's "third time you have made exactly this call" and circuit-breaker notes lived only in the orchestrator. The session (`sCall` in `app/harness/index.cjs`) now gives the same notes in the same result shape.
- **Prompt and agent hooks ran on a stale model, or not at all, in one-agent turns.** They took the swarm's `mainModel`, which only `swarm.begin` sets. The turn's model now travels in the hook context (`app/hooks.cjs`, `app/swarm.cjs`).
- **An agent hook in a one-agent turn read the wrong folder.** Its `read`, `glob` and `grep` ran through the swarm's harness, which only `swarm.begin` points at the turn's folder, so a one-agent turn in another project had its hook read the last team turn's folder. The hook context now carries the turn's folder (`workRoot`), and an agent hook whose folder differs runs its read-only tools in a session at that folder (`setAsk` in `app/swarm.cjs`). The harness test now runs the one-agent hook case from a different folder than the swarm's.
- **The lead's tool cache ignored the conversation scope.** The cache key left out the scope flags, so after a later message asked for the design, plugin, browser or skill tools, the lead kept the old list. The key now includes them.
- **`skill_get` → `get_skill` finished.** Prompts, presets and skills still told agents to call `skill_get`, which the swarm refused as "not available here". Every mention now says `get_skill`, and the swarm accepts the old name as the same tool. The built-in skill-creator skill told agents to call `skill_tree` and `skill_validate`, which only the Skill Creator studio has, and never mentioned `skill_save`; it now says how to save.
- **`team_portions` only for batch jobs.** The tool (460 tokens) and its job-kind line in TEAM are offered once the conversation sounds like the same work on many items (`portions` in `prep_send`, generous on purpose, English and German).
- **Browser tools for browsing, not for building.** Words such as "website", "form", "login" or ".html" turned on all ten `browser_*` tools (about 1,190 tokens) for every web build. They now turn on for URLs, localhost, browser, click, navigate, scrape, screenshot, "log in to" and "fill out". `browser_open` stays offered, and the rest come once a tab is open.

### Third pass: tools that wait until the work needs them
Every role and studio was measured, not only the lead and the solo agent (`allsets.cjs`: each role's and each studio's tool list for a plain request). The biggest remaining costs were tools most requests never use:
- **The page checks** (`page_check` + `page_audit`, 556 tokens) went to every agent on every request, a bug fix in a library or a plain question included. They now come with web work (`web` in `prep_send`: pages, sites, UI, slides, games, charts, apps, `.html`/`.css`, English and German, generous on purpose), and turn on for every agent as soon as one writes a page or stylesheet or sees one in the project (a `list`, `glob`, `grep` or `read` that shows one), so a build that never said "page" still has them before it needs to check one (`unlockFrom` in `app/harness/index.cjs`). The Design Studio always has them. In a team an agent at work keeps its tool list: what one agent turns on (a page, a background job, a browser tab) reaches the agents that start after it, itself from its next round, and the lead, but not an agent mid-run, since tools come first in what a provider caches and a changed list sends that agent's whole conversation again uncached (`agentGates`).
- **`skill_save`** (287) went to every manager and worker and every studio, although its own text says "only when user asks or in Skillcreator". It now goes to the agents that make skills: a conversation about skills, the coach and the scouts it starts, an agent handed a skill-making skill (`skillWriter`, `rpc.rs`), or one that read a skill that tells it to save (skill-creator). The rest keep `get_skill`.
- **The Design Studio's specialists**: the font foundry `design_font` (1,095) and the Remotion workflow `design_remotion` (767) came with every design request. They now come with font or video work (`fonts`, `video`; the animation format brings Remotion), or once the agent reads a skill that uses them (`custom-font-foundry`, `motion-pro`, `remotion-*`): any gated tool a loaded skill names is turned on for the rest of the turn.
- **`get_skill`** had two diverging copies (lead 277 tokens, workers 272). One shorter definition (191) now serves both; the read-only set is taken from the full one so they cannot drift again. `tags` and `limit` left the schema (the call still takes them). A third, unused copy in `runtime.rs` is gone.
- **Enum descriptions** that only list the enum (`"build | inspect | list"` next to `enum: [build, inspect, list]`) are dropped by the schema helper (`s_str_enum` in `defs.rs`), keeping a "For render." lead-in where there is one.
- **`team_start` / `subagent_spawn`**: the `level`, `effort`, `model` and `needs` descriptions are shorter.
- Turned-on tools last for the turn: the session's set ends with it, the swarm's is cleared at the next team turn, and the swarm's tool cache is renewed whenever one turns on.

Tool definitions for a plain (non-web) request, before and after this pass:

| Tool set | Before | After | Change |
|---|---|---|---|
| Lead | 5,373 (34) | 4,696 (32) | −13% |
| Solo agent | 3,391 (23) | 2,739 (21) | −19% |
| Manager | 4,784 (33) | 3,829 (30) | −20% |
| Worker | 3,803 (26) | 2,869 (23) | −25% |
| Plan mode | 1,280 (8) | 1,184 (8) | −8% |
| Design Studio | 7,757 (35) | 5,421 (32) | −30% |
| Content Studio | 3,058 (19) | 2,124 (16) | −31% |
| Automation Studio | 4,043 (27) | 3,109 (24) | −23% |
| Skill Creator Studio | 2,744 (17) | 2,632 (17) | −4% |

### Measured
Tokens ≈ chars / 4. Measured end to end through the app's own code: `prep_send` → opts → the studio's system prompt and request note → the tool list. Same script and same requests for both columns: "before" is `app/` at 985f175 with the backend binary saved before this work began, "after" is this branch. These are the first request of a turn; later rounds repeat the system prompt and tools.

| Request | Lead before | Lead after | Solo before | Solo after |
|---|---|---|---|---|
| Build a landing page with an order form | 11,337 (46 tools) | 7,638 (34) −33% | 6,864 (34) | 4,190 (23) −39% |
| Fix a bug and run the tests | 9,814 (36) | 7,123 (32) −27% | 5,342 (24) | 3,675 (21) −31% |
| Caption every image in a folder | 9,846 (36) | 7,646 (33) −22% | 5,373 (24) | 3,645 (21) −32% |
| A plain question | 9,864 (36) | 7,037 (32) −29% | 5,391 (24) | 3,589 (21) −33% |

After the second pass these were 7,759 / 7,800 / 8,330 / 7,714 (lead) and 4,287 / 4,328 / 4,298 / 4,242 (solo); the third pass took the page checks off the three requests that build no page, and shortened `get_skill` and the team tools for all four.

The lead's system prompt is now 2,290 tokens for every request (2,389 with the batch line). Before it was 3,003–3,077 and different for every message, so the prompt cache missed every turn.

**Managers and workers** (tool definitions; they also carry their preset and skills, unchanged):

| Role | Tools before | Tools after | Change |
|---|---|---|---|
| Manager | 7,376 (47) | 4,453 (34) | −40% |
| Worker | 6,001 (39) | 3,221 (26) | −46% |

(A manager or worker on a web job still gets the two page checks, 556 tokens more; one making skills gets `skill_save`, 266 more. After the second pass they were 5,410 and 4,157.)

**Prompt cache.** The old system prompt changed with every request: between a bug fix and a landing page it shared only 85% (lead) and 61% (solo) of its text before the first difference, and everything after that point, the whole history included, missed the cache. The new one is byte-identical across requests; the matching skills (about 60 tokens) ride in the user message.

WORK (169 → 196) and the worker rules (305 → 333) grew a little because they now carry the tool practice listed under Quality, which BASE and TEAM no longer repeat.

### Verification
- **Rust**: tests for `zenith-harness`, `zenith-knowledge`, `zenith-backend`, `zenith-tools`, `zenith-swarm`, `zenith-codex` and `zenith-studios` all pass (66), including the `prep_send` scope test (`codex_suite.rs`), which now also checks the `web`, `fonts` and `video` scopes. Release backend built for `aarch64-pc-windows-gnullvm` (what this machine runs) and for `x86_64-pc-windows-gnullvm` (what the installer packs, `package.json` `extraResources`).
- **Clippy** `--workspace --all-targets -D warnings`: clean. The 19 errors in the skill library and the skill audit (`library.rs`, `governance.rs`) and the small ones in the studios are fixed. The font foundry's geometry gets a module-level allow, with its reason, for midpoints, float casts and x/y names.
- **Node** (`node --test`, 42 files): 498/498 after the second pass. After the third, 497/498: the one failure is the startup timing check in `startup.test.cjs` ("window finishes loading quickly even when two enabled MCP servers never respond", a 15 s limit). It passes alone, and this pass does not slow it: with the previous commit's app files it took 10.4 s, with this commit's 10.0–10.5 s, run alternately on the same machine. What changed is the machine: the same check took 4.6–5.8 s earlier in the day, and in the failing full runs unrelated tests ran 2–4× slower as well (the git helper 4.0 s → 14.3 s, the HTTPS proxy test 9.9 s → 13.3 s), with other programs using the CPU. The check is tight for a busy machine: 15 s to start, load and quit with two hung MCP servers while 41 other files run beside it.
- **Electron** (`npm test`): plugin-integration 47/47, harness-enhancements 15/15, harness 341/341 (was 312/337 before this work; four new checks for the tools that wait), parity 130/130 (was 119/130; one automation check that waits 100 ms for a slow run failed once on the slowed machine and passed on its own), wires-live 9/9. Outside `npm test`: managers 16/16, design-studio 21/21 (before, it failed its older checks and then hung on an unhandled rejection; see below).
- **Stale tests updated** where a deliberate change had moved on: `get_skill`, the compaction hysteresis (newest 3 results kept whole, compacted below 70%), the checkpoint sections, the edit-miss hint, per-studio chat history in the renderer. The `job_input` check now gives a slow-starting child process a second read instead of failing.
- **design-studio** checked things the 0.0.41-a migration (985f175) had changed: the studio order (Skill Creator is now third, the 3D studio is gone), `motion-pro` (now Remotion, no longer OpenMotion), and the kit and website scaffolds (plain starter bands, no poster stage or waves). It also read design skills through the global harness, which never has the design studio's skills; a design turn reads them in its own session, and the test now does too. The base-studio tool check asks about managers, since manager tools are scoped to a conversation that mentions them.
- **Test processes that never ended.** The managers suite printed "16 passed" and then hung until killed, on most runs, at 985f175 as well (3 of 3 there, 3 of 4 on this branch). `app.exit()`, which the tests use, skips `will-quit`, so the backend bridge's `exit` handler killed the backend under its live worker thread, and Electron's teardown waited forever. The handler now stops the backend in order, as a normal quit does, and kills it only if it did not stop (`app/rust-bridge.cjs`). Five runs in a row now end in about 10 s. A normal quit was never affected.
