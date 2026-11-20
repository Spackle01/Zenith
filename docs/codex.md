# Codex (ChatGPT) in Zenith

Zenith runs a Codex turn as `codex exec --json` (`runCodex` in `app/engine.cjs`). Zenith's own prompt replaces Codex's coding-agent
prompt (`model_instructions_file`), the context blocks and tools a chat does not need are off (`features.*=false`), and the tools
Zenith offers (files, shell, the team tools) arrive over its MCP bridge as the server `zenith`.

## Codex's own sub-agents are off

Codex 0.170 ships a multi-agent layer of its own: the tools `spawn_agent`, `wait_agent`, `send_message`, `followup_task`,
`list_agents` and `interrupt_agent`, a developer message that says how a team works, and a hint about when to delegate. The model
catalog switches it on (`"multi_agent_version": "v2"`) whatever `features.multi_agent=false` says, so a lead on a Codex model saw two
kinds of sub-agents: Zenith's (`team_start`, `subagent_spawn`) and Codex's, with Codex's rule "only when the user explicitly asks".
It weighed the two, built the page alone instead of calling `team_start` and, asked why, said its instructions forbade sub-agents
unless the user asked for them. Four runs of the same build request on `gpt-6.2-sol` listed the folder and wrote the files
themselves; with the switches below the one run made had `team_start` as its first tool call.

Three switches take it out of what the model sees (`CODEX_AGENTS_OFF`):

- `features.multi_agent_v2.disable_native_tools=true`: no collaboration tools and no role message;
- `features.multi_agent_v2.usage_hint_enabled=false`: no usage hint;
- `features.multi_agent_v2.multi_agent_mode_hint_text=''`: no "proactive delegation" mode message.

Check it without a model call: `codex debug prompt-input -c ... "hi"` prints what the model is shown; with the switches there is no
`spawn_agent` and no `multi_agent` text in it (the three keys, `features.multi_agent=false` and the others in `codexFeatureArgs`).

An older Codex that does not know the keys refuses to start ("invalid type: map, expected a boolean in `features`"). The turn then
runs again without them, and the keys stay off until Zenith is restarted. Without them the tool note given to the lead says that
Codex's rule about explicit requests is not about Zenith's tools. A failure of any other kind is reported as it is and does not turn
the keys off. Claude Code does not have this problem (it is started with `--tools ''`, so it has no built-in agent tool).

Tests: harness section F3b (a fake Codex that answers, fails, or refuses the keys).
