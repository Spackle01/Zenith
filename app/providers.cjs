'use strict';

// API model providers: keys are verified against the provider's /models listing
// (no model call, no cost) and stored encrypted with the OS keychain (safeStorage).
// Keys never travel back to a renderer; renderers only see { id, kind, name, connected }.
//
// The catalogue follows DeepSeek Harness's provider list
// (packages/llm/llm-pi-ai/src/provider-data.generated.ts) and is narrowed to the
// providers Zenith can actually serve: the OpenAI wire protocol, and a /models
// endpoint that answers a bearer key. Every base URL below is the one the harness
// ships; each /models path was checked to exist before it was listed here.
// Anthropic, Gemini, Bedrock, Vertex, Azure and the OAuth sign-ins speak different
// wires and are not offered yet.

const { app, net, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

// api "openai":    POST {base}/chat/completions, GET {base}/models, bearer key.
// api "anthropic": POST {base}/v1/messages, GET {base}/v1/models, x-api-key.
// api "google":    POST {base}/models/{model}:streamGenerateContent, GET {base}/models, x-goog-api-key.
// api "decision":  no chat endpoint; the model answers typed questions (app/decision.cjs).
const CHAT = [
  { id: 'deepseek', name: 'DeepSeek', base: 'https://api.deepseek.com', key: 'DEEPSEEK_API_KEY' },
  { id: 'opencode-go', name: 'OpenCode Go', base: 'https://opencode.ai/zen/go/v1', key: 'OPENCODE_API_KEY' },
  { id: 'opencode', name: 'OpenCode Zen', base: 'https://opencode.ai/zen/v1', key: 'OPENCODE_API_KEY' },
  { id: 'anthropic', name: 'Anthropic', api: 'anthropic', base: 'https://api.anthropic.com', key: 'ANTHROPIC_API_KEY' },
  { id: 'openai', name: 'OpenAI', base: 'https://api.openai.com/v1', key: 'OPENAI_API_KEY' },
  { id: 'google', name: 'Google Gemini', api: 'google', base: 'https://generativelanguage.googleapis.com/v1beta', key: 'GEMINI_API_KEY' },
  { id: 'openrouter', name: 'OpenRouter', base: 'https://openrouter.ai/api/v1', key: 'OPENROUTER_API_KEY' },
  { id: 'xai', name: 'xAI', base: 'https://api.x.ai/v1', key: 'XAI_API_KEY' },
  { id: 'groq', name: 'Groq', base: 'https://api.groq.com/openai/v1', key: 'GROQ_API_KEY' },
  { id: 'cerebras', name: 'Cerebras', base: 'https://api.cerebras.ai/v1', key: 'CEREBRAS_API_KEY' },
  { id: 'mistral', name: 'Mistral', base: 'https://api.mistral.ai/v1', key: 'MISTRAL_API_KEY' },
  { id: 'together', name: 'Together', base: 'https://api.together.ai/v1', key: 'TOGETHER_API_KEY' },
  { id: 'fireworks', name: 'Fireworks', base: 'https://api.fireworks.ai/inference/v1', key: 'FIREWORKS_API_KEY' },
  { id: 'nvidia', name: 'NVIDIA NIM', base: 'https://integrate.api.nvidia.com/v1', key: 'NVIDIA_API_KEY' },
  { id: 'moonshot', name: 'Moonshot', base: 'https://api.moonshot.ai/v1', key: 'MOONSHOT_API_KEY' },
  { id: 'moonshot-cn', name: 'Moonshot (China)', base: 'https://api.moonshot.cn/v1', key: 'MOONSHOT_API_KEY' },
  { id: 'minimax', name: 'MiniMax', api: 'anthropic', base: 'https://api.minimax.io/anthropic', key: 'MINIMAX_API_KEY' },
  { id: 'zai', name: 'Z.ai', base: 'https://api.z.ai/api/coding/paas/v4', key: 'ZAI_API_KEY' },
  { id: 'zai-cn', name: 'Z.ai (China)', base: 'https://open.bigmodel.cn/api/coding/paas/v4', key: 'ZAI_CODING_CN_API_KEY' },
  { id: 'qwen', name: 'Qwen Token Plan', base: 'https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1', key: 'QWEN_TOKEN_PLAN_API_KEY' },
  { id: 'qwen-cn', name: 'Qwen Token Plan (Beijing)', base: 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1', key: 'QWEN_TOKEN_PLAN_CN_API_KEY' },
  { id: 'xiaomi', name: 'Xiaomi MiMo', base: 'https://api.xiaomimimo.com/v1', key: 'XIAOMI_API_KEY' },
  { id: 'xiaomi-ams', name: 'Xiaomi MiMo (Amsterdam)', base: 'https://token-plan-ams.xiaomimimo.com/v1', key: 'XIAOMI_TOKEN_PLAN_AMS_API_KEY' },
  { id: 'xiaomi-cn', name: 'Xiaomi MiMo (Beijing)', base: 'https://token-plan-cn.xiaomimimo.com/v1', key: 'XIAOMI_TOKEN_PLAN_CN_API_KEY' },
  { id: 'xiaomi-sgp', name: 'Xiaomi MiMo (Singapore)', base: 'https://token-plan-sgp.xiaomimimo.com/v1', key: 'XIAOMI_TOKEN_PLAN_SGP_API_KEY' },
  { id: 'huggingface', name: 'Hugging Face', base: 'https://router.huggingface.co/v1', key: 'HF_TOKEN' },
  { id: 'vercel', name: 'Vercel AI Gateway', base: 'https://ai-gateway.vercel.sh/v1', key: 'AI_GATEWAY_API_KEY' },
  { id: 'baseten', name: 'Baseten', base: 'https://inference.baseten.co/v1', key: 'BASETEN_API_KEY' },
  { id: 'ant-ling', name: 'Ant Ling', base: 'https://api.ant-ling.com/v1', key: 'ANT_LING_API_KEY' },
  { id: 'meta', name: 'Meta', base: 'https://api.meta.ai/v1', key: 'META_API_KEY' },
];

const trimEnd = (s) => s.replace(/\/+$/, '');

const PROVIDERS = {};
for (const p of CHAT) {
  const api = p.api || 'openai';
  const base = trimEnd(p.base);
  PROVIDERS[p.id] = {
    kind: 'chat', api, base, name: p.name, key: p.key,
    modelsUrl: api === 'anthropic' ? base + '/v1/models?limit=1000'
      : api === 'google' ? base + '/models?pageSize=1000'
        : base + '/models',
    chatUrl: api === 'anthropic' ? base + '/v1/messages'
      : api === 'google' ? base
        : base + '/chat/completions',
  };
}
PROVIDERS.typesafe = {
  kind: 'decision', api: 'decision', name: 'TypeSafe Jev', key: 'TYPESAFE_API_KEY',
  modelsUrl: 'https://api.typesafe.ai/v1/models',
  decisionUrl: 'https://api.typesafe.ai/v1/systemone',
};

// Models that are not chat models would only clutter the picker.
const NOT_CHAT = /(embed|embedding|whisper|tts|speech|audio|moderation|rerank|dall-?e|image|vision-ocr|guard|classif|bge|clip)/i;

const file = () => path.join(app.getPath('userData'), 'providers.json');

// Store cache keyed by (file path, mtimeMs) so tests calling app.setPath('userData', ...)
// or external edits never read stale data, while hot-path checks skip disk reads and decryption.
let storeCache = null; // { file, mtimeMs, data }
let keyCache = new Map();

function load() {
  const f = file();
  let mtimeMs = -1;
  try { mtimeMs = fs.statSync(f).mtimeMs; } catch (e) {}
  if (storeCache && storeCache.file === f && storeCache.mtimeMs === mtimeMs) return storeCache.data;
  let data = {};
  if (mtimeMs >= 0) {
    try {
      const parsed = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (parsed && typeof parsed === 'object') data = parsed;
    } catch (e) {}
  }
  storeCache = { file: f, mtimeMs, data };
  keyCache = new Map();
  return data;
}

function save(data) {
  const f = file();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f + '.tmp', JSON.stringify(data, null, 2));
  fs.renameSync(f + '.tmp', f);
  let mtimeMs = -1;
  try { mtimeMs = fs.statSync(f).mtimeMs; } catch (e) {}
  storeCache = { file: f, mtimeMs, data };
}

// Last verification result per provider (false = key rejected). Unknown until checked.
const live = {};

// The full catalogue, in the order the settings list shows it.
function catalog() {
  return Object.keys(PROVIDERS).map((id) => ({
    id, kind: PROVIDERS[id].kind, api: PROVIDERS[id].api, name: PROVIDERS[id].name, key: PROVIDERS[id].key,
    modelsUrl: PROVIDERS[id].modelsUrl,
    chatUrl: PROVIDERS[id].chatUrl || PROVIDERS[id].decisionUrl,
  }));
}

function list() {
  const data = load();
  return catalog().map((p) => ({ ...p, connected: !!(data[p.id] && data[p.id].key) && live[p.id] !== false }));
}

function hasKey(id) {
  const p = PROVIDERS[id];
  if (!p || live[id] === false) return false;
  const e = load()[id];
  return Boolean(e && e.key);
}

function storedKey(id) {
  const e = load()[id];
  if (!e || !e.key) return null;
  if (keyCache.has(id)) return keyCache.get(id);
  if (!safeStorage.isEncryptionAvailable()) return null;
  try {
    const dec = safeStorage.decryptString(Buffer.from(e.key, 'base64'));
    keyCache.set(id, dec);
    return dec;
  } catch (err) { return null; }
}

// GET the listing: proves the key works (no model call, no cost) and returns the models.
// Every wire wraps its list differently, so the headers and the parsing follow the api.
async function fetchModels(id, key) {
  const p = PROVIDERS[id];
  if (!p || !p.modelsUrl) return { error: 'network' };
  const headers = { Accept: 'application/json' };
  if (p.api === 'anthropic') { headers['x-api-key'] = key; headers['anthropic-version'] = '2023-06-01'; }
  else if (p.api === 'google') headers['x-goog-api-key'] = key;
  else headers.Authorization = 'Bearer ' + key;
  let res;
  try {
    res = await net.fetch(p.modelsUrl, { headers, signal: AbortSignal.timeout(15000) });
  } catch (e) {
    return { error: 'network' };
  }
  if (res.status === 401 || res.status === 403) return { error: 'invalid' };
  if (!res.ok) return { error: 'network' };
  let body = null;
  try { body = await res.json(); } catch (e) {}
  const rows = body && Array.isArray(body.data) ? body.data
    : body && Array.isArray(body.models) ? body.models
      : body && body.models && typeof body.models === 'object' ? Object.values(body.models) : [];
  const models = [];
  const seen = new Set();
  for (const m of rows) {
    if (!m) continue;
    // Gemini names each model `models/gemini-…` and says what it can do.
    if (Array.isArray(m.supportedGenerationMethods) && !m.supportedGenerationMethods.includes('generateContent')) continue;
    const raw = typeof m === 'string' ? m : typeof m.id === 'string' ? m.id : typeof m.name === 'string' ? m.name.replace(/^models\//, '') : '';
    const modelId = raw.trim();
    if (!modelId || seen.has(modelId) || NOT_CHAT.test(modelId)) continue;
    seen.add(modelId);
    const label = typeof m.display_name === 'string' && m.display_name ? m.display_name
      : typeof m.displayName === 'string' && m.displayName ? m.displayName
        : typeof m.name === 'string' && m.name && !m.name.startsWith('models/') ? m.name : modelId;
    models.push({ id: modelId, name: label });
  }
  return { models };
}

async function verify(id, key) {
  const r = await fetchModels(id, key);
  return r.error || null;
}

// Re-check every stored key; a rejected key shows as disconnected.
async function verifyAll() {
  const data = load();
  await Promise.all(Object.keys(PROVIDERS).map(async (id) => {
    const key = data[id] && data[id].key ? storedKey(id) : null;
    if (!key) { delete live[id]; return; }
    const error = await verify(id, key);
    if (error === 'invalid') live[id] = false;
    else if (!error) live[id] = true;
  }));
}

async function models(id) {
  const key = storedKey(id);
  if (!key || live[id] === false) return null;
  const r = await fetchModels(id, key);
  if (r.error === 'invalid') { live[id] = false; return null; }
  if (r.error) return null;
  live[id] = true;
  return r.models;
}

async function connect(id, key) {
  if (!PROVIDERS[id]) return { ok: false, error: 'unknown' };
  key = typeof key === 'string' ? key.trim() : '';
  if (!key || key.length > 512 || /\s/.test(key)) return { ok: false, error: 'invalid' };
  if (!safeStorage.isEncryptionAvailable()) return { ok: false, error: 'storage' };
  const error = await verify(id, key);
  if (error) return { ok: false, error };
  const data = { ...load() };
  data[id] = { key: safeStorage.encryptString(key).toString('base64'), connectedAt: new Date().toISOString() };
  save(data);
  keyCache.set(id, key);
  live[id] = true;
  return { ok: true };
}

function disconnect(id) {
  if (!PROVIDERS[id]) return { ok: false, error: 'unknown' };
  const data = { ...load() };
  delete data[id];
  save(data);
  keyCache.delete(id);
  delete live[id];
  return { ok: true };
}

// For the main-process chat only: never sent to a renderer.
function chatTarget(id) {
  const p = PROVIDERS[id];
  if (!p || p.kind !== 'chat' || live[id] === false) return null;
  const key = storedKey(id);
  return key ? { api: p.api, base: p.base, url: p.chatUrl, key } : null;
}

// For app/decision.cjs only: same rule, the typed-question endpoint instead of chat.
function decisionTarget(id) {
  const p = PROVIDERS[id];
  if (!p || p.kind !== 'decision' || live[id] === false) return null;
  const key = storedKey(id);
  return key ? { url: p.decisionUrl, key } : null;
}

module.exports = { catalog, list, hasKey, connect, disconnect, verifyAll, models, chatTarget, decisionTarget };
