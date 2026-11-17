# Model providers

Zenith's provider list follows DeepSeek Harness's catalogue
(`packages/llm/llm-pi-ai/src/provider-data.generated.ts`). Zenith speaks three wires, so
almost everything in that catalogue is reachable.

## The wires

| Wire | Who | Endpoint | Auth |
|---|---|---|---|
| `openai` | most providers | `POST {base}/chat/completions` | `Authorization: Bearer` |
| `anthropic` | Anthropic, MiniMax | `POST {base}/v1/messages` | `x-api-key` + `anthropic-version` |
| `google` | Google Gemini | `POST {base}/models/{model}:streamGenerateContent?alt=sse` | `x-goog-api-key` |
| `decision` | TypeSafe Jev | `POST …/v1/systemone` | bearer |

`app/wires.cjs` owns the translation: the app keeps one history shape (OpenAI messages
with `tool_calls` and tool results), and each wire turns that history into its own
request and its streamed answer back into `{ text, reasoning, calls, finish }`. Both new
wires merge turns that would repeat a role, because Anthropic and Gemini both require
alternating turns; Gemini's tool responses are matched to their call by name.
Gemini's function schema is reduced to the OpenAPI subset it accepts
(`additionalProperties` and an empty `required` are dropped).

Extended thinking is deliberately not enabled for Claude: a tool round sends the
assistant turn back, and Anthropic wants the signed thinking blocks a rebuilt history no
longer carries. The effort picker therefore changes OpenAI-style models only.

## What is offered

31 entries in `app/providers.cjs`, in the order Settings shows them:

DeepSeek · OpenCode Go · OpenCode Zen · **Anthropic** · OpenAI · **Google Gemini** ·
OpenRouter · xAI · Groq · Cerebras · Mistral · Together · Fireworks · NVIDIA NIM ·
Moonshot (+China) · **MiniMax** · Z.ai (+China) · Qwen Token Plan (+Beijing) ·
Xiaomi MiMo (×4) · Hugging Face · Vercel AI Gateway · Baseten · Ant Ling · Meta —
plus **TypeSafe Jev** as the decision model.

Every base URL is the one the harness ships. Each model listing was checked to exist
before it was listed (`401`/`403` for an unauthenticated probe means the endpoint
answers; `404` means it does not, which is why `radius` is left out).

Not offered: Vertex, Bedrock, Azure, Cloudflare, GitHub Copilot, OpenAI Codex, Kimi —
each needs a sign-in flow or a request shape of its own.

## Connecting

A provider is a key against its `/models` listing — no model call, no tokens spent:

| Step | What happens |
|---|---|
| `providers.connect(id, key)` | `GET {base}/models` with `Authorization: Bearer <key>` |
| 200 | key stored encrypted (`safeStorage`/DPAPI), provider shows Connected |
| 401 / 403 | not stored, the field shakes once |
| other / offline | not stored, same shake |

The key never returns to a renderer: windows only see `{ id, kind, name, connected }`.
On each launch `verifyAll()` re-checks every stored key, so a revoked one shows as
disconnected instead of failing mid-job.

A decision provider (`typesafe`) has no chat endpoint: its key is verified against
TypeSafe's own listing and its models never appear in the model picker
(`catalog.cjs` skips `kind === 'decision'`).

## Providers from plugins

A DeepSeek Harness plugin can register a model provider of its own (an adapter on the `llm` service). Its models appear in the model picker and in Subagent use next to the built-in ones, under the provider's name, and run through the plugin's code. It needs no key here (the plugin decides how it reaches its models). How that works, and what was tried, is in [plugins.md](plugins.md).

## Adding a provider

One line in the `CHAT` table of `app/providers.cjs`:

```js
{ id: 'acme', name: 'Acme', base: 'https://api.acme.dev/v1', key: 'ACME_API_KEY' },
```

`modelsUrl` and `chatUrl` are derived from the base and the wire (`api:` omitted means
`openai`; `api: 'anthropic'` or `api: 'google'` switch both paths), the settings row and
the model list follow on their own, and `test/providers.test.cjs` checks the new entry is
well formed (https, unique endpoint, key hint, matching chat path) on the next test run.

## Tests

- `test/providers.test.cjs` — loads the module with a stubbed Electron and checks: at
  least 25 providers, unique ids and endpoints, https listings, the right listing and
  chat paths per wire, the decision model apart, the providers Zenith shipped with still
  present, an empty store reporting nothing connected.
- `test/wires.test.cjs` — the translation itself: Anthropic blocks and Gemini contents
  from one history, merged turns, tool schemas per wire, and each streamed shape parsed
  back into text, calls and a finish reason.
- `test/wires-live.test.cjs` — the whole engine against three local servers (Anthropic,
  Gemini, OpenAI) including the tool round: the request shape, the tool actually running,
  the second round carrying the call and its result, and the answer coming back.

## Where it shows up

- **Settings → Model Providers**: the list is built from `providers.list()` at window
  load and refreshed on `providers:changed`; a search field appears once there are more
  than six, and the list scrolls inside a faded box.
- **Model picker / Subagent use / team roster**: `catalog.cjs` asks each connected
  provider for its models (cached 5 minutes) and labels them with the provider's name.
  Non-chat models are filtered out of the listing (embeddings, TTS, rerankers, image
  and moderation models).
