# Antigravity CLI (`agy`)

Zenith connects Google's Antigravity CLI the way it connects Claude Code and Codex: as a subscription model. Settings >
Model Providers > Subscription connections has an **Antigravity CLI** row (Connect, then Update). Its models appear
under "Connected models", in the picker and in Subagent use, and the lead and every manager and worker can use them.

Everything below was found out by running agy 1.5.9 and reading <https://antigravity.google/docs>; the code is
`app/agy.cjs` (the parts that need no Electron), `app/clis.cjs` (connect, login check, model list) and `runAgy` in
`app/engine.cjs`.

## Connecting

| Step | What happens |
|---|---|
| Find | `%LOCALAPPDATA%\agy\bin\agy.exe` (where its installer puts it), `~/.local/bin/agy`, then `PATH` |
| Version | `agy --version` |
| Signed in? | `agy models`: agy has no status command, but listing the account's models needs a session, so a list means signed in. Sign in once by starting `agy` in a terminal (it uses the system keyring, shared with the Antigravity app) |
| Models | the same `agy models`: one `slug<TAB>Display Name (Level)` line per model the account may use |
| Update | `agy update` |

A model offered at several levels (`gemini-4-argon-low`, `-medium`, `-high`) is **one** model in Zenith with those levels
as its efforts; the effort slider picks the slug (an effort the model lacks steps down to the next lower level, no effort
means medium). A model without a level, like the Orchestrator (`gemini-pro-orchestrator-g1-pro`), or with a single one
(`gpt-oss-120b-medium`), is its own slug and has no effort. What the account may use depends on the Google plan
(<https://antigravity.google/docs/models>), so the list differs between users.

Zenith's own guess at each model's level (for the automatic subagent levels and the roster text): Orchestrator and the Gemini
4 planners (Carbon, Argon) and Claude Opus **high**, Claude Sonnet and GPT-OSS **medium**, Gemini 4 Hydrogen and the Flash
models **low** (`AGY` in `app/catalog.cjs`). Settings > Subagent use can place them differently.

## How a turn runs

agy has no system-prompt flag and brings a big prompt and about thirty tools of its own (a bare "reply ok" costs ~16 000 input
tokens). A Zenith turn therefore runs in a scratch workspace made for that turn (`userData/chat/agy-<n>/`, deleted afterwards):

- `.agents/agents/zenith.md`: a **custom agent** whose body is Zenith's system prompt and whose header says `tools: []`. This
  replaces agy's own prompt and takes away its shell, file, browser and subagent tools (checked: the agent says it has no shell
  tool), so the only tools it has are Zenith's, and the input drops to about half.
- `.agents/mcp_config.json`: Zenith's tool bridge (`harness/mcp-bridge.cjs`, the same one Claude Code and Codex use) with every
  tool registered `eager`. Without that the model only gets a name and has to read a schema file, which it cannot; eager tools
  take their real argument names.
- `--settings '{"permissions":{"allow":["mcp(zenith/*)"]}}'` (session-only, never saved): Zenith's tools run unattended; any
  other MCP server in the user's own agy config would be asked about, and a headless run cannot answer, so it is refused.
- The prompt goes in over stdin as `{"event":"user","message":{"content":…}}` (no command-line length limit) with
  `--input-format stream-json --output-format stream-json`; `--disable-slash-commands` keeps a message that starts with `/`
  from being run as a command.
- The answer streams back as `step_update` events; the `result` event ends the turn and carries real token counts. The harness
  sometimes starts an answer with a stray `[N] `; Zenith cuts it off.
- The conversation id comes back in `init`/`result`; the next turn of the same agent starts `--conversation <id>` with only what
  is new, so agy still knows every tool call it made (checked: it remembered the word from the first turn).
- A picture a tool shows (`view_image`, a page screenshot) travels as an image block of the MCP result; agy looked at it and named
  its colour. A limit error ("quota", "resource exhausted", weekly or five-hour limit) takes the provider out of the subagent picks until it resets, like the other CLIs.

What it leaves on the user's machine: agy keeps every conversation in `~/.gemini/antigravity-cli/conversations` (scoped to the
scratch workspace, so they never show in the user's project history), and writes one small schema file per Zenith tool into
`~/.gemini/antigravity-cli/mcp/zenith/` on every run. The user's own `~/.gemini/GEMINI.md` and global MCP servers still load,
which agy offers no flag to prevent.

Not done: **`agy acp`** (the Agent Client Protocol server) would give one long-lived process with real streaming of every
step, but a process per turn with `--conversation` is already simple and robust; **`/usage`** (quota left per model group) is an
interactive panel and `agy -p "/usage"` sends the text to the model instead, so Zenith only learns about a limit when it is hit.

## The Orchestrator model

"Orchestrator (Argon)" (and "(Carbon)" on Ultra) is a model-selector option, not a router that sorts the prompt up front. It
pairs two Gemini 4 models inside **one conversation**: a larger planner (Argon or Carbon) and the fast Gemini 4 Hydrogen.

1. **The planner plans.** Every message starts with a read-only planning phase: it explores the code, resolves ambiguity and
   writes a concrete implementation plan **including the conditions that should trigger re-planning**. A question or review it
   answers itself; a small follow-up whose steps are settled gets a short plan at once.
2. **Hydrogen does the work**: edits, code, builds, tests, verifying against the plan.
3. **Control comes back when something unexpected happens**: a verification that fails twice, an interface that behaves
   differently than expected, a design choice the plan did not settle. The planner inspects the state, repairs the plan, and hands
   execution back.
4. **The planner reviews progress** on longer tasks, and whenever the user sends a message while Hydrogen works: it checks what
   was done against the plan, then wraps up, continues, or updates the plan.

The effect is the planner's quality at Hydrogen's speed and fewer tokens. The configuration is fixed (no effort setting).
For several agents at once Antigravity has other tools: subagents, `/swarm` (named workers and a verifier on a shared message
board, idle members cost nothing, a monitor wakes the team if all go quiet), `/boost` (workers implement, challenge and fix each
other's result across rounds, the orchestrator spot-checks every requirement) and `/teamwork` (scoping interview first, then
milestones with Critic, Challenger, Auditor and Success Auditor gates and a fresh orchestrator per milestone).

### Compared with Zenith's swarm

| Antigravity | Zenith already | Done with this |
|---|---|---|
| Planner and fast executor | the lead plans, managers and workers run on cheaper levels (Subagent use) | The Orchestrator itself is now a model to pick, e.g. as a manager that plans and carries out its own part |
| Plan with re-plan conditions | blueprint (plan, structure, shared files), a change log in Brain mode | **The plan ends with a "Re-plan when:" line** (`TEAM` in `harness/prompts.cjs`) |
| Executor hands control back at once; planner repairs the plan | a worker that failed a check twice stopped and said so *in its report*, at the end | **A worker tells the lead at once** (team_message, or the thread "Plan" in Brain mode), goes on with what does not depend on it, and the lead rewrites the plan (blueprint_write, with the reason) instead of resending the same instruction (`RULE.replan`) |
| Planner reviews against the plan | the lead checks each report against its done-when items; a report without a check is "a claim, not evidence" | nothing new |
| Verifier per two to four workers; Critic, Challenger, Auditor | the Kritik Manager tests the whole | nothing new |
| Named-worker briefs (owns, must not touch, done) | `done_when`, owned files, shared files | nothing new |
| Idle members cost no tokens; monitor | `subagent_wait` and `team_wait` block without tokens; stall notes from Zenith | nothing new |
| Scoping interview, `/grill-me` | the lead asks one short question only when a choice is the user's | not ported: it would change when Zenith asks the user, which is the user's call |
| Fresh orchestrator per milestone (context hygiene) | compaction of old tool traffic | not ported: a manager handover is a larger change than this round warrants |
| `/learn` (turn corrections into rules or skills) | brain notes (How-to, Gotchas) and the user's standing instructions | not ported |

The two changes are wording, not machinery: the plan text already reaches every agent word for word and, in Brain mode, is the
note `Plan/<job> plan`, so the tripwire line travels with it. They are checked for wording (`test/harness.test.cjs`), not
measured on a real run yet.

## Tests

- `test/agy.test.cjs`: reading `agy models` (real sample), the slug for an effort, the agent file and MCP config, the stream-json
  lines, the `[N]` filter.
- Checked against the real program, not part of `npm test` (it spends the user's quota): a throwaway profile ran connect, the
  model list, a turn with a Zenith tool, a resumed turn, a picture from a tool and an abort through the real `engine.turn`; the
  real Settings page showed the row, Connect turned it to "Update" with the version, and the catalog listed the models.
