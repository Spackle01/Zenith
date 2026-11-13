---
id: brain-links
title: Link and organise the brain
use: How folders, Home and hub notes make a vault that reads as a map and shows as clusters in the graph.
brain: true
sources: Karpathy, "LLM Wiki" (index.md as the catalog, lint pass); breferrari/obsidian-mind (Maps of Content); AgriciDaniel/claude-obsidian (wiki-lint: orphans, dead links)
---
- The graph is the product: the user sees the brain as dots (notes) and lines (links). A healthy vault shows a few hubs with clusters around them. Dots with no lines (orphans) and faint dots (links to notes that do not exist yet) are defects you fix.
- Home.md is the map. The tool lists each new note under a `## Folder` heading in Home.md, or in the nearest `Index.md` above it, with its summary. Keep the map honest: reword a line when the note changes, and keep Home under about 80 lines. When one folder passes 15 entries, make `Folder/Index.md` (a hub for that area), move the entries there, and link it from Home.
- Hubs: an Index note for an area (`Auth/Index.md`, or a plain note like `[[Auth]]`) links the notes of that area; the notes link back with `- part of [[Auth]]`. Both directions matter: a reader arriving anywhere can walk to the rest.
- Groups are the folders, and the folders group by kind, two levels at most: Project, Decisions, How-to, Gotchas, Concepts, Sources, then an area when a kind gets crowded (`Decisions/Auth/…`). A note lives in one folder; links carry every other relation. Each top-level folder is a group with a colour in the graph (it gets one with its first note); brain_group sets colours that mean something (green for Decisions, red for Gotchas, blue for Project) and can colour a sub-folder too. The user finds their way by those colours, so keep the groups few (five to eight), name them for what the notes are, and never leave a lasting note at the root.
- Link when a reader of note A would need note B. Do not link everything to everything: three precise links beat ten vague ones.
- After a batch of writes, read what the tool answered: a `Dead links` line means create those notes now or correct the names.
- Several brains: one subject each. Links never cross brains. Refer to another brain in words (`see Research: Token rotation`) and read it with brain_read and its `brain` name.
