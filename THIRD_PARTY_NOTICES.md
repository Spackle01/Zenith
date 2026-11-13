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

- anthropics/skills, `frontend-design` and `webapp-testing` (Apache License 2.0), https://github.com/anthropics/skills
- pbakaus/impeccable (Apache License 2.0), https://github.com/pbakaus/impeccable
- obra/superpowers, `brainstorming`, `systematic-debugging`, `verification-before-completion` (MIT, Copyright (c) 2025 Jesse Vincent), https://github.com/obra/superpowers
- zarazhangrui/frontend-slides (MIT), https://github.com/zarazhangrui/frontend-slides
- emalorenzo/three-agent-skills (MIT), https://github.com/emalorenzo/three-agent-skills
- vercel-labs/web-interface-guidelines, https://github.com/vercel-labs/web-interface-guidelines
- Discover three.js, "Tips and Tricks", https://discoverthreejs.com/tips-and-tricks/
- Anthropic, "How we built our multi-agent research system" (2025), https://www.anthropic.com/engineering/multi-agent-research-system
- OWASP API Security Top 10 (2023), https://owasp.org/API-Security/
- The Twelve-Factor App, https://12factor.net/

## Design library previews

The Design pane ships preview images and style guides for eight design styles from the designmd.app library (https://designmd.app/library): SOFTWAVE — neumorphic player, Bold Portfolio Hero, Conceptual Sketch / Doodle Art, Neobrutalismo Crítico, Flat Design, Brutalist Web Design, De Stijl Abstrato, Grunge Rock dos Anos 90. Each entry keeps its `source` URL in `app/designs/library.json`; the previews are the pictures published with those pages.

The six skills are credited in `app/designs/skills.json` (`source`, `credit`): Refactoring UI (Adam Wathan & Steve Schoger), Material Design 3 (Google), Apple Human Interface Guidelines (Apple), Jakob Nielsen's 10 usability heuristics (Nielsen Norman Group), WCAG 2.2 (W3C/WAI) and the W3C Design Tokens format. Their previews are the sites' own social images, except WCAG 2.2, whose card was drawn for Zenith.

## Fonts

DM Sans and IBM Plex Mono are licensed under the SIL Open Font License; see `app/renderer/fonts/OFL-*.txt`.

## One-agent mode

The one-agent work mode in `app/chat.cjs` (`SOLO`) is modelled on the system prompt of DeepSeek Harness (MIT, Copyright (c) 2026 DeepSeek), https://github.com/deepseek-ai/deepseek-harness: the same shape of identity line, look-before-you-change, todo checklist, smallest change, verify and report rules, without its team or delegation instructions. The wording is Zenith's own, adapted rather than copied.

## Brain skills and the graph view

The four brain skills in `app/harness/skills/` (`brain-start`, `brain-notes`, `brain-links`, `brain-keep`) are written for Zenith. Their methods draw on these public sources, named in each skill's header; no text was copied wholesale.

- kepano/obsidian-skills, `obsidian-markdown` (MIT, Steph Ango), https://github.com/kepano/obsidian-skills
- breferrari/obsidian-mind (MIT), https://github.com/breferrari/obsidian-mind
- AgriciDaniel/claude-obsidian, https://github.com/AgriciDaniel/claude-obsidian
- basicmachines-co/basic-memory (relations and observations in Markdown), https://github.com/basicmachines-co/basic-memory
- Andrej Karpathy, "LLM Wiki" idea file (2026), https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f

The note windows and the reading view (`app/renderer/note-window.js`, `note-window.css`, the Obsidian options of `md.js`) are Zenith's own code; their sizes, spacing and callout colours were taken from how Obsidian renders a note, by observing the installed app. No Obsidian code is included.

The graph in `app/renderer/brain.js` is Zenith's own code. Its force model follows d3-force (ISC License, Mike Bostock), https://github.com/d3/d3-force, and its sizes, easing and colours were modelled on how Obsidian's graph view behaves, by observing the installed app. No Obsidian code is included.
