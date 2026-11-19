'use strict';

// Vision: how pictures reach a model, and what happens when the model cannot see them.
//
//  - A picture is prepared once (prepare): any common format becomes a PNG or JPEG whose long side is at most
//    MAX_SIDE pixels and whose size a provider accepts. Larger pictures only cost more and answer more slowly.
//  - Inside Zenith a message with pictures is an OpenAI-style content list: { type: 'text' } and
//    { type: 'image_url', image_url: { url: 'data:...' } } parts. wires.cjs turns it into what each provider wants.
//  - Every picture is named by a text part in front of it ("[image: logo.png]"), so a history that is cut down
//    later still says which file it was.
//  - A tool that shows something (view_image, a page screenshot) queues the picture for the agent that called it
//    (push); the engine takes the queue after the tool round (take) and puts it into the conversation.
//  - A model that cannot see (canSee) gets a description written by one that can (describe): any connected
//    vision model, an API one first, then Claude Code, then Codex. So every agent works with pictures, whatever
//    model it runs on.

const { BrowserWindow, nativeImage, session } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const MAX_SIDE = 1568;                    // the long side a picture is scaled down to
const MAX_BYTES = 3.5 * 1024 * 1024;      // what is sent per picture (providers refuse around 5 MB)
const MAX_FILE = 25 * 1024 * 1024;        // the largest file read
const IMAGE_CHARS = 6000;                 // what one picture counts for in the size of a history (about 1500 tokens)
const DESCRIBE_MS = 120000;

const EXT = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.bmp': 'image/bmp', '.svg': 'image/svg+xml', '.avif': 'image/avif', '.ico': 'image/x-icon',
};
const isImageName = (name) => Object.prototype.hasOwnProperty.call(EXT, path.extname(String(name || '')).toLowerCase());

// The kind of picture from its first bytes (a file's name can say anything).
function sniff(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return '';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (buf[0] === 0x42 && buf[1] === 0x4d) return 'image/bmp';
  if (buf.toString('latin1', 4, 12) === 'ftypavif' || buf.toString('latin1', 4, 12) === 'ftypavis') return 'image/avif';
  if (buf[0] === 0 && buf[1] === 0 && buf[2] === 1 && buf[3] === 0) return 'image/x-icon';
  if (/<svg[\s>]/i.test(buf.toString('utf8', 0, Math.min(buf.length, 4096)))) return 'image/svg+xml';
  return '';
}

/* ---------- preparing a picture ---------- */

const ready = (mediaType, buf, width, height, from) => ({
  ok: true, mediaType, data: buf.toString('base64'), bytes: buf.length, width, height,
  scaled: from && (from.width !== width || from.height !== height) ? from : null,
});

// Formats Electron's nativeImage does not decode are drawn by Chromium itself, in one hidden window kept for it.
// A hidden window counts as a window: while one is left, Electron never says "all windows are closed", so an app whose
// main window was closed would go on running with nothing to see and hold its single-instance lock, and the next start of
// Zenith would end at once. So the window goes away a little after its last use (and with the main window: dispose()).
const IDLE_MS = Number(process.env.ZENITH_VISION_IDLE_MS) || 30000;      // longer than the 20 s a conversion may take
let converter = null;
let idleTimer = 0;
let loading = null;                       // the window's own about:blank load, while it runs
let busy = 0;                             // a conversion (or that load) in flight: the idle timer waits for it to end
function dispose() {
  clearTimeout(idleTimer); idleTimer = 0;
  const w = converter;
  converter = null; loading = null;
  try { if (w && !w.isDestroyed()) w.destroy(); } catch (e) { /* it is going away anyway */ }
}
const touch = () => {
  clearTimeout(idleTimer); idleTimer = 0;
  if (busy) return;                       // it is being used: the timer is started again when the use ends
  idleTimer = setTimeout(dispose, IDLE_MS);
  if (idleTimer.unref) idleTimer.unref();
};
async function hiddenWindow() {
  if (converter && !converter.isDestroyed()) {
    // A second picture may arrive while the window is still loading: wait for that load, never draw into a blank page.
    if (loading) { try { await loading; } catch (e) { dispose(); throw e; } }
    touch(); return converter;
  }
  const w = new BrowserWindow({
    show: false, width: 64, height: 64, focusable: false, skipTaskbar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false, session: session.fromPartition('zenith-vision') },
  });
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.on('closed', () => { if (converter === w) { converter = null; loading = null; } });
  converter = w;
  busy++;                                 // a slow load is not a window nobody uses: the idle timer stays off until it ends
  loading = w.loadURL('about:blank');
  try { await loading; } catch (e) { busy--; dispose(); throw e; }
  busy--; loading = null;
  touch();
  return w;
}
async function viaCanvas(buf, type) {
  let w;
  try { w = await hiddenWindow(); } catch (e) { return { error: 'Zenith could not open the picture (' + ((e && e.message) || e) + ').' }; }
  const code = '(async () => { try { const img = new Image(); img.src = ' + JSON.stringify('data:' + type + ';base64,' + buf.toString('base64')) + '; await img.decode();' +
    ' let w = img.naturalWidth, h = img.naturalHeight; const vector = ' + (type === 'image/svg+xml' ? 'true' : 'false') + ';' +
    ' if (!w || !h) { w = 1024; h = 768; } if (vector && Math.max(w, h) < 1024) { const k = 1024 / Math.max(w, h); w = Math.round(w * k); h = Math.round(h * k); }' +
    ' const ow = w, oh = h; const k = Math.min(1, ' + MAX_SIDE + ' / Math.max(w, h)); w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k));' +
    ' const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0, w, h);' +
    ' let url = c.toDataURL("image/png"); if (url.length > ' + Math.round(MAX_BYTES * 1.37) + ') url = c.toDataURL("image/jpeg", 0.85);' +
    ' return { ok: true, url, w, h, ow, oh }; } catch (e) { return { ok: false, error: String((e && e.message) || e) }; } })()';
  let r;
  busy++;
  try {
    r = await Promise.race([w.webContents.executeJavaScript(code, true), new Promise((_ok, no) => setTimeout(() => no(new Error('took too long')), 20000))]);
  } catch (e) { busy--; touch(); return { error: 'The picture could not be read: ' + ((e && e.message) || e) + '.' }; }
  busy--; touch();
  if (!r || !r.ok) return { error: 'The picture could not be read' + (r && r.error ? ' (' + r.error + ')' : '') + '.' };
  const m = /^data:([^;]+);base64,(.*)$/.exec(r.url);
  if (!m) return { error: 'The picture could not be converted.' };
  return ready(m[1], Buffer.from(m[2], 'base64'), r.w, r.h, { width: r.ow, height: r.oh });
}

// bytes -> { ok, mediaType, data (base64), bytes, width, height, scaled } or { error }
async function prepare(buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) return { error: 'The file is empty.' };
  if (buf.length > MAX_FILE) return { error: 'The picture is larger than ' + Math.round(MAX_FILE / 1048576) + ' MB.' };
  const type = sniff(buf);
  if (!type) return { error: 'This is not a picture Zenith can show (png, jpg, webp, gif, bmp, svg or avif).' };
  if (type === 'image/png' || type === 'image/jpeg') {
    const img = nativeImage.createFromBuffer(buf);
    if (!img.isEmpty()) {
      const { width, height } = img.getSize();
      const k = Math.min(1, MAX_SIDE / Math.max(width, height));
      if (k === 1 && buf.length <= MAX_BYTES) return ready(type, buf, width, height, null);
      const out = k < 1 ? img.resize({ width: Math.max(1, Math.round(width * k)), quality: 'best' }) : img;
      const size = out.getSize();
      let enc = type === 'image/png' ? out.toPNG() : out.toJPEG(88), mt = type;
      if (enc.length > MAX_BYTES) { enc = out.toJPEG(80); mt = 'image/jpeg'; }
      return ready(mt, enc, size.width, size.height, { width, height });
    }
  }
  return viaCanvas(buf, type);
}

async function fromFile(abs) {
  let st;
  try { st = await fs.promises.stat(abs); } catch (e) { return { error: 'No such file: ' + path.basename(String(abs)) }; }
  if (!st.isFile()) return { error: path.basename(String(abs)) + ' is not a file.' };
  if (st.size > MAX_FILE) return { error: path.basename(String(abs)) + ' is larger than ' + Math.round(MAX_FILE / 1048576) + ' MB.' };
  const r = await prepare(await fs.promises.readFile(abs));
  return r.error ? r : { ...r, name: path.basename(abs) };
}

/* ---------- messages ---------- */

const dataUrl = (img) => 'data:' + img.mediaType + ';base64,' + img.data;
const isPart = (p) => p && typeof p === 'object' && p.type === 'image_url';
const hasImages = (msgs) => (msgs || []).some((m) => m && Array.isArray(m.content) && m.content.some(isPart));
const imageCount = (content) => (Array.isArray(content) ? content.filter(isPart).length : 0);

// The text of a message, whatever its shape; a picture is its name. For the CLIs, which take text.
function plain(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((p) => (p && p.type === 'text' ? String(p.text || '') : '')).filter(Boolean).join('\n');
}

// text + pictures -> content parts; each picture is named by the text part before it.
function compose(text, images) {
  const parts = [{ type: 'text', text: String(text == null ? '' : text) }];
  for (const img of images || []) {
    parts.push({ type: 'text', text: '[image: ' + (img.name || 'picture') + (img.width ? ', ' + img.width + '×' + img.height : '') + ']' });
    parts.push({ type: 'image_url', image_url: { url: dataUrl(img) } });
  }
  return parts;
}
const parseUrl = (url) => {
  const s = String(url || '');
  if (!s.startsWith('data:')) return null;
  const marker = ';base64,';
  const i = s.indexOf(marker, 5);
  return i > 5 ? { mediaType: s.slice(5, i), data: s.slice(i + marker.length) } : null;
};

// The size of a content list for the history's budget: text by length, a picture by a fixed amount.
const sizeOf = (content) => (typeof content === 'string' ? content.length
  : Array.isArray(content) ? content.reduce((n, p) => n + (isPart(p) ? IMAGE_CHARS : p && typeof p.text === 'string' ? p.text.length : 0), 0) : 0);

// A message with pictures, without them: the text parts stay (they name each picture).
function withoutImages(content, why) {
  if (!Array.isArray(content)) return content;
  const texts = content.filter((p) => p && p.type === 'text').map((p) => p.text);
  return texts.join('\n') + (why ? '\n' + why : '');
}

/* ---------- what each model can see ---------- */

const learned = new Map();                // "provider/id" -> true | false, from what a provider answered
const keyOf = (m) => (m ? (m.provider || '') + '/' + (m.id || '') : '');
function guess(id) {
  const s = String(id || '').toLowerCase();
  if (/(^|[^a-z])(vl|vision|visual|omni|pixtral|llava|molmo|internvl|qvq|paligemma|smolvlm)([^a-z]|$)/.test(s)) return 'yes';
  if (/claude|gemini|gemma-?3|grok-?[2-9]|gpt-?4o|gpt-?4\.[15]|gpt-?4-turbo|gpt-?[5-9]|chatgpt|(^|[^a-z])o[134]([^a-z0-9]|$)|llama-?4|mistral-(medium|large|small-3)|nova-(pro|lite|premier)/.test(s)) return 'yes';
  // Only what is surely text only: a wrong "no" costs a description, a wrong "yes" is caught when the provider refuses.
  if (/deepseek|gpt-oss|codestral|devstral|coder|minimax|llama-?3(\.[123])?(-|$)|(^|[^a-z])r1([^a-z0-9]|$)|sonar|phi-?[34]|command-?r|jamba|embed|whisper|tts/.test(s)) return 'no';
  return 'maybe';
}
// 'yes' | 'no' | 'maybe' for { group, provider, id }.
function canSee(model) {
  if (!model) return 'maybe';
  const k = keyOf(model);
  if (learned.has(k)) return learned.get(k) ? 'yes' : 'no';
  if (model.group === 'subs') return 'yes';          // Claude Code and Codex models see
  return guess(model.id);
}
function learn(model, sees) { if (model) learned.set(keyOf(model), Boolean(sees)); }

/* ---------- pictures a tool wants its caller to see ---------- */

const queues = new Map();                 // caller -> [picture]
const MAX_QUEUE_CALLERS = 64;
function push(caller, img) {
  const q = queues.get(caller) || [];
  q.push(img);
  queues.set(caller, q.slice(-8));
  if (queues.size > MAX_QUEUE_CALLERS) queues.delete(queues.keys().next().value);
}
function take(caller) {
  const q = queues.get(caller);
  if (!q || !q.length) return [];
  queues.delete(caller);
  return q;
}
function forget(caller) { queues.delete(caller); }

/* ---------- a picture described for a model that cannot see ---------- */

const DESCRIBE_SYS = 'You are the eyes of an AI agent that cannot see pictures. Describe the picture so the agent can work from your words alone: what it is (screenshot, photo, diagram, mockup, chart), the layout and where things sit, every visible text transcribed exactly, colours (hex where you can tell), sizes and spacing in rough pixels or proportions, and anything that looks broken, cut off, overlapping, misaligned or hard to read. Answer the question you are given first, if there is one. Plain text, no preamble, at most 400 words per picture.';
const cache = new Map();                  // hash of picture + question -> description
let seq = 0;

// Models that can look, cheapest first: API models, then Claude Code, then Codex.
async function describers() {
  const catalog = require('./catalog.cjs');
  let list = [];
  try { list = await catalog.models(); } catch (e) { return []; }
  const rank = { low: 0, medium: 1, high: 2 };
  const seeing = list.filter((m) => canSee(m) === 'yes' && !catalog.isLimited(m.provider));
  const order = (m) => (m.group === 'api' ? 0 : m.provider === 'claude-code' ? 1 : 2) * 10 + (rank[m.level] == null ? 1 : rank[m.level]);
  return seeing.sort((a, b) => order(a) - order(b)).slice(0, 3);
}

// images: prepared pictures ({ name, mediaType, data }); question: what the asker wants to know. -> text, or null
async function describe(images, question, o) {
  const opts = o || {};
  const pics = (images || []).filter((i) => i && i.data);
  if (!pics.length) return null;
  const key = crypto.createHash('sha1').update(pics.map((i) => i.data.length + ':' + i.data.slice(0, 200) + i.data.slice(-200)).join('|') + '|' + (question || '')).digest('hex');
  if (cache.has(key)) return cache.get(key);
  const engine = require('./engine.cjs');
  for (const model of await describers()) {
    if (opts.signal && opts.signal.aborted) return null;
    const caller = 'vision:' + (++seq);
    const ctrl = new AbortController();
    const stop = () => ctrl.abort();
    if (opts.signal) opts.signal.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, DESCRIBE_MS);
    try {
      const ask = (question ? 'What the agent wants to know: ' + question + '\n\n' : '') + 'Describe ' + (pics.length > 1 ? 'these ' + pics.length + ' pictures, one after the other' : 'this picture') + '.';
      let text;
      if (model.group === 'api') {
        text = await engine.turn({
          model: { group: model.group, provider: model.provider, id: model.id, name: model.name }, sys: DESCRIBE_SYS,
          messages: [{ role: 'user', content: compose(ask, pics) }], caller, session: caller, signal: ctrl.signal, tools: null, priority: 500,
        });
      } else {
        // A CLI takes text: it looks through the view_image tool (the pictures are put where that tool may read them).
        const dir = path.join(require('electron').app.getPath('userData'), 'chat');
        await fs.promises.mkdir(dir, { recursive: true });
        const files = await Promise.all(pics.map(async (p, i) => {
          const f = path.join(dir, caller.replace(':', '-') + '-' + i + (p.mediaType === 'image/jpeg' ? '.jpg' : '.png'));
          await fs.promises.writeFile(f, Buffer.from(p.data, 'base64'));
          return f;
        }));
        try {
          text = await engine.turn({
            model: { group: model.group, provider: model.provider, id: model.id, name: model.name }, sys: DESCRIBE_SYS,
            messages: [{ role: 'user', content: 'Look at ' + (files.length > 1 ? 'these pictures' : 'this picture') + ' with the view_image tool (path: ' + files.map((f) => '"' + f + '"').join(', ') + '), then answer with the description only.\n\n' + ask }],
            caller, session: caller, signal: ctrl.signal, priority: 500, cli: {},
            tools: [require('./harness/image-tools.cjs').def],
          });
        } finally { await Promise.all(files.map((f) => fs.promises.unlink(f).catch(() => {}))); forget(caller); }
      }
      text = String(text || '').trim();
      if (text) {
        cache.set(key, text);
        if (cache.size > 40) cache.delete(cache.keys().next().value);
        if (opts.onUsed) opts.onUsed(model);
        return text;
      }
    } catch (e) { /* the next model */ }
    finally { clearTimeout(timer); if (opts.signal) opts.signal.removeEventListener('abort', stop); }
  }
  return null;
}

// A history that holds pictures a model refused: they become descriptions (or a plain note), in place.
async function blind(msgs, o) {
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    if (!m || m.role !== 'user' || !Array.isArray(m.content) || !m.content.some(isPart)) continue;
    const pics = m.content.filter(isPart).map((p) => parseUrl(p.image_url && p.image_url.url)).filter(Boolean).map((p, k) => ({ ...p, name: 'picture ' + (k + 1) }));
    const text = await describe(pics, '', o);
    msgs[i] = { ...m, content: withoutImages(m.content, text ? '[You cannot see pictures; a vision model described them: ' + text + ']' : '[Pictures were attached, but no connected model can see them.]') };
  }
}

module.exports = {
  EXT, MAX_SIDE, isImageName, sniff, prepare, fromFile,
  dataUrl, compose, plain, parseUrl, sizeOf, hasImages, imageCount, withoutImages, isPart,
  canSee, learn, guess,
  push, take, forget,
  describe, describers, blind,
  dispose,            // the hidden window that draws svg, gif, webp, bmp and avif: closed when the main window is, and after 30 s of no use
  windowCount: () => (converter && !converter.isDestroyed() ? 1 : 0),
};
