---
id: brain-keep
title: Keep the brain useful
use: When to read and when to write the brain during a job, how to keep it true, and what never goes in.
brain: true
sources: breferrari/obsidian-mind (named triggers, say what came back); Karpathy, "LLM Wiki" (ingest, query, lint; file good answers back); kepano (keep agent content in its own vault)
---
- Read first, at these moments: you get a task; you are about to change a file or area you have not touched in this job; you are about to decide between options; you are about to ask the user something; an error shows up twice. brain_search the nouns (feature, file, error text, library), read the best hit, and say which notes you used in your plan or first message. If nothing comes back, write "nothing recorded" and go on.
- Write at these moments, in the same step as the work, not at the end: a decision is made (what and why); a fact is verified; a command or procedure works; something surprising cost time; a source decides a question; you learn how a part is built. It takes one brain_write.
- A good answer is a note too. If you worked out a comparison, a root cause or a how-to for the user, file it so the next agent does not rework it.
- Before you finish: list what you did, check each lasting thing is in a note, and that the notes link to each other. Fix the dead links the tool reported.
- Lint as you pass through a topic: a note that contradicts the new fact is corrected or marked `superseded by [[…]]`; two notes saying the same thing become one; a term that appears in three notes without a note of its own gets one; a claim you can see is stale is updated.
- Update instead of duplicate; append: true for logs and tables. Search before you create.
- Never write: secrets, keys, tokens, personal data, full transcripts, your own reasoning, or a copy of the code or README. For something already in the code, write where to look and what surprised you.
- Brain mode is for the project's knowledge. Do not put the user's private notes into it, and do not edit the brain with write or edit: only the brain tools keep it valid.
