'use strict';

// The wire protocols Zenith can speak. The rest of the app keeps one history shape —
// OpenAI chat messages with tool_calls and tool results — and each wire translates that
// history into its own request, then translates the answer back into
// { text, reasoning, calls, finish }.
//
//   openai     POST {base}/chat/completions                SSE: choices[].delta
//   anthropic  POST {base}/v1/messages                     SSE: content_block_* events
//   google     POST {base}/models/{model}:streamGenerateContent?alt=sse
//
// A wire is: build(ctx) -> {url, headers, body}, read(res, o, alive, hadText), and the
// hooks the retry loop needs to re-shape a body (setEffort, effortOn, remap).

const json = (s, fallback) => {
  try { const v = JSON.parse(s); return v && typeof v === 'object' ? v : fallback; } catch (e) { return fallback; }
};

// Cache parsed tool call arguments per function object when the raw JSON string hasn't changed.
const argsCache = new WeakMap();
function parsedArgs(fn) {
  const raw = fn.arguments;
  const hit = argsCache.get(fn);
  if (hit && hit.raw === raw) return hit.val;
  const val = json(raw, {});
  argsCache.set(fn, { raw, val });
  return val;
}

// Read SSE `data:` payloads one line at a time.
async function sse(res, alive, onData) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    alive();
    buf += dec.decode(value, { stream: true });
    let pos = 0, i;
    while ((i = buf.indexOf('\n', pos)) >= 0) {
      const line = buf.slice(pos, i).trim();
      pos = i + 1;
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data) continue;
      if (data === '[DONE]') return 'done';
      let parsed;
      try { parsed = JSON.parse(data); } catch (e) { continue; }
      const stop = onData(parsed);
      if (stop) return stop;
    }
    if (pos) buf = buf.slice(pos);
  }
  return 'eof';
}

// Merge one message's blocks into the list, because Anthropic and Gemini want
// alternating turns: two user messages in a row would be rejected.
function pushTurn(list, role, blocks) {
  if (!blocks.length) return;
  const last = list[list.length - 1];
  if (last && last.role === role) last.content.push(...blocks);
  else list.push({ role, content: blocks });
}

function idNames(messages) {
  const names = new Map();
  for (const m of messages) {
    if (m && m.tool_calls) for (const c of m.tool_calls) if (c && c.id) names.set(c.id, c.function && c.function.name);
  }
  return names;
}

/* ---------- usage: what the provider says a request cost ---------- */
// Every wire hands back { in, out, cached } when the provider reports it: tokens read (all of the prompt), tokens written, and how many of
// the tokens read came from the provider's prompt cache. A provider that does not report it leaves it out and the engine estimates.
const count = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v)) : 0);
function openaiUsage(u) {
  const details = u.prompt_tokens_details || {};
  // DeepSeek says prompt_cache_hit_tokens, OpenAI prompt_tokens_details.cached_tokens
  return { in: count(u.prompt_tokens), out: count(u.completion_tokens), cached: count(details.cached_tokens !== undefined ? details.cached_tokens : u.prompt_cache_hit_tokens) };
}
// A provider that refuses `stream_options` (an older OpenAI-style server) is asked without it from then on (engine.cjs sees the refusal).
const usageOff = new Set();

/* ---------- OpenAI ---------- */
const openai = {
  id: 'openai',
  build({ target, model, system, messages, tools, maxTokens }) {
    const body = { model, stream: true, messages: [{ role: 'system', content: system }, ...messages] };
    if (!usageOff.has(target.url)) body.stream_options = { include_usage: true };
    if (tools && tools.length) body.tools = tools;
    if (maxTokens) body.max_tokens = maxTokens;
    return {
      url: target.url,
      headers: {
        Authorization: 'Bearer ' + target.key,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body,
    };
  },
  setEffort(body, level) { if (level) body.reasoning_effort = level; else delete body.reasoning_effort; },
  effortOn: (body) => Boolean(body.reasoning_effort),
  remap(body, msgs, system) { body.messages = [{ role: 'system', content: system }, ...msgs.slice(1)]; },
  // The provider refused the usage option: not sent to that address again. true when the body had it (the request is worth repeating).
  dropUsage(body, url) { if (!body.stream_options) return false; delete body.stream_options; usageOff.add(url); return true; },
  async read(res, o, alive, hadText) {
    let text = '', reasoning = '', finish = '', usage = null;
    const calls = [];
    await sse(res, alive, (j) => {
      if (j.error) throw new Error(String(j.error.message || j.error));
      if (j.usage && typeof j.usage === 'object') usage = openaiUsage(j.usage);
      const ch = j.choices && j.choices[0];
      if (ch && ch.finish_reason) finish = ch.finish_reason;
      const d = ch && ch.delta;
      if (!d) return false;
      if (typeof d.content === 'string' && d.content) {
        if (!text && hadText) o.onText('\n\n');
        text += d.content;
        o.onText(d.content);
      }
      const r = d.reasoning_content || d.reasoning;
      if (typeof r === 'string' && r) { reasoning += r; o.onThink(); }
      for (const tc of d.tool_calls || []) {
        const k = typeof tc.index === 'number' ? tc.index : calls.length;
        const c = calls[k] || (calls[k] = { id: '', name: '', args: '' });
        if (tc.id) c.id = tc.id;
        if (tc.function && tc.function.name) c.name += tc.function.name;
        if (tc.function && typeof tc.function.arguments === 'string') c.args += tc.function.arguments;
      }
      return false;
    });
    return { text, reasoning, calls: calls.filter((c) => c && c.name), finish, ...(usage && (usage.in || usage.out) ? { usage } : {}) };
  },
};

/* ---------- Anthropic (Claude) ---------- */
const STOP_ANTHROPIC = { end_turn: 'stop', stop_sequence: 'stop', tool_use: 'tool_calls', max_tokens: 'length', refusal: 'stop' };

// A picture in a message is a data URL (the OpenAI shape the rest of the app keeps); the providers want it split.
function dataUrl(url) {
  const s = String(url || '');
  if (!s.startsWith('data:')) return null;
  const sep = s.indexOf(';base64,', 5);
  if (sep <= 5) return null;
  const mediaType = s.slice(5, sep);
  if (mediaType.includes(';') || mediaType.includes(',')) return null;
  return { mediaType, data: s.slice(sep + 8) };
}
// The blocks of a user message: text and pictures in order. Anthropic refuses an empty text block.
function anthropicUser(content) {
  if (!Array.isArray(content)) return [{ type: 'text', text: String(content == null ? '' : content) }];
  const out = [];
  for (const p of content) {
    if (!p || typeof p !== 'object') continue;
    if (p.type === 'text') { if (p.text) out.push({ type: 'text', text: String(p.text) }); continue; }
    const d = p.type === 'image_url' ? dataUrl(p.image_url && p.image_url.url) : null;
    if (d) out.push({ type: 'image', source: { type: 'base64', media_type: d.mediaType, data: d.data } });
  }
  return out.length ? out : [{ type: 'text', text: '(empty)' }];
}

function anthropicTurns(messages) {
  const out = [];
  for (const m of messages) {
    if (!m || m.role === 'system') continue;
    if (m.role === 'user') { pushTurn(out, 'user', anthropicUser(m.content)); continue; }
    if (m.role === 'assistant') {
      const blocks = [];
      if (typeof m.content === 'string' && m.content) blocks.push({ type: 'text', text: m.content });
      if (m.tool_calls) for (const c of m.tool_calls) {
        if (!c || !c.function) continue;
        blocks.push({ type: 'tool_use', id: c.id || 'call_' + blocks.length, name: c.function.name, input: parsedArgs(c.function) });
      }
      pushTurn(out, 'assistant', blocks);
      continue;
    }
    if (m.role === 'tool') {
      pushTurn(out, 'user', [{ type: 'tool_result', tool_use_id: String(m.tool_call_id || ''), content: String(m.content == null ? '' : m.content) }]);
    }
  }
  return out;
}

const anthropicToolsCache = new WeakMap();
const anthropic = {
  id: 'anthropic',
  build({ target, model, system, messages, tools, maxTokens }) {
    const body = {
      model,
      max_tokens: maxTokens || 8192,
      stream: true,
      messages: anthropicTurns(messages),
    };
    if (system) body.system = system;
    if (tools && tools.length) {
      let mapped = anthropicToolsCache.get(tools);
      if (!mapped) {
        mapped = tools.map((t) => ({
          name: t.function.name,
          description: t.function.description,
          input_schema: t.function.parameters || { type: 'object', properties: {} },
        }));
        anthropicToolsCache.set(tools, mapped);
      }
      body.tools = mapped;
    }
    return {
      url: target.url,
      headers: {
        'x-api-key': target.key,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
        accept: 'text/event-stream',
      },
      body,
    };
  },
  // Extended thinking is left out on purpose: a tool round sends the assistant turn
  // back, and Anthropic wants the signed thinking blocks that a reconstructed history
  // no longer has. Effort therefore does not reach Claude.
  setEffort() {},
  effortOn: () => false,
  remap(body, msgs, system) {
    body.messages = anthropicTurns(msgs.slice(1));
    if (system) body.system = system;
  },
  async read(res, o, alive, hadText) {
    let text = '', reasoning = '', finish = '';
    const usage = { in: 0, out: 0, cached: 0 };
    const calls = [];
    const blocks = new Map();             // stream index -> { kind, call }
    await sse(res, alive, (ev) => {
      const type = ev.type;
      if (type === 'error') throw new Error(String((ev.error && ev.error.message) || 'The provider reported an error.'));
      if (type === 'message_start' && ev.message && ev.message.usage) {
        // the prompt is what was read from the cache, what was written to it and the rest
        const u = ev.message.usage;
        usage.cached = count(u.cache_read_input_tokens);
        usage.in = count(u.input_tokens) + usage.cached + count(u.cache_creation_input_tokens);
        usage.out = count(u.output_tokens);
      }
      if (type === 'content_block_start') {
        const b = ev.content_block || {};
        if (b.type === 'tool_use') {
          const call = { id: String(b.id || ''), name: String(b.name || ''), args: '' };
          calls.push(call);
          blocks.set(ev.index, { kind: 'tool', call });
        } else blocks.set(ev.index, { kind: b.type === 'thinking' ? 'thinking' : 'text' });
        return false;
      }
      if (type === 'content_block_delta') {
        const d = ev.delta || {};
        if (d.type === 'text_delta' && d.text) {
          if (!text && hadText) o.onText('\n\n');
          text += d.text;
          o.onText(d.text);
        } else if (d.type === 'thinking_delta' && d.thinking) {
          reasoning += d.thinking;
          o.onThink();
        } else if (d.type === 'input_json_delta' && typeof d.partial_json === 'string') {
          const slot = blocks.get(ev.index);
          if (slot && slot.call) slot.call.args += d.partial_json;
        }
        return false;
      }
      if (type === 'message_delta') {
        const d = ev.delta || {};
        if (d.stop_reason) finish = STOP_ANTHROPIC[d.stop_reason] || String(d.stop_reason);
        if (ev.usage && ev.usage.output_tokens !== undefined) usage.out = count(ev.usage.output_tokens);
        return false;
      }
      return type === 'message_stop' ? 'stop' : false;
    });
    return { text, reasoning, calls: calls.filter((c) => c.name), finish, ...(usage.in || usage.out ? { usage } : {}) };
  },
};

/* ---------- Google (Gemini) ---------- */
const schemaCache = new WeakMap();
function geminiSchema(schema) {
  // Gemini takes an OpenAPI subset: additionalProperties and empty required are rejected.
  if (!schema || typeof schema !== 'object') return { type: 'object', properties: {} };
  const hit = schemaCache.get(schema);
  if (hit) return hit;
  const out = {};
  for (const k of ['type', 'description', 'enum', 'items', 'properties', 'required', 'nullable', 'format']) {
    if (schema[k] === undefined) continue;
    if (k === 'required' && (!Array.isArray(schema[k]) || !schema[k].length)) continue;
    if (k === 'properties' && schema[k] && typeof schema[k] === 'object') {
      const props = {};
      for (const [name, value] of Object.entries(schema[k])) props[name] = geminiSchema(value);
      out.properties = props;
      continue;
    }
    if (k === 'items') { out.items = geminiSchema(schema.items); continue; }
    out[k] = schema[k];
  }
  if (!out.type) out.type = 'object';
  schemaCache.set(schema, out);
  return out;
}

function geminiUser(content) {
  if (!Array.isArray(content)) return [{ text: String(content == null ? '' : content) }];
  const out = [];
  for (const p of content) {
    if (!p || typeof p !== 'object') continue;
    if (p.type === 'text') { if (p.text) out.push({ text: String(p.text) }); continue; }
    const d = p.type === 'image_url' ? dataUrl(p.image_url && p.image_url.url) : null;
    if (d) out.push({ inlineData: { mimeType: d.mediaType, data: d.data } });
  }
  return out.length ? out : [{ text: '(empty)' }];
}

function geminiContents(messages) {
  const names = idNames(messages);
  const out = [];
  for (const m of messages) {
    if (!m || m.role === 'system') continue;
    if (m.role === 'user') { pushTurn(out, 'user', geminiUser(m.content)); continue; }
    if (m.role === 'assistant') {
      const parts = [];
      if (typeof m.content === 'string' && m.content) parts.push({ text: m.content });
      if (m.tool_calls) for (const c of m.tool_calls) {
        if (!c || !c.function) continue;
        parts.push({ functionCall: { name: c.function.name, args: parsedArgs(c.function) } });
      }
      pushTurn(out, 'model', parts);
      continue;
    }
    if (m.role === 'tool') {
      const name = names.get(m.tool_call_id) || 'tool';
      pushTurn(out, 'user', [{ functionResponse: { name, response: { content: String(m.content == null ? '' : m.content) } } }]);
    }
  }
  // Gemini calls the blocks of a turn "parts" (pushTurn keeps them under "content" for the Anthropic shape).
  return out.map((turn) => ({ role: turn.role, parts: turn.content }));
}

const googleToolsCache = new WeakMap();
const google = {
  id: 'google',
  build({ target, model, system, messages, tools, maxTokens }) {
    const body = { contents: geminiContents(messages) };
    if (system) body.systemInstruction = { parts: [{ text: system }] };
    if (tools && tools.length) {
      let decls = googleToolsCache.get(tools);
      if (!decls) {
        decls = [{
          functionDeclarations: tools.map((t) => ({
            name: t.function.name,
            description: t.function.description,
            parameters: geminiSchema(t.function.parameters),
          })),
        }];
        googleToolsCache.set(tools, decls);
      }
      body.tools = decls;
    }
    const config = {};
    if (maxTokens) config.maxOutputTokens = maxTokens;
    if (Object.keys(config).length) body.generationConfig = config;
    const rawBase = String(target.base || '');
    const base = rawBase.endsWith('/') ? rawBase.replace(/\/+$/, '') : rawBase;
    return {
      url: base + '/models/' + encodeURIComponent(model) + ':streamGenerateContent?alt=sse',
      headers: { 'x-goog-api-key': target.key, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body,
    };
  },
  setEffort() {},
  effortOn: () => false,
  remap(body, msgs, system) {
    body.contents = geminiContents(msgs.slice(1));
    if (system) body.systemInstruction = { parts: [{ text: system }] };
  },
  async read(res, o, alive, hadText) {
    let text = '', reasoning = '', finish = '', usage = null;
    const calls = [];
    await sse(res, alive, (j) => {
      if (j.error) throw new Error(String(j.error.message || j.error));
      if (j.usageMetadata) {
        const u = j.usageMetadata;
        usage = { in: count(u.promptTokenCount), out: count(u.candidatesTokenCount) + count(u.thoughtsTokenCount), cached: count(u.cachedContentTokenCount) };
      }
      if (j.promptFeedback && j.promptFeedback.blockReason) {
        throw new Error('The prompt was blocked (' + j.promptFeedback.blockReason + ').');
      }
      const cand = (j.candidates || [])[0];
      if (!cand) return false;
      if (cand.finishReason) finish = cand.finishReason === 'MAX_TOKENS' ? 'length' : 'stop';
      for (const part of (cand.content && cand.content.parts) || []) {
        if (typeof part.text === 'string' && part.text) {
          if (part.thought) { reasoning += part.text; o.onThink(); continue; }
          if (!text && hadText) o.onText('\n\n');
          text += part.text;
          o.onText(part.text);
        }
        if (part.functionCall && part.functionCall.name) {
          calls.push({ id: 'call_' + calls.length, name: String(part.functionCall.name), args: JSON.stringify(part.functionCall.args || {}) });
        }
      }
      return false;
    });
    return { text, reasoning, calls: calls.filter((c) => c.name), finish, ...(usage && (usage.in || usage.out) ? { usage } : {}) };
  },
};

const WIRES = { openai, anthropic, google };
const of = (id) => WIRES[id] || openai;

module.exports = { of, sse, anthropicTurns, geminiContents };
