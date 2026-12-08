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

A tool result of 1,500 characters or more that is the same, character for character, as a result still in the history (a file read again that has not
changed, the same search) goes in as a one-line note pointing at the earlier one: the model has it above, and each copy would be read again with every
later request. A result that compaction has shortened is no longer the same and comes in full.

`web_fetch` keeps the pages it fetched (16 MB in all, shared by every agent): a long page read in parts (`offset`) is fetched once, not
once per part. A later part may come from a copy up to 10 minutes old, the start of a page only from one under 90 seconds old, so a
check after a deploy sees the new page (`app/harness/web-tools.cjs`).
A `web_search` or `web_fetch` the model has finished writing starts while the rest of its answer still streams: the stream
says a call is complete when the next one begins (`WireStream` `Call` events, every wire), and the engine starts it if the
agent would run it in parallel anyway (`startEarly`). The round uses that result when its call has the same name and the
same arguments, character for character; otherwise it is dropped (both tools have no side effects). Three fetches in one
answer no longer wait for the model to finish writing the last one.
`web_search` answers the same query (any agent, any case) from memory for 10 minutes, and asks Bing first for 10 minutes
after DuckDuckGo, which turns automated queries away in bursts, found nothing that Bing then found: a search no longer
costs a refused round trip first.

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
     later checkpoint merges the earlier one. The agent's todo list (`todo_write`, or its brain to-dos) follows it word for word, marked done,
     in progress or open: the summary may blur an item, the harness holds the list exactly.
   - It is a model call like any other (the same model, the same admission control, the tokens counted). If it fails the turn goes on with the
     history as it was and does not try again in that turn; Stop during it ends the turn as stopped. The window shows "Summing up the earlier
     work", the agent tree "summing up".
   - Where the model has reported prompt-cache reads before (`cachingModels`), the checkpoint is asked for at the end of the conversation as
     the provider has it cached: the same tools, system prompt and history, plus one message asking for the checkpoint as text. The history is
     read from the cache (a tenth of the price and quick to start) and whole, where the fresh request gets a transcript with every tool result
     cut to 700 characters. Nothing of that answer is shown, and a call in it is not run. When the answer is no checkpoint (under 80
     characters, a tool call, an error, a refusal for size), the fresh request writes it as before. A provider that has not reported cache reads,
     a model with a learned size, and a refusal for size always use the fresh request.
3. **A model's own size, learned.** These limits fit large-context models. A model that refuses a request for its size gets a cap of 85% of
   that history (never under 16,000 characters) for as long as the app runs: from then on its histories are trimmed at three quarters of the cap,
   summed up at the cap, and keep a tail of at most 30% of it. A small-context model is refused once, not each time its history grows back.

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

Requests to OpenAI's own API (`https://api.openai.com/`) carry a **`prompt_cache_key`** per conversation (`zenith-` and 24 hex characters of a hash of the
session, no name in it). OpenAI picks the cache machine by that key and the start of the prompt; without it every agent of a kind, which share the start
(tools, then the system prompt), went to the same machine, and past about 15 requests a minute the rest went elsewhere without the cache. Other addresses on
this wire never get the field; an address that refuses it is asked again without it, and not offered it again.

**Claude on OpenRouter** (`https://openrouter.ai/`, a model named `anthropic/…`) caches only at explicit `cache_control` marks on content blocks, which
OpenRouter passes on to every Claude backend. The OpenAI-style wire puts them where the Anthropic wire does: on the system text, on the last message and on
the message before the newest assistant answer (where the previous request ended). Other models and addresses get plain strings; an address that refuses
the marks (HTTP 400 naming `cache_control`) is asked again without them, and gets none again.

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

## How many requests go out at once

The scheduler holds a request back until its provider has a free slot (admission control; API models only: a CLI agent is a process of its own, and the
limits of its subscription are met by the failover). The numbers are a start, not a belief, and they move both ways like TCP's:

- **Start:** 6 streams to one provider, 16 in all. (They were 4 and 10; Codex starts with 6 parallel agents and DeepSeek Harness allows 8 live children. This was the ceiling a big team met first.)
- **Up:** when requests are queued behind a provider's full cap and the provider keeps answering, the cap grows by one slot every 8 seconds, to 8 (CLI group 4). A team on
  a provider that takes eight streams gets them; one that takes four finds out at the first limit it meets.
- **Down:** a 429, 503 or 529 halves the cap, once per event: a request that was sent before the last halving (the engine hands over the moment it got its slot) and is refused
  afterwards is the same event, so ten refusals of one burst halve once, not down to one stream. A request sent under the new cap and refused is a new event. What is remembered
  as too much is one under the refused cap for ten minutes, never below half of the start (a rate limit that fewer streams do not cure must not pin a provider to one stream).
  How it was found: the first real run with probing to 12 met OpenCode Go's limit at ten streams, then halved on every retry down to one stream with the remembered limit
  at 1; 41 of 148 requests waited over a second, the longest 130 s (`queue.wait` lines in the run log). Every halving and every probe step is a `queue.limit` / `queue.probe` line in `swarm.log`.
- **What a request waited** is measured: `engine` hands it to `onUsage` as `wait`, `/stats` ends with a "Queue" line when some requests waited over a second, `swarm.log`
  gets a `queue.wait` line for every request that waited two seconds or more, and `scripts/real-run.cjs` prints the totals. That is how to tell a slow model from a held-back swarm.
- Tests: `test/scheduler.test.cjs` (16), with the clock handed in.

## The workspace map

An agent that starts work (manager or worker, not a portion worker) finds in its first message `# The workspace right now`: the files at the top and the folders two levels
down, one line a folder, the entry points first (`package.json`, README, index, main), at most 28 lines and about 2,000 characters, with what does not fit counted
(`app/workspace-map.cjs`; dependencies, build output, caches and the brain vault left out; one map is shared by agents that start within 8 seconds). An empty folder is said to be
empty. It saves the `list` that nearly every agent made as its first call. Test: `test/workspace-map.test.cjs`, harness section A11.

## Prompt cache of the Anthropic wire

Anthropic (and MiniMax, which speaks the same protocol) caches only what it is told to: the Anthropic wire now marks the end of the system text (the tools come before it, so
they are covered), the last block of the conversation and the last block of the user turn before it, so that each request of a tool loop reads everything before
its newest messages from the cache. That earlier block is where the previous request put its mark: without it, a round that added more than about 20 blocks (eight
parallel calls and their results are 16 or more) lay beyond how far the API looks back by itself, and the whole history was read again uncached. The other
wires need nothing (OpenAI-style providers and Gemini cache a stable beginning by themselves, which is why the history is not rewritten a little at a time). `ZENITH_PROMPT_CACHE=0`
leaves the marks out. Test: `test/wires.test.cjs`.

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
