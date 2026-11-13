---
id: brain-notes
title: Write a brain note
use: One idea per short note, named and linked the way Obsidian expects, in a shape the next agent can use in seconds.
brain: true
sources: kepano/obsidian-skills, obsidian-markdown (MIT); basicmachines-co/basic-memory (observations and relations); Karpathy, "LLM Wiki" (2026)
---
- The file name is the title, and the title is the claim: `Decisions/Refresh tokens rotate on use.md`, not `Auth notes.md`. Plain words, no `: / \ ? * " < > |`. A link to the note is `[[Refresh tokens rotate on use]]`, the file name without `.md`. Pick the name once; a renamed note breaks the links to it.
- Pass a one-line `summary`. The tool writes the frontmatter (title, summary, updated); you write the body: Markdown, no frontmatter, no transcript.
- First paragraph = the answer in two or three sentences. Then only what is needed to act on it. Aim for 60 lines; the cap is 140 lines / 6000 characters, and a note at the cap is split in two, not grown.
- Name things exactly: paths, commands, versions, field names, numbers. "Run `npm run build:web`; output lands in `dist/`" beats "build the app".
- Kinds and their shape:
  - decision: what was chosen, what was rejected and why, what would change it.
  - fact: the claim and how it was verified (file, command, page).
  - how-to: numbered steps, the command, the output that proves it worked.
  - gotcha: the symptom as the next agent will search for it, the cause, the fix. Mark it `> [!warning] Symptom`.
  - source: link, date, and the two sentences that matter.
  - concept: what the word means in this project.
- Link inside the prose with `[[Note name]]`; link outside with `[text](https://…)`. Say how notes relate in plain relation lines the graph and the next agent can read: `- part of [[Auth]]`, `- uses [[Session service]]`, `- supersedes [[Old token policy]]`, `- caused by [[Clock drift]]`.
- Every note links to at least two others: one up to its hub, one sideways to a related note. The tool lists links that point at nothing; make that note or fix the name.
- Update the note that already covers the thing: brain_write its path with the corrected body, or append: true for a log or a table. Delete nothing; mark a changed fact `superseded by [[New note]]`.
