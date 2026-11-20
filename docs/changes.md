# What a turn changed

A turn that changes the project ends with a card under its answer: how many files, the lines added and removed, and a row for each file
(`A` new, `M` changed, `D` deleted). A row of a changed file opens its diff in place; the arrow at its end opens the file (Shift reveals it
in the folder); the header folds the list (folded from the start when more than six files changed). Green and red are only the counts and the
diff, the rest of the card looks like the cards of files handed over.

The card is kept with the chat: a reopened chat shows it again with the files and the counts, without the diffs (they can be long, and are
only worth keeping while the turn is fresh).

## Where the information comes from

Two sources (`app/changes.cjs`); the second finds what the first cannot see.

1. **The file tools say what a file held before they write it** (`record`, `beforeWrite`). That gives exact line counts and a diff for
   everything an agent writes with `write`, `edit` or `apply_patch`, in or out of the workspace, for the lead and for every agent of the
   team. Only the first write of a file in a turn counts (the card compares the start of the turn with its end).
2. **A listing of the workspace** (names, sizes and times of the files, no contents) taken when the turn starts and again when it ends. It
   finds what a shell command, a download or a copied design made: those files are listed as added, changed or deleted, with the lines of
   a new file but no counts for a changed one (nobody kept what it held).

A file that ends the turn with the text it started with is no change; a file made and deleted again is not listed. The listing does not go
into `node_modules`, `.git`, `dist`, `build`, `out`, `target`, caches, virtual environments or the `Brains` folder, and gives up on a
folder of more than 30,000 files (then only what the file tools wrote is shown). The second listing, which ends the turn, has 3 seconds;
past that the card shows what the tools wrote. A plan (which only reads) and a turn that was stopped have no card.

## The numbers

The difference of two files is worked out line by line with Myers' algorithm (`diffOps`). The start and the end that did not change are cut
away first, so an edit in the middle of a 20,000 line file is a small problem (about 10 ms); two files with nothing in common beyond 1,200
edits are taken as replaced whole. A text file up to 512 KB has counts and a diff; a bigger or binary file is listed without. The diff is a
unified diff with two lines of context, at most 160 lines per file, for the first 24 files and 160 KB in all; a card lists 200 files and says
how many more there were.

## Code

- `app/changes.cjs`: `Tracker` (`record`, `finish`), `begin`/`end` (the tracker of the turn), `diffOps`, `unified`, `scan`.
- `app/chat.cjs`: starts the tracker with a working turn, sends `chat:event` type `changes` ({ files, more }) just before `done`.
- `app/renderer/app.js` `changesCard`, `renderChanges`; styles `.chg-*` in `styles.css`; saved by `app/history.cjs` as `changed`.

## Tests

```
node --test test/changes.test.cjs   the diff (400 random pairs against a textbook longest-common-subsequence), the tracker, the listing
electron test/parity.test.cjs       C: the real chat pipeline with an edit, a new file and a shell command
```
The card in the real window (rows, counts, the diff opening, folding, light theme, reopening a saved chat) was checked over the debugging
port with a scripted model.
