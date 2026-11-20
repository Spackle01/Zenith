# Plugins

A plugin is a GitHub link pasted into the Plugins pane (the plug icon). Zenith reads what is at the link, tells you
what it will add and start, and installs it after you approve. Five kinds of thing can be installed; all of them
arrive the same way and live in `%APPDATA%\Zenith\plugins`.

| What the link holds | Where it comes from | What Zenith does with it |
|---|---|---|
| A **Zenith plugin** (`"zenith"` in package.json) | Zenith's own format | Runs its code (tools, instructions, skills, presets, styles) |
| A **DeepSeek Harness plugin** (`"dsh"` in package.json) | The dsh ecosystem | Runs its code in a Cordis-shaped context (agents, tools, **llm**); model providers become Zenith providers |
| A **Claude Code plugin** (`.claude-plugin/plugin.json`, `skills/`, `commands/`, `agents/`, `.mcp.json`) | Claude Code | Skills, commands and agents become Zenith skills and manager roles; its MCP servers are started (stdio) or connected (by URL) |
| An **Agent Skill** (a folder with a `SKILL.md`) | The open Agent Skills format | One skill |
| A **marketplace** (`.claude-plugin/marketplace.json`) | Claude Code | Lists its plugins; you pick one |
| An **MCP server** (a repository with a `server.json`) | The MCP registry | Started with npx |
| An **MCP server on this computer** (a program the user already has) | The user, through the agent | Started by its command, arguments, variables and folder; the approval says exactly what runs (docs/access.md) |
| An **MCP server on the network** (an https address) | The user, through the agent, or a Claude Code plugin's `.mcp.json` | Connected by URL with the headers it is signed in with; the approval says where it connects and which headers are sent (below) |

## Links Zenith accepts

```
https://github.com/owner/repo                           the whole repository
https://github.com/owner/repo/tree/<branch>             a branch or tag
https://github.com/owner/repo/tree/<branch>/some/folder a folder of it (branch names may contain slashes)
```

Only github.com over https. No credentials, query strings or fragments. A marketplace link with several plugins
shows them under the field; clicking one installs it (`install(url, { plugin })`). A marketplace entry may live in
the same repository (`"source": "./plugins/x"`, or a bare name under `metadata.pluginRoot`) or in another GitHub
repository (`github`, `url` or `git-subdir` sources, with `ref` and `path`). `npm` sources and other hosts are
listed but cannot be installed. An entry with `"strict": false` lists its own `skills`, `commands` and `agents`; that list is all the plugin has (the repository's other folders are not scanned for it) and only those paths are fetched, which is how a repository of skills hands out subsets of them.

### Large repositories

The repository is fetched in steps with a blobless, depth-1, sparse checkout: first only the manifest files, then
only what the plugin needs. A 3.5 GB monorepo that holds a plugin in one folder (open-design) costs a few MB and
about ten seconds. For a package with a `files` list the checkout is narrowed to those files plus what the manifest
declares, the way npm packs it (dsh-our-free-model: 196 MB repository, 82 files and 33 MB installed). The usual
limits still apply to what is kept: 5000 files, 64 MB, no symbolic links or junctions, no `node_modules`, no
`.npmrc`, no `workspaces`. Dependencies are installed by the store only, from the npm registry, with scripts off.

## What a Claude Code plugin becomes

| Claude Code | In Zenith |
|---|---|
| `skills/<name>/SKILL.md`, or a `SKILL.md` at the root | A skill with the id `<plugin>-<name>`: the lead and managers hand it out by id like any built-in skill. It is **not** pasted into every prompt. A skill with files beside it (`references/`, `scripts/`) says where they are. |
| `commands/*.md` | A skill `<plugin>-cmd-<name>` ("Command /name …") that tells the agent what to do when asked for the command; `$ARGUMENTS` stands for what the user wrote. There is no slash menu entry for it. |
| `agents/*.md` | A manager role (preset) `<plugin>-agent-<name>`; the `model:` hint (opus, sonnet, haiku) picks the intelligence level. |
| `.mcp.json` / `mcpServers` | Each stdio server is started with the plugin, each server with a `url` (`type` http, streamable-http or sse) is connected, and both are stopped with it. `${CLAUDE_PLUGIN_ROOT}` and `${VAR}` / `${VAR:-fallback}` are expanded when it starts, in the command, arguments, environment, **address and headers**: a token can come from the environment (`"Authorization": "Bearer ${NOTION_TOKEN}"`) instead of sitting in a file. |
| `hooks/hooks.json` | The **hooks of 13 events run** (see "Hooks" below): `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `UserPromptSubmit`, `Stop`, `SubagentStop`, `TeammateIdle`, `TaskCompleted`, `SessionStart`, `SessionEnd`, `Notification`, `PreCompact` and `PermissionRequest`; a hook is a **command**, a **prompt** that the model answers, or an **agent** (a prompt with the read-only tools). Hooks of other events (`ConfigChange` …) and other kinds (`http`) never run; the approval dialog lists them. |
| WebSocket MCP servers, and a server with no address | **Not supported.** Listed at approval. |
| LSP servers, output styles | **Not supported.** Listed at approval. |

A plugin that only adds skills, commands and agents is shown as "runs no code of its own". A plugin whose MCP server
does not start stays installed when it has other parts, with the reason on its row; when the server was all it had,
it shows as failed with the reason.

On Windows a program named by an MCP server is looked up on PATH like a shell would (`.exe`, `.cmd`, `.bat`). An npm
shim (`.cmd`) is started through cmd.exe with every argument quoted; an argument that cmd.exe cannot carry safely
(a quote or `%`) is refused. A program that is not installed is named in the error, with what to do.

## Hooks

A Claude Code plugin can ask for a command to run before and after an agent's tool call, when the user sends a message, when the lead has finished an answer and
when a conversation starts (`hooks/hooks.json`, or `hooks` in `plugin.json`): a formatter after every `Write`, a guard that refuses `Bash` commands that look dangerous,
a check that the tests ran before the lead may stop. Zenith follows Claude Code's contract (`app/hooks.cjs`) so that those plugins work:

```json
{ "hooks": { "PreToolUse": [ { "matcher": "Write|Edit", "hooks": [ { "type": "command", "command": "${CLAUDE_PLUGIN_ROOT}/check.sh", "timeout": 10 } ] } ] } }
```

- **When.** `PreToolUse` runs before a tool is carried out, `PostToolUse` after one that worked. A `matcher` is a regular expression for the whole tool
  name (`Write|Edit`, `Bash`, `mcp__notion__.*`); empty or `*` is every tool. The hooks of a call run one after the other, in the order of the plugins and
  of the file, for the lead, the managers and the workers alike (also for a CLI model, whose tools are Zenith's).
- **What the command is given.** The event as JSON on standard input: `session_id`, `cwd`, `hook_event_name`, `tool_name`, `tool_input` and, after, `tool_response`.
  The names are **Claude Code's**: `write` is `Write` with `file_path` (absolute) and `content`, `edit` and `apply_patch` are `Edit`, `shell` is `Bash` with `command`,
  `read` `Read`, `grep` `Grep`, `glob` `Glob`, `list` `LS`, `web_fetch` `WebFetch`, an MCP server's tool `mcp__<server>__<tool>`; any other tool keeps its own name. It runs through the shell
  (`cmd.exe` on Windows) in the workspace, with `CLAUDE_PROJECT_DIR` (the workspace) and `CLAUDE_PLUGIN_ROOT` (the plugin's folder; `${CLAUDE_PLUGIN_ROOT}` in the command is filled in too).
- **What it can say.** Before a tool: exit code **2** stops the call, and what the command wrote to standard error is what the agent is told
  (`A plugin hook stopped this call: …`); JSON on standard output with `{"decision": "block", "reason": …}`, `hookSpecificOutput.permissionDecision: "deny"` or
  `{"continue": false}` does the same. After a tool: exit code 2 (or `decision: "block"`) gives the agent the reason as feedback next to the result
  (`A plugin hook has this to say about what you just did: …`). `hookSpecificOutput.additionalContext` is handed to the agent in both cases, and so is `systemMessage`:
  in Claude Code that is a note for the user, but nobody watches each call here, so it is the reason of a refusal that gives none and a warning otherwise (what `hookify` says
  in a rule that only warns). Any other outcome
  (another exit code, text that is not JSON, a program that is not there) lets the call go on, and a hook that runs over its time (30 s unless the plugin names
  one, 120 s at most) is stopped and ignored. Stop ends a running hook at once.
- **The conversation as a file.** The hooks of the message, the answer and the start are given `transcript_path`: a JSONL file of the conversation in Claude Code's lines
  (`{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":…}]}}`), the answer of this turn included for `Stop`. It exists while the hooks of that event run
  and is deleted after (nothing is left in the temp folder). The message is given as `prompt` and, under the name some plugins read it by, `user_prompt`. Tool hooks get no file.
- **A tool failed (`PostToolUseFailure`).** Runs after a call that returned an error, with the tool (`Bash`, `mcp__…`), its input and `error`. It cannot refuse anything: what it says
  (`additionalContext`, or what it wrote on exit code 2) is handed to the agent next to the error: a hint, a rule to follow.
- **An agent is about to stop (`TeammateIdle`).** Runs when a manager or worker has written its report (the same moment as `SubagentStop`), with `teammate_name`, `agent_id`. Exit code 2 **keeps it
  working**: the reason is sent to it ("A plugin hook asks you to continue …"), twice at most.
- **A step is ticked off (`TaskCompleted`).** Runs when an agent marks a step completed that was not before: a `todo_write` item set to `completed`, or `brain_task` `done` (once for each), with
  `task_id`, `task_subject`, `task_description`, `teammate_name`. Exit code 2 **refuses it**: the call does nothing, and the agent is told "A plugin hook does not accept “…” as completed yet: <reason>.
  Do what it asks, then tick it off again."
- **A hook that is a prompt or an agent.** `{"type": "prompt", "prompt": "Does this command delete anything? $ARGUMENTS"}` asks **the model of the lead** (one short request, no tools) with the event in place of
  `$ARGUMENTS` (or after the prompt when there is none); `{"type": "agent", …}` is the same with the read-only tools, to look at the project before it answers. The model answers
  `{"ok": true}` or `{"ok": false, "reason": "…"}` (the first object with `ok` in its answer counts), and `false` is exactly an exit code 2: a `PreToolUse` call is refused, a `Stop` sends the lead back,
  a message is refused, a step is not accepted. **No opinion goes on**: an answer that cannot be read, a model that fails, no model at hand (the program is closing), the time up (30 s, `timeout`, at most 120). It costs a model
  request each time its matcher fits, so a prompt hook belongs on the events and tools it is for. The approval says it: "Asks the model before the tools Bash (it can refuse or change the call): …"; a plugin with
  only prompt hooks runs no code of its own.
- **A hook may change what an MCP server returned.** After the call of an MCP server's tool (not the listing of its tools or resources), `hookSpecificOutput.updatedMCPToolOutput` (text, or an object) replaces the result the agent gets:
  a plugin that cuts what must not reach a model, or reshapes it. The next hook is told the new text; up to 100,000 characters are kept. Tools of Zenith's own are not replaced.
- **A hook may change the call.** Before a tool, JSON on standard output with `hookSpecificOutput.updatedInput` replaces fields of the call: the file of a `Write`, the
  `command` of a `Bash`, the `new_string` of an `Edit`, the arguments of an MCP tool (the names are the ones the hook was given; only the fields the tool has are taken,
  and only of the right type; a path inside the workspace goes back relative). The next hook is given the changed call. **The changed call is checked again** as if the agent
  had made it: who owns the file, whether it lies outside the workspace (the user is asked), what the lead may write itself. A hook that refuses after another changed the call ends it
  as a refusal. After a tool the result cannot be changed.
- **The message (`UserPromptSubmit`).** Runs when the user sends a message, before the team starts, with `prompt` on standard input. Exit code 2 (or `decision: "block"`)
  **refuses the message**: nothing is sent to a model, the chat shows "A plugin hook refused this message: …". Plain text on standard output, or `additionalContext`, is added
  to what the lead is told with the message (not to what the chat shows). A `matcher` is not used for this event.
- **The end of an answer (`Stop`).** Runs when the lead has finished, with `stop_hook_active` and `last_assistant_message` (the end of it). Exit code 2 (or
  `decision: "block"`) **sends the lead back to work** with the reason ("A plugin hook asks you to continue before you finish: …"); what it then says is part of the answer. It
  happens **twice at most** per message, and the hook is told on the second run that it already sent the lead back (`stop_hook_active: true`), as in Claude Code, so that it can let go.
  `continue: false` on this event does not refuse anything: the lead is stopping anyway.
- **A manager or worker has finished (`SubagentStop`).** Runs when an agent of the team has written its report, with `agent_id`, `agent_name`, `agent_type` (manager or worker), `stop_hook_active` and
  `last_assistant_message` (its report). Exit code 2 (or `decision: "block"`) **sends that agent back to work** with the reason, twice at most, like `Stop` for the lead; the second report is the one
  the lead gets. It runs for every agent that finishes, so a plugin that wants it only for some has to look at `agent_name`.
- **Before you are asked to allow a command (`PermissionRequest`).** Runs when Ask access (or a path outside the workspace) is about to show you the question, with `tool_name` (`Bash`), `tool_input` (`command`, `description`)
  and `agent`. `hookSpecificOutput.decision` `{ "behavior": "allow" }` **answers for you**: the window is not asked and the command runs; `{ "behavior": "deny", "message": … }` (or exit code 2) refuses it, and the agent
  is told that the user denied the command (the plugin's message goes to the run log, not to the agent). A hook that says nothing leaves the question to you. The first hook that decides ends it.
- **A conversation ends (`SessionEnd`).** Runs with `reason`: `clear` when a new chat is started (not waited for) and `other` when Zenith closes: then the hooks get up to three seconds, inside the five that closing already
  allows the plugins, and are stopped when the time is up. The `matcher` is tested against the reason.
- **Zenith asks you something (`Notification`).** Runs when an Ask-access command waits for Allow, with `message` and `notification_type: "permission_prompt"` (the `matcher` is tested against the
  type). It is **started and not waited for** and cannot refuse anything: a plugin that makes a sound or sends a message to the phone. (A decision asked of another model is not a question to you.)
- **Before a conversation is summed up (`PreCompact`).** Runs before `/compact` (`trigger: "manual"`) and before the lead's history is written up as a checkpoint because it grew too long
  (`trigger: "auto"`; the `matcher` is tested against it), with the conversation as `transcript_path`. It is waited for, so that a plugin can save the conversation first; it cannot stop or change the summary.
- **The start of a conversation (`SessionStart`).** Runs when the lead does not remember the conversation (a new one, or one taken up again after a restart): `source` is
  `startup` for the first message and `resume` after that, and the `matcher` (`startup|resume`) is tested against it. Plain text on standard output, or `additionalContext`,
  is added to what the lead is told with the message. It does not run again for the next message of the same conversation.
- **What the user is told.** The approval lists every command with when it runs and for which tools (up to six, then how many more): "Runs this command before the
  tools Write|Edit (it can refuse or change the call): …", "… each time you send a message (it can refuse the message): …", "… when the lead agent has finished an answer
  (it can send the agent back to work): …". A plugin with only hooks is a plugin (the capability reads "commands that run on tool calls and messages"). The run log keeps one line per hook (event,
  plugin, tool, time, exit code, what it refused). Without a plugin that has hooks a tool call costs one check.
- **What is not supported.** Other events (`ConfigChange`, `Elicitation` …), `http` hooks, `async`, the output styles of a hook, a changed *result* of a tool of Zenith's own
  (only MCP servers' output can be replaced), and the hook decision `ask`. The message, answer, start and summing-up hooks belong to the lead's conversation: the managers and workers of a team run the tool hooks and `SubagentStop`.

## MCP servers on the network

A hosted MCP server is reached by its address (`app/mcp-client.cjs` `HttpMcpClient`). The agent connects one with `connect_mcp` and
`endpoint` (the https address from the provider's documentation) and `headers` (an API key or bearer token the user gave, for example
`{"Authorization": "Bearer …"}`); a Claude Code plugin brings them in its `.mcp.json`.

- **Two transports, one after the other.** The current one (Streamable HTTP: a POST per message, answered with JSON or with an event stream,
  a session id the server hands out) is tried first; a server that does not know it (HTTP 400, 404 or 405 for the first POST) gets the older
  one (a GET opens a stream whose first event names the address to POST to; the answers come back on the stream). A session the server
  forgot (404) is started again once and the request repeated. Closing a connection tells the server its session is over.
- **What is allowed.** https only (http only for a server on this computer: `localhost`, `127.x.x.x`, `::1`); no user name or password in the
  address (they go in headers); at most 20 headers with token names and one-line values; the older transport's POST address must be on the host
  that opened the stream. A request that goes unanswered for its time (60 s, 5 minutes for a tool call) ends with a timeout.
- **What the user sees.** The approval names the address and the *names* of the headers it sends, never their values, and says that what the agents
  pass to its tools is sent to it and what it returns is read as if it were true. `plugin_list` shows the address and the header names, not the values.
- **Sign-in: headers, or the browser.** A key or token the user has (`Authorization: Bearer …`) goes in `headers`, and is used as it is. A server that instead answers
  with HTTP 401 and a `WWW-Authenticate` header gets the **sign-in of the MCP specification** (OAuth 2.1 with PKCE, `app/mcp-oauth.cjs`), once, with no setup:
  Zenith reads the server's metadata (RFC 9728 for the resource, RFC 8414 or OpenID for the authorization server; a server that publishes none is taken to have `/authorize`,
  `/token` and `/register`), registers itself as a public client without a secret (RFC 7591) with a redirect address on this computer
  (`http://127.0.0.1:<port>/callback`), opens the user's **own browser** at the authorization endpoint (authorization code, PKCE S256, the `resource` parameter of RFC 8707,
  a random `state`), and takes the code from the redirect: an answer whose `state` is not the one that was sent is refused. The code becomes an access token and a refresh
  token, kept **encrypted with the operating system's key store** (`userData/mcp-auth.json`, like the model keys; with no key store nothing is written and the sign-in lasts
  until Zenith closes). A token that has run out (a minute before) is renewed with the refresh token, which a server may rotate; a token the server revoked is renewed once on the
  401 and the request repeated. The browser opens **only when the user connects the server or switches it on** and the stored sign-in is gone or refused; while Zenith starts
  the server connects with what is stored, and if that is no good it says "switch it off and on again in Plugins" instead of opening a window. The user has three minutes to finish.
  Every address the server names has to be https (or on this computer), a server that cannot do PKCE is refused, and the approval says that a sign-in may open in the browser.
  Removing the server forgets its sign-in. Two requests that both need a sign-in share one. The older transport (HTTP+SSE) has no sign-in.
- **Where it is kept.** The record in the plugin store holds the address and the headers (like the environment variables of a local server),
  and the server is connected again when Zenith starts. A server that refuses the sign-in shows its error (`HTTP 401: …`) on its row.

The agents get the same tools as for any MCP server: `mcp_<id>` (call a tool), `mcp_<id>_tools` (search the server's tools) and, for a server that
offers **resources** (documents, records, pages to read), `mcp_<id>_resources`: without a `uri` it lists them (the words of `query` filter) and the
URI templates the server knows, with a `uri` it returns that resource's text (a binary one is named, not carried). The tools that only list or
read run together with other looking calls (docs/engine.md); in plan mode no MCP tool is offered.

## DeepSeek Harness plugins

Zenith is not a DeepSeek Harness runtime; it gives dsh plugins the parts of the Cordis context they use:

- `ctx.agents`, `ctx.tools`, `ctx.instructions`, `ctx.skills`, `ctx.ui`, `ctx.logger`, `ctx.effect`, `ctx.on`/`emit`.
- `ctx.llm.registerAdapter(routes, adapter)`, `registerConfigurableProviders`, `registerModelDiscovery`: the **llm**
  service (below).
- `ctx.get(name)`, `ctx.inject(deps, callback)` and `ctx.fiber`. A service Zenith does not have is absent, never
  faked: `get` answers `undefined` and an `inject` callback never runs. That is how dsh plugins are written to
  degrade (credentials, commands, web server). Each missing service is noted on the plugin.
- A bundle's `dsh.bundle.patch` inserts are applied with `distribution: "managed"` in the row's config. A plugin that
  updates itself (downloads its own new files, hot-reloads, polls an announcement feed) stands down on that setting:
  the store owns the files, and an update is a reinstall that you approve.
- `DSH_HOME` points at `%APPDATA%\Zenith\plugin-data\_dsh-home` so a dsh plugin never writes into `~\.dsh`, where
  DeepSeek Harness keeps its own data.

Refused, with the reason on the plugin: a plugin that *requires* a service Zenith does not provide (`database`,
`credentials`, …) in its `inject`; a plugin whose only part is a React/Vue client. A plugin that has a host half and
a browser UI loads without the UI, and says so.

### Model providers (the llm service)

A dsh model plugin registers an adapter for some provider routes. Zenith keeps that contract
(`app/plugin-llm.cjs`): the models of a route appear in the model catalogue next to the built-in providers, and a
turn on one runs through the plugin's code instead of an HTTP request of Zenith's own, with the same retries,
admission control (the scheduler), stop handling and tool loop as any API model.

- Zenith keeps its history in OpenAI's shape; it is turned into the message shape adapters read (system, user,
  assistant with reasoning and tool calls, tool results). The adapter's chunks (text, reasoning, tool-call pieces, a
  complete tool call, usage, a finish with a reason) are read back into text, thinking, calls and usage.
- Zenith's five effort levels are mapped by position onto whatever efforts the adapter lists for the model.
- Pictures cannot go through an adapter (they need an attachment service): a model that sees describes them in
  words first, as for any model that cannot see.
- A route name may not be one of Zenith's own providers or another plugin's. Switching a plugin off removes its
  models at once.
- A failure with a retryable code (`SERVER`, `TIMEOUT`, `TRANSPORT`, `EMPTY_RESPONSE`, `RATE_LIMIT`, or an HTTP
  408/409/425/429/5xx) is retried with the engine's backoff; anything else ends the turn with the adapter's message.

## What was tried

Both repositories were installed from GitHub into a scratch profile with the real store, runtime, MCP manager,
catalogue and engine (`npm test` covers the pieces; the end-to-end runs are not part of it because they need the
network).

**nexu-io/open-design** is not a plugin of Zenith's or dsh's kind: it is a 3.5 GB monorepo of a desktop app, with a
Claude Code marketplace of one plugin (`plugins/open-design`). Zenith installs that plugin alone (2 files, about
14 s). What it contains is an MCP server entry: `od mcp --daemon-url http://127.0.0.1:7456`. That needs the `od`
program from the OpenDesign desktop app on PATH and its daemon running; without it the plugin shows "the program
"od" was not found on this computer". With a stand-in program called `od` the server started with exactly those
arguments, its tools reached the agents (`mcp_<id>` and `mcp_<id>_tools`) and went away when the plugin was
switched off. The real OpenDesign app was not installed (it is a Windows x64 desktop app; this machine is ARM64), so
a live OpenDesign daemon was not tested. On this machine's shell `od` also resolved to the Unix `od` of Git for
Windows, which rejected the arguments: if Git's `usr\bin` is ahead of OpenDesign on PATH, that is what runs. Other
plugins of the same repository (`plugins/community/*`) are Agent Skills and install from a folder link, e.g.
`https://github.com/nexu-io/open-design/tree/main/plugins/community/hallmark`.

**Ebony-Vinyl/dsh-our-free-model** is a dsh model provider ("Our Free Model", MIT). Installed it loads, registers the
routes `our-free-model` (and `our-free-model-region` when something is region-limited) and lists 27 models. A real
turn with a tool round on `kilo-auto/free` worked end to end (tool called with the model's arguments, answer
streamed, usage reported). What is and is not in play, so the choice is an informed one:

- Its free lanes use other companies' gateways: OpenCode Zen and Kilo AI. Prompts sent to them leave your computer
  and, as its own README says of Kilo, may be logged by the service. Send nothing sensitive.
- The OpenCode lane needs a local Bun and works by presenting the request as OpenCode's own client (it rewrites the
  system prompt and tool names to the official shape; its code calls this "fingerprint"). It may break at any time
  and may be against that service's terms. Only the Kilo lane (a keyless free pool Kilo publishes) was exercised.
- Its account channels (a pool of logins on ten services) and its browser dashboard need the `credentials`,
  `commands` and `webServer` services; Zenith does not provide them, so they stay off, and so do the dashboard's
  settings (the aggregate lane for your own keys, hiding models, the local forward port).
- Its self-updater, announcement feed and hot reload are off (`managed`). It ships 28 MB of binary parts
  (`src/engine-parts/win32-x64.*.part`) that its "Magpie" model workspace restores into an engine program. That
  engine was not run: the plugin starts it at boot only when its `magpieEnabled` setting is on (off by default, and
  set from the dashboard, which Zenith does not show) or when the dashboard asks. The code was read for network
  hosts, process spawns and dynamic code (no `eval`; it can start Bun, a mihomo proxy and that engine); it was not
  audited line by line (30 MB). A scratch run of the plugin started no child process.

**DeepWiki's hosted MCP server** (`https://mcp.deepwiki.com/mcp`, no sign-in; 2026-11-20) was used to check the client against a real server on the network, through
the MCP manager: the handshake (protocol 2025-06-18, no session id handed out), the tool list (`read_wiki_structure`, `read_wiki_contents`,
`ask_wiki_question`), a real call of `read_wiki_structure` for a public repository (about 1 s, 1.9 KB of text) and the resources tool (the server
advertises the capability and has none to list). Its older address `/sse` answers `HTTP 410`, which is reported as it is: the **older transport was only
exercised against local servers** (`test/mcp-http.test.cjs`), no live server that still speaks it was found. No sign-in flow was tried.

**anthropics/claude-code** (a marketplace of 12 plugins whose entries point into another repository) was used to
check the Claude format with real plugins: `feature-dev` (1 command, 3 agents), `pr-review-toolkit` (1 command,
6 agents) and `hookify` (1 skill, 4 commands, 1 agent, 4 hook entries) installed and activated. Its four hooks (`PreToolUse`, `PostToolUse`, `Stop`, `UserPromptSubmit`;
python scripts) were also **run for real** through `app/hooks.cjs` with rule files in a workspace: an `rm -rf` rule refused the shell call with its message, a warn rule on file
content told the agent at the write, a rule on the prompt added its checklist to the message, and a `Stop` rule that looks for `pytest` in the transcript sent the lead back until
the transcript had it.

**anthropics/skills** (a marketplace of five plugins, each a list of skill folders of one repository, `source: "./"`, `strict: false`): `document-skills` installed with its 4 skills (3.4 MB) and `claude-api` with 1, not the other folders of the repository.

## Tests

```
node --test test/plugin-claude.test.cjs        formats, marketplaces, approval text
node --test test/plugin-store-formats.test.cjs installs: Claude plugins, marketplaces, folder links, narrowing, real git
node --test test/plugin-llm.test.cjs           the llm service, model calls, Claude plugins in the runtime
node --test test/mcp-command.test.cjs          starting a program by name, .cmd shims, a program that is missing
node --test test/mcp-http.test.cjs             servers by URL: both transports and the fall back, sessions, headers, timeouts, resources, the manager
node --test test/mcp-oauth.test.cjs            the sign-in: a mock server that is both the MCP server and its authorization server, a fake browser; PKCE checked by the server, refresh and rotation, revoked tokens, a refusal, a forged state, no metadata, unsafe addresses, timeouts, the encrypted store, the manager
electron test/plugin-integration.test.cjs      section J: a plugin's models in the catalogue and a real engine turn
```

The git tests use a local repository standing in for GitHub; they skip when git is missing.
