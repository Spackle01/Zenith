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

## How it works

- `app/renderer/md.js` — parser and painter. `ZMD.render(text)` returns the HTML of one
  message, `ZMD.paint(el)` draws its diagrams and fits its tables. Rendering is
  idempotent and cheap enough to run on every streamed chunk.
- `app/renderer/app.js` — `renderMD()` wraps both; assistant text, replayed history and
  the present cards all go through it.
- `app/main.cjs` — `zenith://local/?p=<path>` serves a workspace file to the window
  (images), and `fs:open` / `fs:reveal` open a file for a chip or a card. Both are
  limited to the workspace and the home folder.
- `app/renderer/styles.css` — the `md-*` and `dlv-*` rules.

## Tests

`test/markdown.test.cjs` loads `md.js` the way the window does and checks what must and
must not appear: escaping, link protocols, file chips, images, lists that split when the
kind of marker changes, tables, code fences, unclosed fences while streaming, diagram
sources, diff colours, and bare URLs. `test/harness.test.cjs` section **P** covers
`present`: a real file is handed over, a missing or outside path is reported, every
working role can call it, plan mode cannot.
