# Pictures: how every agent sees

Any agent can look at a picture, whatever model it runs on. Models that see get the picture itself; models that do not (DeepSeek, most open models) get a description written by one that does.

## What the user can do

Attach a picture to a message with the + menu (Files), by pasting it into the prompt bar, or by dragging it onto the window. It shows as a tile with its thumbnail; the x takes it off. Any other file can be attached the same way (up to 8 per message, 25 MB each); agents read those with `read`.

The files are saved as they are in `<project>/.zenith/attachments/` (without a project: the app's own `attachments` folder), so every agent can reach them by an ordinary path: look at a picture, read a text file, copy a logo into the page. The message names them for every agent, and the lead's brief to its managers carries the same line. Pictures show as thumbnails in the chat and come back when the chat is opened from the history; a click opens one in its own app.

## What agents can do

| Tool | What it does |
|---|---|
| `view_image` | Looks at a picture file (png, jpg, webp, gif, bmp, svg, avif) of the workspace. `question` says what to look for. Every role has it, also in plan mode. |
| `page_check` with `screenshot: true` | Opens the page and shows the agent how it looks (the numbers still come back as before). |

`read` on a picture says to use `view_image`. The `visual-qa` skill asks for one look at the finished page after the measurements are clean.

## How a picture reaches a model (`app/vision.cjs`)

- **Preparing.** A picture is scaled down to at most 1568 px on its long side and under 3.5 MB (larger only costs more and answers slower). PNG and JPEG that already fit are passed on unchanged; other formats are drawn into a PNG by Chromium in one hidden window (it closes 30 seconds after its last use and with the main window: a hidden window that stays open keeps the app running after the main window is closed, and the next start of Zenith then ends at once because the invisible copy still holds the single-instance lock). Not a picture (checked by its first bytes, not its name): refused.
- **In the conversation.** A message with pictures is an OpenAI-style content list; every picture is preceded by a text part naming it (`[image: logo.png, 1200×800]`), so a history that is cut down later still says which file it was. `wires.cjs` turns it into Anthropic image blocks and Gemini `inlineData`; OpenAI-style providers take it as it is.
- **Pictures from tools** are queued for the agent that called the tool and put into the conversation after the tool round (OpenAI's tool messages cannot carry pictures, so they follow as a user message; Anthropic and Gemini merge them into the same turn). A CLI agent gets them as image blocks in the MCP result (`mcp-bridge.cjs`).
- **Staying small.** A picture counts for a fixed amount in the history's budget, an old one is the first thing dropped when the history is compacted, and the main agent's memory between turns keeps the names, not the pictures (`view_image` shows them again).
- **Models that cannot see.** `canSee` says yes / no / maybe from the model's name (named vision models and the big families yes, surely text-only ones no, the rest maybe) and learns from the provider's answer: a provider that refuses pictures (for DeepSeek: `unknown variant image_url`) makes the picture a description at once and the model is remembered as one that cannot see. A description is written by the cheapest connected model that sees: an API model first, then Claude Code, then Codex (a CLI looks through `view_image`). Descriptions are cached, and the agent's `question` steers them. With no such model connected the agent is told so.

## Limits

- Codex receives pictures through the same MCP route as Claude Code, but only Claude Code has been tried against the real program; Codex has not.
- A user's attached picture reaches a CLI model as a path in the message, not inline: the CLI looks with `view_image`.
- The description of a picture is only as good as the model that writes it.

## Tests

`test/vision.test.cjs` (picture detection, which models see, message shapes, the Anthropic and Gemini wires, the MCP bridge), and section W of `test/harness.test.cjs` (preparing real files, attaching, the chat with a model that sees and one that does not, a provider that refuses pictures, `view_image`, page screenshots, compaction).
