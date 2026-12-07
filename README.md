# Zenith

Zenith is a desktop app (Windows, Electron) that runs an **agent swarm**: you talk to one lead agent, Zen, and it starts managers and workers on the models you connect. They work side by side in your project folder and report back. It is built for API models and the subscription CLIs (Claude Code, Codex, Antigravity); there is no local-model support.

- **A team, not one agent.** The lead decides which managers a job needs (research, design, build, composition, review, …), starts them at once and keeps them in step. Managers hand pieces to workers. A shared blueprint, a board and per-agent file ownership keep the parts fitting together. See [docs/swarm.md](docs/swarm.md).
- **Automatic capability injection & `smart_call`.** Jev routes tools, skills, and studio resources upfront per turn, agents request extra capabilities with a single `smart_call({ need })` tool, live MCP `tools/list_changed` exposes new tools immediately, and workspace session handoffs preserve continuity across sessions. See [AGENTS.md](AGENTS.md) and [docs/jev-harness.md](docs/jev-harness.md).
- **Brain mode.** Each project gets an Obsidian-style vault of short linked Markdown notes that every agent reads and writes, drawn as a graph. It is also the team's todo list: task files in `Tasks/` that managers make and workers claim, tick and extend. The team also talks there: the plan is a note that is rewritten with the reason for every change, and questions, answers and decisions are threads in `Talk/` that the user can read and write in too. See [docs/brain.md](docs/brain.md).
- **Pictures.** Attach, paste or drop a picture into a message; every agent can look at picture files and page screenshots, and a model that cannot see gets a description from one that can. See [docs/vision.md](docs/vision.md).
- **Design systems.** Eleven open-source design systems and 34 slide templates, each a full `DESIGN.md`; pick one with `/design` and the agents build from its real tokens. See [docs/designs.md](docs/designs.md).
- **Providers, plugins, MCP.** Connect API providers and CLIs in Settings, spread subagents over all of them, add plugins and MCP servers. See [docs/providers.md](docs/providers.md); the Antigravity CLI connection is in [docs/antigravity.md](docs/antigravity.md).
- **Plugins from other ecosystems.** Paste a GitHub link: Zenith plugins, DeepSeek Harness plugins (including model providers), Claude Code plugins and marketplaces, Agent Skills and MCP servers install the same way, from a whole repository or one folder of a large one. MCP servers can also be reached by their https address, with resources and, when a server asks for it, a sign-in in your browser (OAuth with PKCE, kept encrypted), and the hooks of Claude Code plugins run: before and after a tool (a guard may refuse or change the call), on your message, when the lead finishes (it can be sent back to work) and when a conversation starts. What maps to what, and what is not supported: [docs/plugins.md](docs/plugins.md).
- **What a turn did.** A turn that changes the project ends with a card of the files it created, changed and deleted, with line counts and diffs ([docs/changes.md](docs/changes.md)). Agents change several files in one `apply_patch` call, read the `AGENTS.md` notes of the user, the project and each folder, and run their looking calls together ([docs/files.md](docs/files.md), [docs/engine.md](docs/engine.md)); a very long job is summed up instead of running out of room.
- **In the chat.** Keys you paste are hidden on screen and kept out of the log, `/copy` puts the conversation on the clipboard as Markdown, a selection can be quoted into the prompt, a failed turn has a Continue button, History is searchable, `/stats` shows what the chat used (with the share the provider's cache served; `/stats steps` per request, with the time each took), Retries and Retry wait are set in Settings, a restart does not make the lead forget that it had a team, and `@name` writes a note to one agent of the team ([docs/chat-rendering.md](docs/chat-rendering.md)).
- **Automations.** `/schedule every 2h <what to do>` runs a prompt by itself in the project folder (read-only, or `--changes` to let it work), also while the window is closed (an icon in the notification area), and files the report in History. See [docs/automations.md](docs/automations.md).
- **Light on the machine.** The graph is painted only when something moves, the blurs are cheap, and the Design pane opens without a stall. What was measured and how: [docs/performance.md](docs/performance.md).
- **Updates.** The round arrow at the bottom left lights up when a newer release is published here and installs it. See [docs/updates.md](docs/updates.md).

## Install

Download `Zenith-Setup-<version>.exe` from the [releases](https://github.com/Spackle01/Zenith/releases) page and run it. It installs for your user only (no administrator rights). Zenith is not code-signed yet, so Windows SmartScreen may ask you to confirm. The release also has a `.zip` with the same app and no installer: extract it and run `Zenith.exe`. The build is x64 and runs on ARM PCs under emulation.

Your settings, API keys (encrypted with the OS), chats and logs live in `%APPDATA%\Zenith`; uninstalling keeps them.

## Run from source

Node 22 or newer.

```
npm install
npm start
```

## Build and test

```
npm test        # unit tests, then the Electron integration tests (scripted model, no network)
npm run dist    # x64 installer and zip in dist/; fails if any program in the build is not x64
```

`npm run dist` builds the x64 version on any machine (electron-builder downloads the matching Electron). Releases are made by publishing a GitHub release whose tag is the version and attaching the installer; see [docs/updates.md](docs/updates.md).

## Layout

```
app/                 the app: main process (*.cjs), harness/ (adapters, skills, presets), renderer/
rust/                Rust workspace (zenith-backend: schemas, Jev routing, policy, handoffs, swarm, codex)
app/designs/         the design library (systems, templates)
docs/                how each part works (start with docs/jev-harness.md for harness & smart_call)
test/                unit and Electron integration tests
scripts/             build checks
build/               icon
AGENTS.md / CLAUDE.md  coding agent pickup rules and build/test commands
```

Agent instructions live in Rust (`rust/crates/zenith-harness/src/prompts.rs`) wrapped by `app/harness/prompts.cjs`; manager presets and skills are Markdown files in `app/harness/presets/` and `app/harness/skills/`.

## Third-party material

Fonts, design systems, UI components and the sources the agent instructions draw on are listed with their licences in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
