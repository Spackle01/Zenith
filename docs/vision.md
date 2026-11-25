# Pictures: how every agent sees

Any agent can look at a picture, whatever model it runs on. Models that see get the picture itself; models that do not get a description written by one that does. Which is which comes from what the provider lists about each model, not from its name.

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
- **Which models see.** `canSee` answers yes / no / maybe, in this order: what a real request showed (a provider that refuses pictures, for DeepSeek `unknown variant image_url`, makes the model a "no" at once), then what the provider's own model list says (`modalities.input` of OpenCode and models.dev, OpenRouter's `architecture.input_modalities`, a capability flag: `providers.takesPictures`, kept per model by `catalog.cjs`), and only then the name. The name alone is a guess and was wrong: it called DeepSeek V4.1 Flash text-only while OpenCode lists it with image input, so on a PC with only OpenCode connected it asked for a description nobody could write and told the model it could not see. A model nobody says anything about ("maybe") is checked once with a picture of four random digits (`vision.check`): it sees if it reads them, and does not if its provider refuses the picture or it answers something else. Models behind Claude Code, Codex and Antigravity see, except an open text-only model one of them carries (Antigravity's gpt-oss).
- **Models that cannot see.** The picture becomes a description written by the cheapest connected model that sees: an API model first, then Claude Code, then Codex or Antigravity (a CLI looks through `view_image`); when none is known to see, the unknown ones are tried with the check picture. The same goes for a text-only model that runs behind a CLI: its `view_image` result carries the description instead of an image block. Descriptions are cached, and the agent's `question` steers them. The words matter: the agent is told "Zenith looked at sign.png for you. This is what it shows", never "you cannot see pictures" (a model told that says "I have no vision" to the user), and every agent's environment text says it can look at any picture with `view_image` and must never say it cannot (`prompts.SEE`). With no model that sees connected, it says that this one picture could not be looked at and why, and not to try OCR or scripts instead (one run spent 90 seconds on Windows OCR and glyph matching).

### What a description is, and is not

Found on a real job (a 4,377-picture dataset, 14 November): about 60 % of the pictures of some folders came back as a refusal, the description an agent got was "I can't help with that", and several pictures in one `view_image` call ran into one another in the one description. Now:

- **Each picture is described on its own**, by the first connected vision model that will; up to three pictures at a time (the scheduler holds the rest back). The agent's `question` for that picture steers it. Several pictures come back as `[name] description`, each under its own name.
- **A refusal is not a description.** An answer that is an apology, "I can't describe this", "no image was attached" or empty (`vision.refused`) counts as a failure, and the next model tries: an API model, then Claude Code, then Codex or Antigravity.
- **A picture nobody could look at says so**: `NOT DESCRIBED: the vision model refused or could not look at it. Do not guess what it shows.` The agent skips that item and names it in its report instead of writing something up from nothing.
- **A name written slightly wrong still finds its picture**: HTML entities in it (`&quot;`, `&#39;`), a missing or other ending, when the folder holds one picture it can only mean; otherwise the error offers the pictures nearby.

## Limits

- Tried against the real programs (21 November, one 480×320 picture with the words "ZENITH 42", a green circle and a red bar on blue, each route asked on its own with the cache bypassed): Claude Code (haiku, 8 s), Codex (gpt-6.2-sol, 16 s) and Antigravity (gemini-4-neon, 17 s) each read the words, the shapes and the colours right; and a DeepSeek lead (which cannot see) given "look at sign.png" called `view_image` and answered right in 14 s. The driver is not part of `npm test`: it spends a turn on each subscription.
- Found on a PC with only OpenCode connected (22 November, reproduced with the CLIs switched off): DeepSeek V4.1 Flash was a "no" by its name, so a pasted picture needed a description no connected model could write; the model answered that it could not look at it and then spent 90 seconds on Windows OCR and matching glyphs against fonts. After the change (provider list first, new wording, `prompts.SEE`) all six OpenCode models were asked four ways (a pasted picture, a file named in the message, "read the words", "do you have vision?"): 24 of 24 answered right and none said it could not see. Four of them see natively (DeepSeek V4.1 Flash, Qwen4 Max, LongCat 2.5, Hy4 Flash); the two the list marks as text-only (Beam Free, Iceman) got a description written by DeepSeek. `agy/gpt-oss-120b-medium`, a text-only model behind Antigravity, used to be counted as one that sees and now gets its pictures as words through the MCP bridge. Then the job that started it, on the same OpenCode-only setup with the describer not stubbed: the user's own tagging request, 24 generated pictures with neutral file names (so the answer is not in the name), one `team_portions` fan-out into 5 DeepSeek workers: 24 of 24 captions had the right colour, shape and background, in 86 seconds, with no file made besides the captions (`scratchpad` driver: the real-tag script with the names hidden).
- A user's attached picture reaches a CLI model as a path in the message, not inline: the CLI looks with `view_image`.
- The description of a picture is only as good as the model that writes it.
- With no model that sees connected at all (only text-only API models, no CLI), there is nobody to look: the agent is told that the picture could not be looked at and why, and does not guess. Zenith has no picture model of its own inside the program; connecting one (Claude Code, Codex, Antigravity, or an API model whose list says it takes images) is what gives every agent eyes.
- Models a plugin brings are always given words, never the picture: an adapter cannot carry one (`catalog.cjs` declares them as not seeing).

## Tests

`test/vision.test.cjs` (picture detection, which models see and what the provider's list says, the wording, message shapes, the Anthropic and Gemini wires, the MCP bridge), `test/providers.test.cjs` (`takesPictures` on the listing formats), and section W of `test/harness.test.cjs` (preparing real files, attaching, the chat with a model that sees and one that does not, a model that is checked with a picture first, a provider that refuses pictures, `view_image`, page screenshots, compaction).
