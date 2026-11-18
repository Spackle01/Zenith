# Plugins

A plugin is a GitHub link pasted into the Plugins pane (the plug icon). Zenith reads what is at the link, tells you
what it will add and start, and installs it after you approve. Five kinds of thing can be installed; all of them
arrive the same way and live in `%APPDATA%\Zenith\plugins`.

| What the link holds | Where it comes from | What Zenith does with it |
|---|---|---|
| A **Zenith plugin** (`"zenith"` in package.json) | Zenith's own format | Runs its code (tools, instructions, skills, presets, styles) |
| A **DeepSeek Harness plugin** (`"dsh"` in package.json) | The dsh ecosystem | Runs its code in a Cordis-shaped context (agents, tools, **llm**); model providers become Zenith providers |
| A **Claude Code plugin** (`.claude-plugin/plugin.json`, `skills/`, `commands/`, `agents/`, `.mcp.json`) | Claude Code | Skills, commands and agents become Zenith skills and manager roles; stdio MCP servers are started |
| An **Agent Skill** (a folder with a `SKILL.md`) | The open Agent Skills format | One skill |
| A **marketplace** (`.claude-plugin/marketplace.json`) | Claude Code | Lists its plugins; you pick one |
| An **MCP server** (a repository with a `server.json`) | The MCP registry | Started with npx |
| An **MCP server on this computer** (a program the user already has) | The user, through the agent | Started by its command, arguments, variables and folder; the approval says exactly what runs (docs/access.md) |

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
| `.mcp.json` / `mcpServers` | Each stdio server is started with the plugin and stopped with it. `${CLAUDE_PLUGIN_ROOT}` and `${VAR}` / `${VAR:-fallback}` are expanded when it starts. |
| `hooks/hooks.json` | **Not supported.** Zenith has no tool-call hooks, so they never run; the approval dialog lists them. |
| HTTP, SSE or WebSocket MCP servers | **Not supported** (stdio only). Listed at approval. |
| LSP servers, output styles | **Not supported.** Listed at approval. |

A plugin that only adds skills, commands and agents is shown as "runs no code of its own". A plugin whose MCP server
does not start stays installed when it has other parts, with the reason on its row; when the server was all it had,
it shows as failed with the reason.

On Windows a program named by an MCP server is looked up on PATH like a shell would (`.exe`, `.cmd`, `.bat`). An npm
shim (`.cmd`) is started through cmd.exe with every argument quoted; an argument that cmd.exe cannot carry safely
(a quote or `%`) is refused. A program that is not installed is named in the error, with what to do.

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

**anthropics/claude-code** (a marketplace of 12 plugins whose entries point into another repository) was used to
check the Claude format with real plugins: `feature-dev` (1 command, 3 agents), `pr-review-toolkit` (1 command,
6 agents) and `hookify` (1 skill, 4 commands, 1 agent, 4 hook entries that are reported as not running) installed
and activated.

**anthropics/skills** (a marketplace of five plugins, each a list of skill folders of one repository, `source: "./"`, `strict: false`): `document-skills` installed with its 4 skills (3.4 MB) and `claude-api` with 1, not the other folders of the repository.

## Tests

```
node --test test/plugin-claude.test.cjs        formats, marketplaces, approval text
node --test test/plugin-store-formats.test.cjs installs: Claude plugins, marketplaces, folder links, narrowing, real git
node --test test/plugin-llm.test.cjs           the llm service, model calls, Claude plugins in the runtime
node --test test/mcp-command.test.cjs          starting a program by name, .cmd shims, a program that is missing
electron test/plugin-integration.test.cjs      section J: a plugin's models in the catalogue and a real engine turn
```

The git tests use a local repository standing in for GitHub; they skip when git is missing.
