'use strict';

const { BrowserWindow, nativeImage, session } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const rust = require('./rust-bridge.cjs');

const MAX_SIDE = 1568, MAX_BYTES = 3.5 * 1024 * 1024, MAX_FILE = 25 * 1024 * 1024, DESCRIBE_MS = 120000;
const IDLE_MS = Number(process.env.ZENITH_VISION_IDLE_MS) || 30000;
const { describeSys: DESCRIBE_SYS, checkSys: CHECK_SYS } = rust.callSync('core.vision.prompt_constants', {});
const isImageName = (name) => Boolean(rust.callSync('core.vision.mime_for_name', { name: String(name || '') }));
const sniff = (buf) => (!Buffer.isBuffer(buf) || buf.length < 12 ? '' : rust.callSync('core.vision.sniff', { bytesBase64: buf.subarray(0, Math.min(buf.length, 4096)).toString('base64') }));
const ready = (mediaType, buf, width, height, from) => ({ ok: true, mediaType, data: buf.toString('base64'), bytes: buf.length, width, height, scaled: from && (from.width !== width || from.height !== height) ? from : null });

let converter = null, idleTimer = 0, loading = null, busy = 0, seq = 0;
function dispose() { clearTimeout(idleTimer); idleTimer = 0; const w = converter; converter = null; loading = null; try { if (w && !w.isDestroyed()) w.destroy(); } catch (e) {} }
const touch = () => { clearTimeout(idleTimer); idleTimer = 0; if (!busy) { idleTimer = setTimeout(dispose, IDLE_MS); if (idleTimer.unref) idleTimer.unref(); } };

async function hiddenWindow() {
  if (converter && !converter.isDestroyed()) { if (loading) { try { await loading; } catch (e) { dispose(); throw e; } } touch(); return converter; }
  const w = new BrowserWindow({
    show: false, width: 64, height: 64, focusable: false, skipTaskbar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false, session: session.fromPartition('zenith-vision') },
  });
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.on('closed', () => { if (converter === w) { converter = null; loading = null; } });
  converter = w; busy++; loading = w.loadURL('about:blank');
  try { await loading; } catch (e) { busy--; dispose(); throw e; }
  busy--; loading = null; touch();
  return w;
}

async function viaCanvas(buf, type) {
  let w; try { w = await hiddenWindow(); } catch (e) { return { error: 'Zenith could not open the picture (' + ((e && e.message) || e) + ').' }; }
  const code = rust.callSync('core.vision.canvas_decode_script', { dataUrl: 'data:' + type + ';base64,' + buf.toString('base64'), isSvg: type === 'image/svg+xml', maxSide: MAX_SIDE, maxDataChars: Math.round(MAX_BYTES * 1.37) });
  let r; busy++;
  try { r = await Promise.race([w.webContents.executeJavaScript(code, true), new Promise((_ok, no) => setTimeout(() => no(new Error('took too long')), 20000))]); }
  catch (e) { return { error: 'The picture could not be read: ' + ((e && e.message) || e) + '.' }; }
  finally { busy--; touch(); }
  if (!r || !r.ok) return { error: 'The picture could not be read' + (r && r.error ? ' (' + r.error + ')' : '') + '.' };
  const m = /^data:([^;]+);base64,(.*)$/.exec(r.url);
  return m ? ready(m[1], Buffer.from(m[2], 'base64'), r.w, r.h, { width: r.ow, height: r.oh }) : { error: 'The picture could not be converted.' };
}

async function prepare(buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) return { error: 'The file is empty.' };
  if (buf.length > MAX_FILE) return { error: 'The picture is larger than ' + Math.round(MAX_FILE / 1048576) + ' MB.' };
  const type = sniff(buf);
  if (!type) return { error: 'This is not a picture Zenith can show (png, jpg, webp, gif, bmp, svg or avif).' };
  if (type === 'image/png' || type === 'image/jpeg') {
    const img = nativeImage.createFromBuffer(buf);
    if (!img.isEmpty()) {
      const { width, height } = img.getSize(), k = Math.min(1, MAX_SIDE / Math.max(width, height));
      if (k === 1 && buf.length <= MAX_BYTES) return ready(type, buf, width, height, null);
      const out = k < 1 ? img.resize({ width: Math.max(1, Math.round(width * k)), quality: 'best' }) : img, size = out.getSize();
      let enc = type === 'image/png' ? out.toPNG() : out.toJPEG(88), mt = type;
      if (enc.length > MAX_BYTES) { enc = out.toJPEG(80); mt = 'image/jpeg'; }
      return ready(mt, enc, size.width, size.height, { width, height });
    }
  }
  return viaCanvas(buf, type);
}

async function fromFile(abs) {
  let st; try { st = await fs.promises.stat(abs); } catch (e) { return { error: 'No such file: ' + path.basename(String(abs)) }; }
  if (!st.isFile()) return { error: path.basename(String(abs)) + ' is not a file.' };
  if (st.size > MAX_FILE) return { error: path.basename(String(abs)) + ' is larger than ' + Math.round(MAX_FILE / 1048576) + ' MB.' };
  const r = await prepare(await fs.promises.readFile(abs));
  return r.error ? r : { ...r, name: path.basename(abs) };
}

const dataUrl = (img) => 'data:' + img.mediaType + ';base64,' + img.data;
const isPart = (p) => p && typeof p === 'object' && p.type === 'image_url';
const hasImages = (msgs) => (msgs || []).some((m) => m && Array.isArray(m.content) && m.content.some(isPart));
const imageCount = (content) => (Array.isArray(content) ? content.filter(isPart).length : 0);
const plain = (c) => (typeof c === 'string' ? c : rust.callSync('core.vision.plain', { content: c == null ? null : c }));
const compose = (text, images) => rust.callSync('core.vision.compose', { text: String(text == null ? '' : text), images: images || [] });
const parseUrl = (url) => { const s = String(url || ''); if (!s.startsWith('data:')) return null; const i = s.indexOf(';base64,', 5); return i > 5 ? { mediaType: s.slice(5, i), data: s.slice(i + 8) } : null; };
const sizeOf = (c) => (typeof c === 'string' ? c.length : rust.callSync('core.vision.size_of', { content: c == null ? null : c }));
const withoutImages = (c, why) => (!Array.isArray(c) ? c : rust.callSync('core.vision.without_images', { content: c, why: why || '' }));

const learned = new Map(), declared = new Map(), queues = new Map(), cache = new Map(), probing = new Map();
const keyOf = (m) => (m ? (m.provider || '') + '/' + (m.id || '') : '');
const guess = (id) => rust.callSync('core.vision.guess', { id: String(id || '') });
const declare = (list) => { for (const p of list || []) for (const m of (p && p.models) || []) if (m && typeof m.vision === 'boolean') declared.set((p.id || '') + '/' + m.id, m.vision); };
const canSee = (model) => {
  if (!model) return 'maybe';
  const k = keyOf(model);
  return rust.callSync('core.vision.can_see', { model, ...(learned.has(k) ? { learned: learned.get(k) } : {}), ...(declared.has(k) ? { declared: declared.get(k) } : {}) });
};
const learn = (model, s) => { if (model) learned.set(keyOf(model), Boolean(s)); };
const push = (caller, img) => { const q = queues.get(caller) || []; q.push(img); queues.set(caller, q.slice(-8)); if (queues.size > 64) queues.delete(queues.keys().next().value); };
const take = (caller) => { const q = queues.get(caller); if (!q || !q.length) return []; queues.delete(caller); return q; };
const forget = (caller) => queues.delete(caller);
const described = (names, body) => 'Zenith looked at ' + names + ' for you. This is what it shows:\n' + body + '\nAnswer from it as what the picture shows.';
const undescribed = (names, why) => 'Zenith could not look at ' + names + ' (' + why + '). Do not guess what it shows and do not try other ways of reading it (OCR, scripts, pixel counting): tell the user that this picture could not be looked at, and why.';
const checkPicture = (digits) => rust.callSync('core.vision.check_picture_png', { digits: String(digits || '') });
const refused = (text) => rust.callSync('core.vision.refused', { text: String(text || '') });
const pictureKey = (pic, q) => crypto.createHash('sha1').update(pic.data.length + ':' + pic.data.slice(0, 200) + pic.data.slice(-200) + '|' + (q || '')).digest('hex');

const withTimeout = async (signal, ms, fn) => {
  const caller = 'vision:' + (++seq), ctrl = new AbortController(), stop = () => ctrl.abort();
  if (signal) signal.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, ms);
  try { return await fn(caller, ctrl.signal); } finally { clearTimeout(timer); if (signal) signal.removeEventListener('abort', stop); }
};

function check(model, signal, fixed) {
  const k = keyOf(model);
  if (probing.has(k)) return Promise.resolve(probing.get(k));
  const run = withTimeout(signal, 45000, async (caller, sig) => {
    let digits = /^\d{4}$/.test(fixed || '') ? String(fixed) : '';
    while (digits.length < 4) { const d = String(1 + Math.floor(Math.random() * 9)); if (!digits.includes(d)) digits += d; }
    try {
      const text = await require('./engine.cjs').turn({ model: { group: model.group, provider: model.provider, id: model.id, name: model.name }, sys: CHECK_SYS, messages: [{ role: 'user', content: compose('Which number is written in the picture?', [checkPicture(digits)]) }], caller, session: caller, signal: sig, tools: null, priority: 500 });
      return learned.get(k) === false ? false : String(text || '').replace(/\D/g, '').includes(digits);
    } catch (e) { return null; }
  }).then((seen) => { if (seen === null) probing.delete(k); else { probing.set(k, seen); learn(model, seen); } return seen === true; });
  probing.set(k, run);
  return run;
}
const sees = async (model, signal) => { const v = canSee(model); return v !== 'maybe' ? v === 'yes' : (model && model.group === 'api' ? check(model, signal) : false); };

async function describers() {
  const catalog = require('./catalog.cjs'); let list = [];
  try { list = await catalog.models(); } catch (e) { return []; }
  const { seeing, probes } = rust.callSync('core.vision.plan_describers', {
    models: list, limited: [...new Set(list.map((m) => m && m.provider).filter((p) => p && catalog.isLimited(p)))],
    learned: Object.fromEntries(learned), declared: Object.fromEntries(declared),
  });
  if (!seeing.length) for (const m of probes) { if (await check(m)) seeing.push(m); if (seeing.length >= 2) break; }
  return seeing.slice(0, 3);
}

const askModel = (model, pic, question, signal) => withTimeout(signal, DESCRIBE_MS, async (caller, sig) => {
  const engine = require('./engine.cjs'), ask = (question ? 'What the agent wants to know: ' + question + '\n\n' : '') + 'Describe this picture.';
  const spec = { group: model.group, provider: model.provider, id: model.id, name: model.name };
  if (model.group === 'api') return engine.turn({ model: spec, sys: DESCRIBE_SYS, messages: [{ role: 'user', content: compose(ask, [pic]) }], caller, session: caller, signal: sig, tools: null, priority: 500 });
  const dir = path.join(require('electron').app.getPath('userData'), 'chat'), f = path.join(dir, caller.replace(':', '-') + (pic.mediaType === 'image/jpeg' ? '.jpg' : '.png'));
  await fs.promises.mkdir(dir, { recursive: true }); await fs.promises.writeFile(f, Buffer.from(pic.data, 'base64'));
  try { return await engine.turn({ model: spec, sys: DESCRIBE_SYS, messages: [{ role: 'user', content: 'Look at this picture with the view_image tool (path: "' + f + '"), then answer with the description only.\n\n' + ask }], caller, session: caller, signal: sig, priority: 500, cli: {}, tools: [require('./harness/image-tools.cjs').def] }); }
  finally { await fs.promises.unlink(f).catch(() => {}); forget(caller); }
});

async function describeEach(images, question, o) {
  const opts = o || {}, pics = (images || []).filter((i) => i && i.data);
  if (!pics.length) return [];
  const models = await describers(), out = new Array(pics.length); let next = 0;
  const one = async (pic, n) => {
    const name = pic.name || 'picture ' + (n + 1), q = pic.question || question || '', key = pictureKey(pic, q);
    if (cache.has(key)) return { name, text: cache.get(key) };
    if (!models.length) return { name, why: 'no connected model can see pictures' };
    let why = 'failed';
    for (const model of models) {
      if (opts.signal && opts.signal.aborted) return { name, why: 'stopped' };
      try {
        const text = String(await askModel(model, pic, q, opts.signal) || '').trim();
        if (refused(text)) { why = 'the vision model refused or could not look at it'; continue; }
        cache.set(key, text); if (cache.size > 200) cache.delete(cache.keys().next().value);
        if (opts.onUsed) opts.onUsed(model);
        return { name, text };
      } catch (e) { why = 'the vision model failed (' + String((e && e.message) || e).slice(0, 120) + ')'; }
    }
    return { name, why };
  };
  await Promise.all(Array.from({ length: Math.min(3, pics.length) }, async () => { while (next < pics.length) { const i = next++; out[i] = await one(pics[i], i); } }));
  return out;
}

async function describe(images, question, o) {
  const got = await describeEach(images, question, o);
  if (!got.length || !got.some((g) => g.text)) return null;
  return got.length === 1 ? got[0].text : got.map((g) => '[' + g.name + '] ' + (g.text || 'NOT DESCRIBED: ' + g.why + '. Do not guess what it shows.')).join('\n\n');
}

async function blind(msgs, o) {
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    if (!m || m.role !== 'user' || !Array.isArray(m.content) || !m.content.some(isPart)) continue;
    const pics = m.content.filter(isPart).map((p) => parseUrl(p.image_url && p.image_url.url)).filter(Boolean).map((p, k) => ({ ...p, name: 'picture ' + (k + 1) }));
    const text = await describe(pics, '', o);
    msgs[i] = { ...m, content: withoutImages(m.content, text ? described('the pictures above', text) : undescribed('the pictures above', 'no connected model could look at them')) };
  }
}

module.exports = {
  MAX_SIDE, isImageName, sniff, prepare, fromFile, dataUrl, compose, plain, parseUrl, sizeOf, hasImages, imageCount, withoutImages,
  canSee, learn, guess, declare, sees, check, checkPicture, described, undescribed, push, take, forget, describe, describeEach, refused, blind, dispose,
  windowCount: () => (converter && !converter.isDestroyed() ? 1 : 0),
};
