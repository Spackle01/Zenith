# Zenith

Zenith is a desktop app (Windows, Electron) that runs an **agent swarm**: you talk to one lead agent, Zen, and it starts managers and workers on the models you connect. They work side by side in your project folder and report back. It is built for API models and the subscription CLIs (Claude Code, Codex, Antigravity); there is no local-model support.

- **A team, not one agent.** The lead decides which managers a job needs (research, design, build, composition, review, …), starts them at once and keeps them in step. Managers hand pieces to workers. A shared blueprint, a board and per-agent file ownership keep the parts fitting together. See [docs/swarm.md](docs/swarm.md).
- **Brain mode.** Each project gets an Obsidian-style vault of short linked Markdown notes that every agent reads and writes, drawn as a graph. It is also the team's todo list: task files in `Tasks/` that managers make and workers claim, tick and extend. The team also talks there: the plan is a note that is rewritten with the reason for every change, and questions, answers and decisions are threads in `Talk/` that the user can read and write in too. See [docs/brain.md](docs/brain.md).
- **Pictures.** Attach, paste or drop a picture into a message; every agent can look at picture files and page screenshots, and a model that cannot see gets a description from one that can. See [docs/vision.md](docs/vision.md).
- **Design systems.** Eleven open-source design systems and 34 slide templates, each a full `DESIGN.md`; pick one with `/design` and the agents build from its real tokens. See [docs/designs.md](docs/designs.md).
- **Providers, plugins, MCP.** Connect API providers and CLIs in Settings, spread subagents over all of them, add plugins and MCP servers. See [docs/providers.md](docs/providers.md); the Antigravity CLI connection is in [docs/antigravity.md](docs/antigravity.md).
- **Plugins from other ecosystems.** Paste a GitHub link: Zenith plugins, DeepSeek Harness plugins (including model providers), Claude Code plugins and marketplaces, Agent Skills and MCP servers install the same way, from a whole repository or one folder of a large one. What maps to what, and what is not supported: [docs/plugins.md](docs/plugins.md).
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
app/                 the app: main process (*.cjs), harness/ (agent tools, prompts, presets, skills), renderer/
app/designs/         the design library (systems, templates)
docs/                how each part works
test/                unit and Electron integration tests
scripts/             build checks
build/               icon
```

Agent instructions are in one place, `app/harness/prompts.cjs`; manager presets and skills are Markdown files in `app/harness/presets/` and `app/harness/skills/`.

## Third-party material

Fonts, design systems, UI components and the sources the agent instructions draw on are listed with their licences in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
