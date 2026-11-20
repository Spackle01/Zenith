# How a model turn runs

One module runs a turn for everyone, the main chat and every subagent (`app/engine.cjs`). An API model runs its own tool loop there (rounds of
"the model answers, tools run, the results go back"); the subscription CLIs run theirs inside their program and reach Zenith's tools through a
small local MCP bridge. This page is about the API loop.

## A round of tool calls

A model may ask for several tools in one answer. The calls that only look run **together**; anything else runs alone, in the order the model
wrote it (`runCalls`):

- Looking calls: `read`, `list`, `glob`, `grep`, `web_search`, `image_search`, a `web_fetch` that does not save a file, the brain's and the
  board's reading tools, `skill_get`, `design_get`, `subagent_status`, and the tool list and resources of an MCP server
  (`swarm.cjs` `LOOKING`, `looksOnly`). Up to eight at a time; five reads cost the time of the slowest.
- Everything that writes, starts, waits or marks something is a **barrier**: the looking calls before it finish first, it runs alone, and the
  ones after it start when it is done. So the order of effects is the order of the text, and a read after a write sees the write.
- The results go back in the order of the calls, whatever order they finished in. A call with arguments that are not JSON is answered with
  an error in its place and does not stop the others. Stop ends the turn as soon as the running group is done.

## What the history costs

A long job keeps every file it read, and the provider's prompt cache keeps the unchanged start of the history cheap, so the history is left
alone while it fits. Two steps, the second only when the first is not enough:

1. **Trimming** at 320,000 characters (about 80,000 tokens; `ZENITH_CONTEXT_CHARS`): everything before the eight newest tool results
   shrinks. A long result keeps its first 1,200 and last 300 characters, the contents of an old `write` or `edit` become a stub, old
   reasoning is cut to its start, old pictures go.
2. **A checkpoint** when the history is still above 1.3 times that after trimming (`ZENITH_CHECKPOINT_CHARS`), and when a provider refuses a
   request for its size after trimming did nothing: the old part of the history is written up by the model itself, in the structure of `/compact`
   (request and intent, files and code, team and open work, errors and fixes, current work, next step, critical context), and replaces it.
   - What stays word for word: the system prompt, the first message (the task, when it is at most 20,000 characters, which also keeps the
     provider's cache of everything up to it), and the newest messages that make up about 128,000 characters (`ZENITH_CHECKPOINT_TAIL`; a third
     of that when the provider refused the size). The cut never separates a tool result from the message that asked for it.
   - The checkpoint comes right after the task, wrapped in `<checkpoint>` with a line that says to go on from it without acknowledging it. A
     later checkpoint merges the earlier one.
   - It is a model call like any other (the same model, the same admission control, the tokens counted). If it fails the turn goes on with the
     history as it was and does not try again in that turn; Stop during it ends the turn as stopped. The window shows "Summing up the earlier
     work", the agent tree "summing up".

The ordinary `/compact` command does the same for the whole conversation on request.

## What a request cost: the provider's figures and `/stats`

Every wire (`app/wires.cjs`) hands back what the provider says a request cost: `{ in, out, cached }`, the tokens read (all of the prompt), the tokens
written, and how many of the tokens read came from the provider's **prompt cache**.

| Wire | Where the figures are | The cache share |
|---|---|---|
| OpenAI-style (DeepSeek, OpenCode, OpenRouter, …) | `usage` in the last chunk, asked for with `stream_options.include_usage` | `prompt_tokens_details.cached_tokens`, or DeepSeek's `prompt_cache_hit_tokens` |
| Anthropic | `message_start` (input, cache read, cache written) and `message_delta` (output) | `cache_read_input_tokens`; the prompt is input + cache read + cache written |
| Gemini | `usageMetadata` | `cachedContentTokenCount`; output is candidates plus thoughts |

A provider that sends nothing is estimated from characters as before. A provider that **refuses `stream_options`** (an older OpenAI-style server answering HTTP
400 or 422 and naming the option) is asked again without it at once, and not with it again at that address for the rest of the session. The figures are for
the user's view only (agents are never told what they cost, docs/swarm.md); the CLI models report their own figures too (see "The CLI models" below).

`/stats` shows what the chat has used so far as a table: a row for the lead and one for every agent that made a request, and the total, with requests, tokens
read, the share of them that the cache served, and tokens written. A row whose figures the provider did not report all carries a `≈`. The share is worked out only
from the requests the provider counted itself, so an estimate never dilutes it. `swarm.usage()` has the same figures (`exact`, `cached`, `cachedPct` per agent).

`/stats steps` is the same per **request**: one line each for the last forty (who asked, tokens read, the cache share, tokens written, and how long the provider took, from sending
the request to the end of its answer, without the time spent waiting for a turn at that provider). The chat keeps the newest 400 (`swarm.usage().steps`); a new chat empties them. A request
that the provider did not count itself carries a `≈` and has no cache share.

### The CLI models

The subscription CLIs report what their turn used, and Zenith takes those figures instead of estimating (`cliUsage` in `app/engine.cjs`), so `/stats` and the cache share are exact for them too:
**Claude Code** in the `result` event (`usage`: `input_tokens` + `cache_read_input_tokens` + `cache_creation_input_tokens` read, `cache_read_input_tokens` of it served by the cache,
`output_tokens` written; the figures of the whole turn, tools included), **Codex** in `turn.completed` (`input_tokens`, of which `cached_input_tokens`, and `output_tokens`), **Antigravity** in its
`result` (`input_tokens` + `cache_read_tokens`). The time is the CLI's from start to its result. A CLI (or an older version) that sends no usage is estimated from characters as before and
carries the `≈`. Tested with fake CLIs of both kinds (`test/harness.test.cjs`); the formats are the CLIs' documented ones and were not run against the real programs, which would spend the
subscription.

## Requests that go wrong

A request that stops answering for five minutes is cut off and sent again; a broken stream is replayed (only when nothing of it was shown
yet, or the caller is a subagent); transient errors (408, 409, 425, 429, 5xx, "overloaded") are retried with growing waits (1.5, 4 and 10
seconds, or what the user chose: **Settings > General > Retries** (off, 3, 6, 10) and **Retry wait** (short 0.8 s, normal 1.5 s, long 5 s for the first wait, each next one 2.5 times as long, at most a minute); the choice travels with every chat request to `engine.setRetry`, and `ZENITH_RETRIES` still sets the default list); an effort the provider rejects steps down (max → high → none); a model that cannot take pictures gets descriptions instead. The
scheduler (`app/scheduler.cjs`) keeps a swarm from sending more requests at one provider than it takes.

## Network settings

Requests go through Electron's network stack, which follows the system proxy. `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY` and `NO_PROXY` of the
environment Zenith was started from are honoured as well (`app/proxy.cjs`, read once at start-up): each is for its own scheme, `ALL_PROXY`
for the rest, `NO_PROXY` becomes the bypass list; a user name in a proxy address is not passed on. With none set nothing changes. Checked for real
in Electron against a local proxy that records what it is asked (`test/proxy-live.test.cjs`): with `HTTPS_PROXY` or `ALL_PROXY` an https request arrives
as a `CONNECT`, a host in `NO_PROXY` goes straight to the name lookup, `HTTP_PROXY` alone is not used for https, and with nothing set nothing is proxied.

## Tests

```
electron test/parity.test.cjs   A (parallel calls: overlap, barriers, order, cap, bad arguments, Stop) and D (the checkpoint: what is kept,
                                tool pairs, a failing summary, a provider that refuses the size, Stop)
node --test test/proxy.test.cjs the proxy variables as switches; test/proxy-live.test.cjs starts Electron with them (five cases)
```
