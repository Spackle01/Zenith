# Chat rendering

What Zen writes is drawn as rich content, not as plain text: the answer itself is the
interface. Everything here is dependency-free (`app/renderer/md.js`) and safe for
untrusted model output.

## What a message can contain

| In the answer | In the chat |
|---|---|
| `#`, `##` … | headings |
| `**bold**`, `*italic*`, `~~strike~~`, `` `code` `` | inline styles |
| `- a` / `1. a` / nested / `- [x] done` | lists, nested lists, checkboxes |
| `> note` | quote with a rule |
| `\| a \| b \|` | a table; in a narrow column each row becomes labelled lines |
| ```` ```js … ``` ```` | code block with language and **Copy** |
| ```` ```diff ``` ```` | added and removed lines coloured |
| `[name](path)` to a workspace file | a file chip: click opens it, Shift-click shows it in the folder |
| `![what it shows](img.png)` | the picture, resolved against the workspace, click to enlarge |
| `https://…` | a link that opens in the browser |

Raw HTML never becomes markup: the text is escaped before anything else runs, and a
link keeps only `http:`, `https:` and `mailto:` (a local path becomes a file chip,
anything else stays text).

## Diagrams

Three fenced blocks are drawn as pictures instead of code:

    ```mindmap
    Launch
      Material
        Concept
        Research
      Craft
        Look
        Composition
    ```

    ```flow
    idea[Concept] --> design[Look]
    idea --> content[Facts]
    design --> build[Deck]
    content --> build
    build --> check[Kritik]
    ```

    ```bars
    Speed: 9
    Cost: 3
    Quality: 7
    ```

The indented outline becomes a tree; a `flow` line is `from --> to`, optionally
`from -- label --> to` or `from -->|label| to`, with `id[box]`, `id(round)` and
`id{decision}` shapes. `bars` reads `Label: number` lines.

Text is measured with the real font so a box is exactly as wide as its label and
columns never overlap. In a narrow chat column the tree turns into an indented map and
a graph that would not fit is written out as a list of steps: **the chat never scrolls
sideways**, and no diagram is scaled down to unreadable text.

## Files handed over

`present` (in `app/harness/index.cjs`) takes 1–4 finished files and shows them as cards
under the answer: icon, name, one line of description, size, and **Open**. Shift-click
shows the file in its folder. The cards are saved with the chat, so reopening it puts
them back where they were.

The tool quotes paths against the workspace and reports what it could not hand over, so
a model that names a file it never wrote gets told, instead of promising a card that
does not exist.

## What a turn changed

A turn that changed files ends with a card of them (rows, counts, diffs on a click): docs/changes.md.

## Quotes, keys, copying, continuing, searching

- **Quote.** Select text in an answer and a small **Quote** button appears over it; a click puts the text in the prompt as a Markdown quote
  (`> …`) after what is already written, the caret below it. A sent message that begins with quote lines shows them small (three lines, a click
  opens the rest) above what was written; the model gets the Markdown as it is. A selection in one of your own messages, or in an error, offers
  no button.
- **Keys you paste.** A key or token in a message you send (a provider's `sk-…`, GitHub and AWS keys, JSON web tokens, a bearer header, a private
  key block, a password in an address, `API_KEY=…`-style assignments) is hidden in its bubble as `sk-p••••••Uv`; a click shows it, another hides it
  again. Only the screen is covered: the model and the saved chat have the text as written. The run log (`logs/swarm.log`) never holds them
  (`app/renderer/secrets.js`, which both the window and the main process load). Plain text that only looks like a code is left alone; the rules and what
  they leave alone are in `test/secrets.test.cjs`.
- **/copy.** Puts the whole conversation on the clipboard as Markdown (`## You`, `## Zen`, the attached files, and the files each turn changed),
  with the keys hidden (`app/renderer/transcript.js`).
- **Continue.** A turn that ends in an error shows **Continue** under it (not for "not connected" or "nothing to send", where it would not help);
  one click sends "continue", which the lead reads as "go on from where you were" (docs/chat-memory.md).
- **Search in the History panel.** The field at the top filters the chats: every word of the query in the title shows the chat at once, every word
  anywhere in its messages a moment later. The main process keeps the lowercased text of every chat in memory and reads a file again only when it
  changed, so the first search over 150 chats of 10 KB costs about 70 ms and the next 15 ms (`app/history.cjs` `search`). While a query stands every
  day group is open. Escape empties the field, the next one closes the panel; the field starts empty each time.

## How it works

- `app/renderer/md.js` — parser and painter. `ZMD.render(text)` returns the HTML of one
  message, `ZMD.paint(el)` draws its diagrams and fits its tables. Rendering is
  idempotent and cheap enough to run on every streamed chunk.
- `app/renderer/app.js` — `renderMD()` wraps both; assistant text, replayed history and
  the present cards all go through it.
- `app/main.cjs` — `zenith://local/?p=<path>` serves a workspace file to the window
  (images), and `fs:open` / `fs:reveal` open a file for a chip or a card. Both are
  limited to the workspace and the home folder.
- `app/renderer/styles.css` — the `md-*`, `dlv-*`, `chg-*`, `quote` and `secret` rules.

## Tests

`test/secrets.test.cjs` (what is a key and what is not, hiding, speed), `test/transcript.test.cjs` (`/copy`), `test/parity.test.cjs` section **F**
(the history search index). The window itself (hiding and showing a key, the log, `/copy`, quoting, Continue, the History search, the card) was
driven over the debugging port with a scripted model.

`test/markdown.test.cjs` loads `md.js` the way the window does and checks what must and
must not appear: escaping, link protocols, file chips, images, lists that split when the
kind of marker changes, tables, code fences, unclosed fences while streaming, diagram
sources, diff colours, and bare URLs. `test/harness.test.cjs` section **P** covers
`present`: a real file is handed over, a missing or outside path is reported, every
working role can call it, plan mode cannot.
