# Automations

A prompt that Zenith runs by itself, on a schedule, in a project folder. The answer is filed in History as a chat of its own, and a notification says it is there. (`app/automations.cjs`
is the schedule and the list; `chat.runHeadless` does the run; `main.cjs` has the icon in the notification area and the start with Windows.)

## Making a task

In the chat of the project, with the model and effort that task should keep:

```
/schedule every 2h check whether the tests still pass
/schedule daily 09:00 summarise what changed yesterday
/schedule --changes every 6h update the changelog
```

`every <n>m|h|d` (not more often than every 5 minutes, not less often than every 30 days; `1.5h` is fine), `hourly`, or `daily HH:MM` (local time). Then what to do. A task keeps
**the model and the effort of the chat it was made in, and the project folder that is open**. A wrong command is answered with the two ways to write it, and nothing is made. At most 20 tasks.

**`--changes`** is the one thing that lets a run change anything. Without it a task is **read-only**: it is given the tools that look (read, search, list, the web) and not the ones that write or
run commands, and its instructions say that nobody is watching and that it should finish with a short report. With `--changes` it works like a chat with Turbo access: it may write files and run commands in
its folder with no one there to ask, and the list says "may change files" next to it. There is no third kind: a task cannot ask the user for a permission, because no one is there.

Settings > Automations lists the tasks: the name, how often, read-only or may change files, the model, and the last result (the time and the first words of the report, or "Failed" and why) or the next run.
Each row has **Run now**, **Switch off / on** and **Remove**. (A task that is switched on again counts from then: it does not owe the runs it missed meanwhile.)

## How a run goes

- **A run at a time, and never against a chat.** The agents of a run and of a chat are the same program, so a run starts only when no chat is going; if one is, it waits and is tried again at the next
  check (every 30 s). A message the user sends while a run is going is answered with "The automation “…” is running. Try again when it has finished." and goes nowhere. Two tasks that are due run one
  after the other, the one that has been due longest first.
- **It works in the task's folder**, whatever project the window has open: the tools, the notes in `AGENTS.md`, the card of changed files all see that folder.
- **One agent does it** (no team), with no brain, on the task's model.
- **A task that was due while Zenith was closed runs once** when it is open again, not once for every period it missed. The first check is twenty seconds after start, so that the window and the plugins can start first.
- **A run that fails** (the provider is at its limit, the key is wrong) is written down as failed, with the reason, and the answer chat says it did not finish; the next try is at the next time. A run that takes more than two hours is stopped.
- **The answer** is a chat in History (`auto-…`) with what was asked and the report. A notification says it is there, and clicking it opens Zenith.
- If Zenith is quit (or the window is closed with "keep running" off) while a run is going, the run is stopped and written down as not finished.

## When the window is closed

With at least one task switched on, closing the last window **does not quit Zenith**: it stays, with an icon in the notification area (Open Zenith, how many automations are on, Quit Zenith), and runs its
tasks. The first time it says so in a notification. Opening it again (the icon, or starting Zenith) brings the window back and removes the icon. When the last task is switched off or removed while only the
icon is there, nothing is left to stay for and Zenith quits.

Two switches at the bottom of the tab:

- **Keep running when closed** (on by default). Off: closing the window quits, and the tasks run only while the window is open.
- **Start with Windows** (off by default): Zenith starts when the user signs in, **hidden** (only the icon), so that the tasks run after a restart. Only an installed copy does this; a copy run from source does not
  register itself.

## Why it is built this way

The risk of a task that runs by itself is that it does something nobody asked for, at a time nobody is looking. So: read-only unless the user said `--changes` in so many words; the list says which; one run at
a time and never beside a chat; the program stays in the background only while a task is switched on, with an icon that opens it and quits it; and everything a run did is a chat that can be read.

## Tests

```
node --test test/automations.test.cjs   the grammar, when a task is due, the list on disk, the runner with a clock (one at a time, failures, busy, run now)
npx electron test/parity.test.cjs       section L: headless runs in the real chat pipeline (read-only tools, the task's folder, may-change, busy in both directions, a failed run)
```

Also run in the real program with a mock model: `/schedule` in the chat makes tasks and answers a wrong command; Settings > Automations lists them, runs one (the report is in the row and in History), switches
one off, removes, saves the two switches; closing the window with a task on leaves the program running with no window, a run then goes through, and switching the last task off quits it; with "keep running" off,
closing the window quits. Not tried: the notification and the icon as the user sees them, and starting with Windows (it needs an installed copy).
