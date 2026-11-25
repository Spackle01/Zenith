---
id: state-architecture
title: State and transitions architecture
use: Model client, simulation, and app state cleanly with explicit finite state machines, invariants, and race-free async updates
sources: tasktrooper/catalog game-state-machines-and-ai (MIT); affaan-m/everything-claude-code frontend-patterns (MIT)
---
Eliminate impossible UI states, boolean flag spaghetti, and out-of-order async overwrites by making transitions explicit.

- **Single status enum over multiple booleans:** Replace `{ isLoading, isError, isReady, isEditing }` combinations with one finite state (`'idle' | 'loading' | 'ready' | 'error'`) or explicit transition table `(state, event) -> nextState`.
- **Pure reducers and isolated side effects:** Keep state transitions deterministic in pure functions (same state + action = same next state) and trigger timers, fetch calls, audio, or DOM writes outside transition calculation.
- **Guarded async state:** Give every fetch, search, or debounce job an `AbortController` or monotonic sequence token; ignore stale responses whose token no longer matches the active state.
- **Derive instead of duplicating:** Compute filtered views, totals, selection validity, and button disabled states from canonical state rather than keeping shadow copies that go out of sync.
- **Bounded history and undo:** Cap snapshot or undo/redo stacks explicitly and push only on committed actions, never mid-drag every pointermove tick.
- **Explicit error and empty recovery:** Every non-happy transition defines what clears on retry and gives the user a working path out of error or empty states.
