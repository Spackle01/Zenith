# Files: the tools, the patch, and the notes people leave for agents

Every agent works on files through seven tools (`app/harness/fs-tools.cjs`): `read`, `write`, `edit`, `apply_patch`, `list`, `glob` and
`grep`. They work in the workspace folder; a path outside it is for what the user asks for, and Ask access asks first (docs/access.md).
Reading comes before changing: `write` and `edit` refuse a file the agent has not read, or one that changed since it did. In a team a
file that a running agent owns is refused to everyone else (docs/swarm.md); that goes for every file a patch names too.

`list`, `glob` and `grep` walk the folder without the backend's file-tool lock and off its async threads, so a search over a big tree
holds no other agent's `read` or `edit`. `grep` reads and tests about a hundred files at a time on several threads, and a file whose
whole text has no match is never split into lines; its output keeps the walk's order and stops at 250 matches where a search of one
file after another would (`FsToolEngine::grep` in `rust/crates/zenith-tools/src/fs_tools.rs`).

## apply_patch

One call that adds, changes, moves and deletes several files, in the format that GPT and Codex models are trained on. It saves rounds in a
refactor (ten `edit` calls are ten rounds; a patch is one). Whether a given model reaches for it was not measured: it is offered like the
other file tools, and the description carries the format.

```
*** Begin Patch
*** Add File: docs/new.md
+first line
*** Update File: src/app.js
*** Move to: src/main.js              (optional)
@@ function start()                   (optional: a line of the file to look for first)
 context line                         (a space: stays)
-line to remove
+line to add
*** Delete File: old.txt
*** End Patch
```

- A part of a change is found by its context and removed lines, which must be in the file: exactly, else ignoring spaces at the end of a
  line, else ignoring indentation (the lines that are added are written as they are). A patch written from an old reading of a file does
  not match, and that is its safety: **nothing is written unless every part fits**, and the answer says which part did not and what it
  looked for.
- A file with CRLF line ends stays CRLF; a file without a last newline stays without one. An empty line in a hunk is a blank line of
  context (models often leave out the space).
- A heredoc around it (`apply_patch <<'EOF' … EOF`) is accepted. The same file twice, an `Add File` that exists, a `Move to` onto a
  file, a binary file and a file over 10 MB are refused, all before anything is written.
- The answer lists what was done with the counts (`Updated src/app.js (+2 −1)`), and the agent may `edit` a file it just patched without
  reading it again.
- The checks for who may write a file (ownership, shared files, the lead not building) run for **every path** the patch names, before it
  starts (`app/swarm.cjs` `call`; `patch.cjs` `targets` lists the paths).

Not offered in plan mode (it only reads). Code: `app/harness/patch.cjs` (the format), `fs-tools.cjs` `patchTool` (the files).

## Notes in AGENTS.md and ZENITH.md

People keep instructions for agents in Markdown files. Zenith reads three places (`app/agents-md.cjs`); in each, `ZENITH.md` is read
before `AGENTS.md` and the first that has text is the note.

| Where | What it is | When agents get it |
|---|---|---|
| `~/.agents/AGENTS.md` (or the folder in `ZENITH_AGENTS_HOME`) | what the user wants in every project | in the instructions of every agent, first |
| the workspace folder | the project's rules | in the instructions of every agent, after the global one |
| a folder below the workspace | the rules of that part | with the result of the first `read`, `write`, `edit` or `apply_patch` of a file in that folder (or below it), once per agent |

Each place has a budget of its own (6000, 12000 and 4000 characters), so a long project file cannot push the global one out. A folder's
note comes with the outer folders' notes that the agent has not had yet (at most three in one answer), outermost first, and is not
repeated for that agent while the workspace stays the same. `node_modules`, `.git` and the like are never read for notes. The CLI models
(Claude Code, Codex) do not read these files themselves (Zenith starts them without it), so they get the same notes the same way.

The user's custom instructions in Settings are a fourth place and stay first of all.

## What a write tells the changes card

Before a file tool writes, it says what the file held (`beforeWrite`, `app/changes.cjs`), so that the card under the answer has exact
counts and a diff (docs/changes.md).

## Tests

```
node --test test/patch.test.cjs      the format, the matching, CRLF, all or nothing, moves, refusals, edit after patch
node --test test/agents-md.test.cjs  the three places, budgets, once per agent, skipped folders
electron test/parity.test.cjs        B (notes reach the agent through the real chat) and E (a patch does not get round ownership)
```
