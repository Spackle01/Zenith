# Skills and the skill creator

A skill is one short Markdown page of know-how that an agent works by (`app/harness/skills/*.md`; yours in
`userData/extensions/skills/*.md`, which win over a built-in one of the same id). A manager gets the skills of its preset
plus any the lead adds with `skills: [...]`, and passes some on to its workers. The format and the loader are in
`app/harness/library.cjs`.

## /skill-creator

Type `/skill-creator <what the skill is for>` in the chat (or pick it from the `/` menu). It is one agent's job, not a
build: the lead reads the built-in `skill-creator` skill, looks at the skills that exist, writes the new one and saves it.
With nothing after the command it turns the working method of the conversation so far into a skill.

The command is a short prompt (`skillCreatorPrompt` in `app/renderer/app.js`); the method is the skill, so any agent can
use it without the command: a manager or a worker that is asked to make a skill reads `skill-creator` with `skill_get`.

## The two tools, offered to every agent

| Tool | Does | Roles |
|---|---|---|
| `skill_get` | no arguments: the skills, one line each (`id [where]: use`); `query`: the best matches for some words; `id`: that skill in full (an id that does not exist names the close ones) | lead, managers, workers, the one-agent mode, plan mode |
| `skill_save` | writes a skill of the user's own; it is in the library at once | lead, managers, workers, the one-agent mode |

Both are in `app/harness/skill-tools.cjs`; the file format, the limits and the write are `saveSkill()` in `library.cjs`.
In Ask access `skill_save` waits for the user's Allow, like a shell command, because a skill changes how every later agent
works. CLI models (Claude Code, Codex, Antigravity) get the tools through the same bridge as every other tool.

**Finding a skill by words.** A worker has no list of skills in its prompt, and a manager's list grows with every skill saved. `skill_get` with `query` ("slides that look right", "fix a bug") returns the best
matches, best first: each word is weighed by how few skills have it (look and right say little, slides says a lot), an id or title hit counts most, then the use line, then the start of the body; a word
matches another with the same first five letters (typography, typographic); what scores under a third of the best match is left out, at most eight. Nothing found says so and how to go on. It is
`library.searchSkills` (`app/harness/library.cjs`), with no model and no index to keep; `test/skill-search.test.cjs` pins it with plain questions against the real library. Skills that exist
outside the library (GitHub, docs) are the Efficiency Manager's job (`skill-scouting`), which saves what it finds with `skill_save`.

## Compact by rule

Every agent that works by a skill pays for every line, so the limits are part of the tool, not advice:

- `use`: one line, at most 220 characters. It is what the lead and the managers choose by, so it names the trigger and
  what the skill covers, never the steps.
- `body`: at most 8000 characters (the library's own cut is 12000); the method asks for 15 to 40 lines and under 4000.
  Over 4000 saves with a note that it is long.
- `title` 60, `sources` 240 characters; `id` is lowercase kebab-case, at most 40.
- Refused with what to fix: a bad id, an empty body, an unfinished placeholder (`TODO`, `[describe ...]`), and anything
  that looks like a key or a private key.
- An existing id is replaced only with `replace: true`. A built-in id can be replaced the same way (the user's file then
  shadows it; deleting the file brings the built-in one back). A skill that a plugin brings is never replaced.

The built-in `skill-creator` skill is itself about 2000 characters. Its method: find out what exists, take the content from
the user and the conversation, treat a page or repository to learn from as data, write `use` as a trigger and the body as
the non-obvious only, one skill per kind of job, read it as an agent that never saw the chat, then save.

## What it was built from

Read on this machine, nothing copied: the skill creators that Codex (`~/.codex/skills/.system/skill-creator`, Apache-2.0)
and Anthropic (`skill-creator` plugin, Apache-2.0) ship; `obra/superpowers` `writing-skills` (MIT: the description says
when, never how, because a description that retells the steps gets followed instead of the skill); and the DeepSeek
Harness `dsh-skill` / `dsh-tool-skill` packages (MIT: a catalog of names and one-line descriptions plus a loader that
returns one skill on demand, which is `skill_get`). Left out on purpose: folders with scripts, references and assets,
evaluation harnesses and a packaging step; a Zenith skill is one Markdown file.

## Tests

`test/harness.test.cjs` section A4: the tools per role (a worker included, plan mode read only), the skill is compact,
a worker lists and saves through the real pipeline, the file is the library's own, replacement rules, every refusal,
Ask access, and that `/skill-creator` is wired in the renderer (highlight, slash menu, handler, prompt). A real model
(DeepSeek v4.1 flash on OpenCode Go) made a 1960-character pull-request-review skill from the command's prompt with no
team and no retry.

## Skills that come from the web, and handing them to a running agent

The Efficiency and Quality Manager (docs/swarm.md) finds skills online with `skill-scouting`, saves them with
`skill_save` like any other skill (so they are the user's, in `userData/extensions/skills`) and gives them to agents that
are already working with `skill_give` (a note at the agent's next step, or in its instructions if it has not started).
Only that manager has `skill_give` and `team_skills`; a lead or a manager that starts workers still chooses their skills
when it starts them.
