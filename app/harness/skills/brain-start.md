---
id: brain-start
title: Start a brain
use: When a project has no brain yet, or a new subject needs one: what to create, and what to write into it first.
brain: true
sources: Karpathy, "LLM Wiki" idea file (2026); breferrari/obsidian-mind (MIT); kepano/obsidian-skills (MIT)
---
- A brain is one Obsidian-style vault for one subject. The project's own knowledge goes in one brain named after the project. A different subject (research for a client, a design system, a second product) gets its own brain: brain_new with a short name and a one-line purpose. Do not start a brain for scratch work.
- A new brain holds only Home.md, the map of the vault. Seed it from what exists, never from guesses: list and read the README, the package or build files and the top folders first, then write the notes below. Leave out what you could not verify.
- Seed notes, in these folders (folders group by kind): `Project/Overview` (what it is, for whom, what state it is in), `Project/Stack and commands` (languages, versions, the commands that really run, build and test it), `Project/Layout` (the folders and entry points that matter), `Project/Rules` (conventions nobody could guess). Later notes go to `Decisions/`, `How-to/`, `Gotchas/`, `Concepts/` (the words this project uses) and `Sources/` (pages and papers relied on).
- Each folder is a group with its own colour in the graph. Once the seed is written, give the groups colours that mean something with brain_group (for example blue for Project, green for Decisions, red for Gotchas, orange for How-to, purple for Concepts, cyan for Sources), so the user reads the vault by colour from the first day.
- Each seed note links to the others it touches with [[Note name]]. The tool lists every new note in Home.md under its folder, so the map builds itself; open Home.md once the seed is written and put one sentence at its top saying what this brain is for.
- Facts first, no prose to fill space. A seed of four short true notes beats twelve vague ones.
- An existing project with a brain and a small change: do not seed again. Search, work, and add the one note the change taught you.
