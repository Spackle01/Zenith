# Notes while the agent works

Enter while a turn runs does not stop it. It hands the main agent a **note**: the agent reads it at its next step and goes on, the way
a queued message works in Claude Code. Stop is still the button (and `/stop`); a `/command` typed while it works waits in the field.

## In the window

The note sits in the chat like any message of the user. Its mark tells where it is:

- a dim bubble with a breathing dot: sent, the agent has not got it yet;
- full brightness with a tick: the agent has been given it;
- dim with a dash: the turn ended or was stopped before the agent came to it.

What the agent says next starts below the note (the thought line before it is closed and a new one opens). The note is in the
conversation in its place, so a later message ("thanks", "continue") still knows it. A note the agent never got is handled by how the
turn ended: after Stop or an error it stays as written, marked with the dash; after a normal end it goes out as the next message (and its
bubble is replaced by that message). If the turn ended just as the note was sent, the window sends it as a normal message at once.
Text only for now: attachments stay in the field.

## How it reaches the agent

`chat:note` (preload `chat.note`, `main.cjs`) calls `chat.note(id, text)`, which puts the text into the lead's mail
(`swarm.noteFromUser`, an urgent message like a manager's). Mail was already delivered to the lead mid-turn; nothing new runs:

| The lead is | It reads the note |
|---|---|
| on an API model, working | before its next round, as a message of the user (`engine.cjs`, `o.inbox`) |
| on Claude Code, Codex or Antigravity, working | with its next tool result, under "[Read before you continue]" (`swarm.cjs` `withNotes`) |
| waiting for its team (`subagent_wait`) | at once: an urgent message ends the wait and comes back in `messages` |
| between turns, its team still at work | when `waitForTeam` wakes for it, in the next turn |
| working alone and finishing its answer | the turn goes on once with it (`chat.cjs`, `swarm.hasNote`) |

The text it is given: "Message from the user, written while you were working: ... Act on it now: change what you are doing if it asks
for that, and answer it in your next reply." With a team it adds: "If it changes what the team builds, tell the managers with
subagent_message." Only the lead gets notes; the managers learn of it from the lead.

The window is told when the note is handed over (`chat:event` type `note`, `read: true`), so the tick is the real moment. When a turn ends
with a note unread, `swarm.dropNotes()` takes it out of the lead's mail, so that it does not appear in a later turn by itself.

## A note to one agent: "@name"

A note that begins with `@` and the id or the job name of an agent of the team goes to that agent instead of the lead: `@m2 use blue`,
`@Look make it teal`, `@Slides A use the dark theme` (a name of up to four words is written as it is). `swarm.noteToAgent`:

- An agent at work reads it at its next step (an API model before its next round, a CLI with its next tool result); one that has not started reads
  it when it starts; one that is **done picks its work up again with it**, as with `subagent_message`. The bubble gets its tick when the agent has it.
- The agent is told it is addressed to it and that its report should say what it did with it.
- The lead gets a short information note ("The user sent a note to m1 “Owner” (it is not for you): …, do not work against it"), which does not wake
  it, so that it does not undo what the user asked.
- A name that is not on the team, or no team at all (one agent working alone), makes it an ordinary note for the lead, as written.
- When the turn ends or is stopped with such a note unread, it is taken back from the agent's mail too (`dropNotes`), and the window marks it as before.

## Limits

The agent reads it at its next step, not in the middle of a sentence: during one long model reply or one long shell command the note
waits for the end of it. A note goes to the lead, or with `@name` to one agent; there is no way yet to write to several at once. One note is
one message; several arrive in order.

Tests: harness section F4 (API lead mid-turn, note during the last answer, a waiting lead woken, a CLI lead's tool result, no turn / empty /
stopped). Driven in the real window with a mock model (typing, Enter, the Stop button): 13 checks. `test/parity.test.cjs` G: a note to an agent at
work, to one that had finished (it resumes), to an unknown name (it goes to the lead), the ticks, and the lead being told.
