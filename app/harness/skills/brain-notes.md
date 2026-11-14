---
id: brain-notes
title: Write a brain note
use: One short, named, linked note per idea, in a shape the next agent can use
brain: true
sources: kepano/obsidian-skills, obsidian-markdown (MIT); basicmachines-co/basic-memory (observations and relations); Karpathy, "LLM Wiki" (2026)
---
- The file name is the title and states the claim: `Decisions/Refresh tokens rotate on use.md`, linked `[[Refresh tokens rotate on use]]`. Plain words, none of `: / \ ? * " < > |`. Pick it once: a rename breaks links.
- Pass a one-line `summary` (the tool writes the frontmatter). First paragraph is the answer in two or three sentences, then only what is needed to act on it. About 60 lines; the cap is 140 lines / 6000 characters, and a note at the cap is split, not grown.
- Name things exactly: paths, commands, versions, numbers.
- Shapes: decision (chosen, rejected and why, what would change it); fact (the claim, how it was verified); how-to (numbered steps, the command, the output that proves it); gotcha (the symptom as the next agent will search it, cause, fix; `> [!warning] Symptom`); source (link, date, the two sentences that matter); concept (what the word means here).
- Relation lines say how notes connect: `- part of [[Auth]]`, `- uses [[Session service]]`, `- supersedes [[Old policy]]`. Every note links up to its hub and sideways to a related note; fix the dead links the tool reports.
- Update the note that covers the thing (`append: true` for a log or a table); mark a changed fact `superseded by [[New note]]`; delete nothing.
