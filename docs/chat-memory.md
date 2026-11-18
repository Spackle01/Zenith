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

Not covered: a chat reopened after Zenith was restarted starts from the saved messages, as it always did (the session
handles live in memory).

## Tests

`test/harness.test.cjs` section F (an ordinary continuation carries no note), F2 (the real chat pipeline: a lead starts a
manager, breaks off with an error; the next turn gets the task, the error, the team state and the manager's report, once)
and F3 (a fake `agy` program: the first turn opens a conversation and fails, the conversation is kept, "continue" starts
it again with `--conversation <id>`; without `keepOnError` nothing is kept; the window's source keeps the message).
