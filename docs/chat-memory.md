# When a turn breaks off, "continue" still knows the task

Found in 0.0.17a: Antigravity was the lead of a job, a turn ended with an error, and the user's "continue" met an
agent with no memory of the chat. The work was in the workspace and in the team, but the lead did not know any of it.
Three things lost it, and all three are fixed.

1. **The window took the user's message back out of the conversation.** When a turn ended in an error with nothing
   said yet, the window removed the user's message from the history it keeps and sends with the next message
   (`chatFinish` in `app/renderer/app.js`). "Continue" then arrived as the first and only message. Now a message the
   agent received stays: with what the agent had said before it broke off, and a line
   `[The turn stopped here with an error: ...]` (or `[The user stopped this turn before any answer came.]` after Stop).
   Only a message that never reached the agent (the send itself failed) is still taken back.
2. **The CLI session was dropped on an error.** A CLI model (Antigravity, Claude Code, Codex) keeps its own session with
   every tool call and result. It was only remembered after a turn that ended well, so after an error the next turn started
   a new process from a transcript of the messages. Now the main agent's turns pass `keepOnError`
   (`app/chat.cjs`, `keepBroken` in `app/engine.cjs`): the session handle is kept when the turn breaks off or is stopped,
   and "continue" resumes that very session. If it is gone, the engine starts over from the transcript as before. The swarm's
   own agents do not keep a failed session: they are moved to another model instead.
3. **The lead was not told what happened meanwhile.** The managers keep working after the lead's turn broke off. The next
   turn now starts with `P.resumed(...)`: its previous turn stopped before it was finished (and why), whether its own
   tool calls are still in front of it, "do not start over and do not ask what the task was", plus the team state
   (`swarm.stateNote()`) and the reports that came in meanwhile (`swarm.reportsMessage`). A normal continuation gets none
   of this. The note is given once.

An API model's history of the broken turn is still dropped (an unfinished tool round is not valid to send back), so there
the lead rebuilds from the messages, the workspace, the team state and the reports.

A chat reopened after Zenith was restarted starts from the saved messages, as it always did (the session handles live in memory). What a restart used to lose
without a trace was the **team**: its agents are gone, and the lead of the next turn started without knowing there had been one. Now `app/team-save.cjs` keeps an account of it.
While a job with a team runs (every five seconds, when it changed) and when it ends, the team is written to `userData/team-snapshots/<session>.json`: the job, and for every
manager its id, name, preset, state (finished, failed, or "was working"), files and what it reported (or, while working, its task). The next turn of the same conversation
that finds the lead without its memory (a new program, or another model) and no team in the swarm is handed it once, and the file is removed.
Files older than two weeks and, beyond sixty, the oldest are cleared; a conversation that goes on without a restart is not touched by it.

**The agents come back too.** The same file holds the agents themselves (`swarm.exportAgents`): each manager and worker with its briefing, preset, files, model, effort, report, its CLI session
and its **history** (an API model's whole turn, tool calls included; a history over 250 KB is kept as its briefing and its last report). What looks like a key is masked first, as in the run log,
and the file is not written again until an agent changed (a signature of states, history lengths and reports is compared, so a quiet job costs no serialising); more than 8 MB leaves the histories out
and keeps the account. After a restart `swarm.restoreAgents` puts them back as **finished or stopped** (one that was at work when the program closed is marked stopped, with the reason), with the
same ids and parents, so that the lead is told "Its agents are back as they were … send one a message with subagent_message and it takes up its part where it was". A `subagent_message`
to one of them runs it again from its own history, as it would have before the restart (tested: the resumed agent's first request carries what it had been told and had said). The **blueprint, the structure, the shared files and the board** of the team are saved and put back with them (`swarm.exportTeam`; only into a swarm that has none), so that
`board_read` shows what it showed. What does **not** come back: anything that was running and the agents' open inboxes. A **command or server that was running** (a dev server a worker started, a watcher) is **not started again**, on purpose: running a command that nobody asked for at that moment is not something a restart should do by itself. The account says which were running ("Commands that were running when the program closed (none is running now; start one again only if the work needs it): j3 `npm run dev` (by m1.w2)"), so the lead can decide.

## What is saved is saved whole

A chat that survives an error is no use if the file that holds it is cut in half by a crash, a killed process or a full disk. Every file of Zenith's own data is
written through one function, `writeAtomic` / `writeJson` in `app/fsutil.cjs`: the text goes to a file beside the target and is renamed over it, so the old
file is whole until the new one is. On Windows the rename can fail for a moment while an indexer, a virus scanner or an editor that watches the folder has the
target open; it is tried again five times (20 to 100 ms) before it counts as a failure. A failed write leaves no temporary file.

This covers the saved chats, the instructions, the model providers (the encrypted API keys), the connected CLIs, the user's subagent preferences, the list of
projects, the plugin registry, the skills the user makes, the designs the user makes and the **notes of the brain** (and its settings). Before, eight
modules each had their own copy of the write-and-rename, and the notes of the brain, the list of projects and the skills were written in place.
`test/fsutil.test.cjs` covers it (new folders, replacing, Buffers, a target that is a folder, a folder that is a file, 250 writes in a row).

## Tests

`test/harness.test.cjs` section F (an ordinary continuation carries no note), F2 (the real chat pipeline: a lead starts a
manager, breaks off with an error; the next turn gets the task, the error, the team state and the manager's report, once)
and F3 (a fake `agy` program: the first turn opens a conversation and fails, the conversation is kept, "continue" starts
it again with `--conversation <id>`; without `keepOnError` nothing is kept; the window's source keeps the message).
