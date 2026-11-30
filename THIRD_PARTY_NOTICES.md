# Third-party notices

## React Bits: Prompt Bar, Branched Menu and Thought Line

`app/renderer/app.js` contains vanilla-JS ports of the React Bits components "Prompt Bar", "Branched Menu" and "Thought Line" (https://reactbits.dev, https://github.com/DavidHDev/react-bits), restyled for Zenith.

MIT + Commons Clause License Condition v1.0

Copyright (c) 2026 David Haz

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, and distribute the Software **as part of an application, website, or product**, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

### Commons Clause Restriction

You may use this Software, including for any commercial purpose, **so long as you do not sell, sublicense, or redistribute the components themselves-whether alone, in a bundle, or as a ported version.**

### No Warranty

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Skills and manager presets

The skill files in `app/harness/skills/` and the manager presets in `app/harness/presets/` are written for Zenith. Their rules and methods draw on the following public sources; each skill names its own in its header (`sources:`). No text was copied wholesale.

- anthropics/skills, `frontend-design`, `webapp-testing` and `skill-creator` (Apache License 2.0), https://github.com/anthropics/skills
- openai/skills, `skill-creator` (Apache License 2.0), https://github.com/openai/skills: what a skill should and should not hold (only what changes the model's decisions, specificity matched to risk, cheap and precise discovery lines, one skill per kind of job). Read from the copy that Codex installs on the user's machine.
- DeepSeek Harness, `@deepseek-ai/dsh-skill` and `@deepseek-ai/dsh-tool-skill` (MIT, Copyright (c) 2026 DeepSeek): a catalog of names and one-line descriptions, and a loader that returns one skill in full on demand (`skill_get`).
- pbakaus/impeccable (Apache License 2.0), https://github.com/pbakaus/impeccable
- obra/superpowers, `brainstorming`, `systematic-debugging`, `verification-before-completion`, `writing-skills` (MIT, Copyright (c) 2025 Jesse Vincent), https://github.com/obra/superpowers
- zarazhangrui/frontend-slides (MIT), https://github.com/zarazhangrui/frontend-slides
- emalorenzo/three-agent-skills (MIT), https://github.com/emalorenzo/three-agent-skills
- vercel-labs/web-interface-guidelines, https://github.com/vercel-labs/web-interface-guidelines
- Discover three.js, "Tips and Tricks", https://discoverthreejs.com/tips-and-tricks/
- Anthropic, "How we built our multi-agent research system" (2025), https://www.anthropic.com/engineering/multi-agent-research-system
- OWASP API Security Top 10 (2023), https://owasp.org/API-Security/
- The Twelve-Factor App, https://12factor.net/

## Design library

The Design pane ships eleven open-source design systems and thirty-four slide templates. Each is summarised as a `DESIGN.md` under `app/designs/` (tokens, the idea, colour, type, layout, depth, motion, component CSS and markup, do's and don'ts); `app/designs/library.json` lists them and keeps the `source`, `license` and `credit` of every entry. The tokens are the real values of each project's default theme. The covers in `app/renderer/designs/` are pictures Zenith rendered itself from those tokens, except the slide templates' covers, which are the screenshots published with that library.

| Design system | Licence | Source |
| --- | --- | --- |
| Zag (Chakra UI) | MIT | https://github.com/chakra-ui/zag |
| Arwes (Romel Perez) | MIT | https://github.com/arwes/arwes |
| Mantine | MIT | https://github.com/mantinedev/mantine |
| Carbon (IBM) | Apache-2.0 | https://github.com/carbon-design-system/carbon |
| Primer (GitHub) | MIT | https://github.com/primer/react |
| shadcn/ui | MIT | https://github.com/shadcn-ui/ui |
| daisyUI (Pouya Saadeghi) | MIT | https://github.com/saadeghi/daisyui |
| Wired Elements (Preet Shihn) | MIT | https://github.com/rough-stuff/wired-elements |
| ascii/ui (Fede Kotek) | MIT | https://github.com/fedekotek/Ascii-ui |
| clay.css (Adrian Bece) | no licence published | https://github.com/codeAdrian/clay.css |
| Frontend Slides (Zara Zhang) | MIT | https://github.com/zarazhangrui/frontend-slides |

The slide templates are from beautiful-html-templates by Zara Zhang (MIT), https://github.com/zarazhangrui/beautiful-html-templates; their `template.html` files and `DESIGN.md` documents are shipped unchanged under `app/designs/templates/`.

clay.css publishes no licence, so no code of it is shipped: the claymorphism entry describes the technique (an outer shadow and two inner shadows on a very round shape) and its CSS and values are written for Zenith. The other systems' entries are summaries of their published tokens and conventions with CSS written for Zenith in their style; where a project's licence asks for its notice (MIT, Apache-2.0), the project, author and licence are named above.

## Fonts

DM Sans and IBM Plex Mono are licensed under the SIL Open Font License; see `app/renderer/fonts/OFL-*.txt`.

## Team coordination rules

The rules the lead, managers and workers are given (`app/harness/prompts.cjs`, `app/swarm.cjs`) are written for Zenith. They draw on the following; no code was copied, and the rules were rewritten and cut down to what Zenith needs.

- AtomicBot-ai/atomic-agent, `src/tools/fusion/` and `src/agent/policies/fusion-orchestrator-mode.ts`, `starter-skills/verify-work` (MIT, Copyright (c) 2026 Atomic Bot), https://github.com/AtomicBot-ai/atomic-agent: what a worker's brief carries, workers that never ask and do not poll for a sibling's file, reworking by saying what was wrong, stopping when no worker ran, "never report working without a command that proves it".
- obra/superpowers, `subagent-driven-development` and `dispatching-parallel-agents` (MIT, Copyright (c) 2025 Jesse Vincent), https://github.com/obra/superpowers: self-contained briefs, report statuses, a stuck agent is never retried unchanged, review by a fresh reader.
- Anthropic, "How we built our multi-agent research system" (2025), https://www.anthropic.com/engineering/multi-agent-research-system: what a delegation needs (objective, output form, boundary), scaling effort to the job.
- Fourney et al., "Magentic-One: A Generalist Multi-Agent System for Solving Complex Tasks" (2024), https://arxiv.org/abs/2411.04468: a plan the team revises when progress stalls.

## Compaction and hand-back wording

The `/compact` checkpoint (`COMPACT` in `app/harness/prompts.cjs`), the head-and-tail trimming of oversized tool output (`app/engine.cjs`, `app/harness/index.cjs`) and the wording about what a report or a finished agent means are adapted from the compaction, tool-result-pruner and subagent packages of DeepSeek Harness 0.2.2-rc.3 (`@deepseek-ai/dsh-compaction-basic`, `dsh-compaction-tool-result-pruner`, `dsh-subagent`; MIT, Copyright (c) 2026 DeepSeek), https://github.com/deepseek-ai/deepseek-harness. The text was rewritten for Zenith; no code was copied. `docs/deepseek-harness.md` records what was read and what else could be taken.

## Features read from the DeepSeek Harness 0.2 release notes

The idea of each of these was taken from the release notes of DeepSeek Harness 0.1.5 to 0.2.2-rc.5 (MIT, Copyright (c) 2026 DeepSeek), https://github.com/deepseek-ai/deepseek-harness/releases: running read-only tool calls together with results in call order (`runCalls` in `app/engine.cjs`), the summary of an over-long history (`checkpoint` in `app/engine.cjs`), the end-of-turn changed-files card (`app/changes.cjs`), the global, project and nested AGENTS.md notes (`app/agents-md.cjs`), MCP servers over HTTP with resources (`HttpMcpClient` in `app/mcp-client.cjs`, `app/mcp.cjs`), hiding keys in sent messages (`app/renderer/secrets.js`), copying a conversation as Markdown, quoting chat text in the composer, one-click continue after a failure, session search, honouring the proxy environment variables (`app/proxy.cjs`) and the caution about resolved paths in the shell tool. Only what the notes say was read: no code of DeepSeek Harness was seen or copied, and all of it is written for Zenith. `docs/deepseek-harness.md` records which parts were taken and which were not.

The `apply_patch` format (`app/harness/patch.cjs`) is the one of the `apply_patch` tool of OpenAI Codex CLI (Apache License 2.0), https://github.com/openai/codex, whose models are trained on it: the markers (`*** Begin Patch`, `*** Add File:`, `*** Update File:`, `*** Move to:`, `*** Delete File:`, `*** End Patch`, `@@`). The parser and the matching of hunks are Zenith's own. The line difference of `app/changes.cjs` is Myers' O(ND) algorithm (E. W. Myers, "An O(ND) Difference Algorithm and Its Variations", Algorithmica 1986), written from the paper.

## One-agent mode

The plugin host's model-provider service (`app/plugin-llm.cjs`) follows the adapter contract and the streaming vocabulary that DeepSeek Harness 0.2.2-rc.3 publishes in its `@deepseek-ai/dsh-llm` package (message, content-block, stream-chunk and finish shapes; MIT, Copyright (c) 2026 DeepSeek), https://github.com/deepseek-ai/deepseek-harness, so that plugins written for it run here. The implementation is Zenith's own; only the shapes of the contract were read, and no code was copied. The Claude Code plugin and marketplace layout that `app/plugin-claude.cjs` reads is documented by Anthropic (https://docs.claude.com/en/docs/claude-code/plugins); no code from it is used. `docs/plugins.md` records what each supported format maps to.

The one-agent work mode in `app/harness/prompts.cjs` (`SOLO`) is modelled on the system prompt of DeepSeek Harness (MIT, Copyright (c) 2026 DeepSeek), https://github.com/deepseek-ai/deepseek-harness: the same shape of identity line, look-before-you-change, todo checklist, smallest change, verify and report rules, without its team or delegation instructions. The wording is Zenith's own, adapted rather than copied.

## Brain skills and the graph view

The four brain skills in `app/harness/skills/` (`brain-start`, `brain-notes`, `brain-links`, `brain-keep`) are written for Zenith. Their methods draw on these public sources, named in each skill's header; no text was copied wholesale.

- kepano/obsidian-skills, `obsidian-markdown` (MIT, Steph Ango), https://github.com/kepano/obsidian-skills
- breferrari/obsidian-mind (MIT), https://github.com/breferrari/obsidian-mind
- AgriciDaniel/claude-obsidian, https://github.com/AgriciDaniel/claude-obsidian
- basicmachines-co/basic-memory (relations and observations in Markdown), https://github.com/basicmachines-co/basic-memory
- Andrej Karpathy, "LLM Wiki" idea file (2026), https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f

The note windows and the reading view (`app/renderer/note-window.js`, `note-window.css`, the Obsidian options of `md.js`) are Zenith's own code; their sizes, spacing and callout colours were taken from how Obsidian renders a note, by observing the installed app. No Obsidian code is included.

The graph in `app/renderer/brain.js` is Zenith's own code. Its force model follows d3-force (ISC License, Mike Bostock), https://github.com/d3/d3-force, and its sizes, easing and colours were modelled on how Obsidian's graph view behaves, by observing the installed app. No Obsidian code is included.

## Trader desk skills

The skill files in `app/studios/trader/skills/` are written for the Zenith Trader desk. Most are based on the trading strategy and notes the user supplied (`Beta.Derneff.Strategie`, `Derneff.Trading.Tagebuch`, `Trading-Grundlagen, Workflows und Marktverhalten`). The others are adaptations of skills from the open-source repositories below: their methods and structure were rewritten for this desk's strategy, instruments and tools. Each skill names its sources and license in its header (`sources:`, `license:`).

- tradermonty/claude-trading-skills, https://github.com/tradermonty/claude-trading-skills: `technical-analyst`, `agents/scenario-analyst`, `agents/strategy-reviewer`, `market-news-analyst`, `economic-calendar-fetcher`, `fxmacrodata-calendar`, `drawdown-circuit-breaker`, `exposure-coach`, `pre-trade-discipline-gate`, `trader-memory-core`, `signal-postmortem`, `trade-performance-coach`, `weekly-performance-digest`, `backtest-expert`, `strategy-pivot-designer`. MIT License, Copyright (c) 2026 TraderMonty.
- jakeschincariol/day-trader-skill, https://github.com/jakeschincariol/day-trader-skill: `trader-news`, `trader-exit`, `trader-risk`, `trader-entry`, `trader-timemachine`. MIT License, Copyright (c) 2026 Jake Schincariol.
- agiprolabs/claude-trading-skills, https://github.com/agiprolabs/claude-trading-skills: `regime-detection`, `exit-strategies`, `trade-journal`. MIT License, Copyright (c) 2026 AGIPro.
- joshyattridge/smart-money-concepts, https://github.com/joshyattridge/smart-money-concepts: the definitions of swing highs and lows, BOS, CHoCH and FVG in its README. MIT License, Copyright (c) 2020 NeuralNine.
- The bull/bear debate idea of TauricResearch/TradingAgents (Apache License 2.0), https://github.com/TauricResearch/TradingAgents, shaped the `bear-case` skill. No text or code was taken from it.

The four MIT licenses above share this text:

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
