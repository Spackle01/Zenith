'use strict';

// The news column: what the lead and its managers tell the user while the team works. The left window shows it by
// default (the agent tree is behind the "Display Agents" button).
//
// - A block is one topic. Posting a block again with the same key updates it in place, so the column holds the state of
//   the job, not a log of it. It is small by construction: 10 blocks at most, 4 from the lead and 3 from each manager,
//   no more than 2 of one template (so the column is not ten findings); past its own share an author's oldest block is
//   replaced.
// - A block can be LIVE: `from` connects it to a real output and Zenith keeps it current without anyone reposting:
//   "workers" (the author's workers as bars), "files" (the files the author's team has written), or a workspace file the
//   work keeps writing (JSON with the same fields as a post, CSV rows of label,value, a log whose last line counts, an
//   image that becomes a live picture). A file is looked at every few seconds and read again when it changed.
// - The column cleans itself: a block whose author has finished is cleared after 15 minutes, and sooner (2 minutes) while
//   the column is crowded; when the column is full the blocks of finished authors go first. The agents are told what they
//   hold and to drop what is outdated (`drop: true`).
// - The block "job" (the whole task as a donut, one bar per manager) is Zenith's own: the swarm hands in the numbers
//   (setLive) and nobody can post them. The lead may only give it a title, a line and a detail.
// - Every block has a template, and the window draws it (renderer/news.js). The data of every template is the same few
//   fields: title, text, image, number, value, delta, and ONE list, `items`, whose entries mean what the template needs
//   (a bar, a step, a column, a file, a picture). The list is read forgivingly (objects, plain strings, "Mon: 4", a map of
//   label to number, the old names bars/steps/files/images/points/values), and a refusal says what is missing with an
//   example that works, so an agent gets it right on the second try.
// - The pictures are made small here (configure({ image })), so the window never decodes a screenshot of 4000 pixels
//   for a card of 220.
// - It lives in memory, for the chat that is open: a new chat starts an empty column (reset).

const TEMPLATES = [
  'progress', 'picture', 'gallery', 'stat', 'bars', 'milestone', 'finding', 'steps', 'files', 'alert',
  'line', 'spark', 'columns', 'donut', 'gauge', 'dots', 'rings', 'compare', 'ranking',
];
// the order in which unused templates are suggested: the charts first
const SUGGEST = ['line', 'columns', 'donut', 'gauge', 'dots', 'rings', 'compare', 'ranking', 'stat', 'picture', 'gallery', 'bars', 'steps', 'files', 'spark', 'finding', 'milestone', 'alert', 'progress'];
const TONES = ['plain', 'good', 'warn'];
const BAR_STATES = ['done', 'working', 'queued', 'failed'];
const STEP_STATES = ['done', 'active', 'todo'];
const HALF = new Set(['stat', 'spark', 'milestone', 'picture', 'gauge', 'dots']);   // templates that may sit beside another one
const BUILTIN = new Set(['workers', 'files']);                                      // live sources that need no file
const MAX_ITEMS = 10, MAX_LEAD = 4, MAX_MANAGER = 3, SAME_MAX = 2;
const CROWDED = 8;                                                                   // from here the agents are asked to drop what is old
const POLL_MS = 2500, SWEEP_EVERY = 4, OLD_MS = 15 * 60000, CROWD_OLD_MS = 2 * 60000;
const CUT = { key: 40, title: 64, text: 160, detail: 600, tag: 16, label: 36, note: 24, number: 12, delta: 8, unit: 6, src: 400, who: 40 };
// how many entries of `items` a template keeps
const KEEP = { progress: 6, bars: 6, steps: 7, files: 5, gallery: 4, line: 24, spark: 24, columns: 8, donut: 6, ranking: 6, compare: 2, rings: 3, dots: 24 };

const items = new Map();       // id -> block
const listeners = new Set();
let live = null;               // the whole job, from the swarm: { value, bars, title, text } or null
let seq = 0;
let emitT = 0;
let timer = null, ticks = 0, lastFiles = 0;
// What the host decides: how a picture becomes something the window can show, which files may be opened, whether an author is
// still at work, what the built-in live sources hold, and how a file is looked at. Without a host (tests) a picture is taken as
// it is and nothing is live.
let host = {
  image: (src) => String(src || ''),
  file: (p) => (p ? { path: String(p), name: String(p).split(/[\\/]/).pop() } : null),
  alive: () => true,
  source: () => null,        // (kind, by) -> the entries of items, or null
  stat: () => null,          // (path) -> a signature that changes when the file does, or null
  read: () => null,          // (path) -> the text of the file (its last 256 KB), or null
};

const one = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const long = (v, n) => String(v == null ? '' : v).replace(/\r/g, '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, n);
const slugOf = (v) => String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, CUT.key);
const oneOf = (v, list, fallback) => { const s = String(v == null ? '' : v).toLowerCase(); return list.includes(s) ? s : fallback; };
const round = (x) => Math.round(x * 1000) / 1000;
// 0..1; a number above 1 is read as a percentage
const unit = (v) => {
  if (v === '' || v == null || typeof v === 'boolean') return null;
  let x = Number(typeof v === 'string' ? v.replace(',', '.').replace(/%$/, '') : v);
  if (!Number.isFinite(x)) return null;
  if (x > 1 && x <= 100) x /= 100;
  return Math.min(1, Math.max(0, x));
};
// any finite number, from a number or a string like "4.2" or "4,2"
const num = (v) => {
  if (v === '' || v == null || typeof v === 'boolean') return null;
  const x = Number(typeof v === 'string' ? v.replace(',', '.') : v);
  return Number.isFinite(x) ? round(x) : null;
};

/* ---------- the list, read forgivingly ---------- */
const LIST_KEYS = ['items', 'bars', 'steps', 'files', 'images', 'points', 'values'];
const LABEL = ['label', 'name', 'text', 'title', 'x'];
const VALUE = ['value', 'v', 'y', 'n', 'count', 'amount', 'score'];
const pick = (o, names) => { for (const n of names) if (o[n] !== undefined && o[n] !== null && o[n] !== '') return o[n]; return undefined; };
const rawList = (f) => { for (const k of LIST_KEYS) if (f[k] !== undefined) return f[k]; return undefined; };
function listOf(raw) {
  if (raw == null) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') return raw.split(/[\n;,]+/).map((s) => s.trim()).filter(Boolean);
  if (typeof raw === 'object') return Object.entries(raw).map(([label, value]) => ({ label, value }));   // { Mon: 4, Tue: 7 }
  return [];
}
// an entry may be an object, a number, "Mon: 4" or a plain word
function objOf(x) {
  if (x && typeof x === 'object') return x;
  if (typeof x === 'number') return { value: x };
  const s = String(x == null ? '' : x).trim();
  if (/^-?\d+(?:[.,]\d+)?\s*%?$/.test(s)) return { value: Number(s.replace(',', '.').replace(/\s*%$/, '')) };
  const m = /^(.+?)\s*[:=]\s*(-?\d+(?:[.,]\d+)?)\s*%?$/.exec(s);
  return m ? { label: m[1], value: Number(m[2].replace(',', '.')) } : { label: s };
}

const barShape = (o) => {
  const value = unit(pick(o, VALUE));
  const state = oneOf(o.state, BAR_STATES, value !== null && value >= 1 ? 'done' : 'working');
  return { label: one(pick(o, LABEL), CUT.label), value: round(value === null ? (state === 'done' ? 1 : 0) : value), state, note: one(o.note, CUT.note) };
};
const SHAPE = {
  progress: barShape,
  bars: barShape,
  steps: (o) => ({ label: one(pick(o, LABEL), CUT.label * 2), state: oneOf(o.state || o.status, STEP_STATES, 'todo') }),
  files: (o) => { const f = host.file(one(pick(o, ['path', 'file', 'src', 'label', 'name']), CUT.src)); return f ? { path: f.path, name: f.name } : null; },
  gallery: (o) => { const src = host.image(one(pick(o, ['src', 'image', 'path', 'url', 'label']), CUT.src)); return src ? { src, caption: one(pick(o, ['caption', 'text', 'title']), CUT.label) } : null; },
  // a point of a line: a number, with the word under it if there is one
  line: (o) => { const v = num(pick(o, VALUE)); return v === null ? null : { label: one(pick(o, LABEL), CUT.label), value: v }; },
  // a column, a share, a row of a ranking, one side of a comparison: a number with its name
  columns: (o) => { const v = num(pick(o, VALUE)); return v === null ? null : { label: one(pick(o, LABEL), CUT.label), value: Math.max(0, v), note: one(o.note, CUT.note), state: o.state === 'active' ? 'active' : '' }; },
  rings: (o) => { const v = unit(pick(o, VALUE)); return v === null ? null : { label: one(pick(o, LABEL), CUT.label), value: round(v), note: one(o.note, CUT.note) }; },
  dots: (o) => ({ state: oneOf(o.state || o.status || o.label, STEP_STATES, 'todo') }),
};
SHAPE.spark = SHAPE.line;
SHAPE.donut = SHAPE.columns; SHAPE.ranking = SHAPE.columns; SHAPE.compare = SHAPE.columns;
const NAMED = new Set(['progress', 'bars', 'steps']);

function itemsOf(template, raw) {
  const shape = SHAPE[template];
  const all = listOf(raw).map(objOf);
  const cut = template === 'line' || template === 'spark' ? all.slice(-KEEP[template]) : all.slice(0, KEEP[template]);
  // a bar and a step are named; the others carry their own proof (a number, a picture, a path)
  return cut.map(shape).filter(Boolean).filter((i) => !NAMED.has(template) || i.label !== '');
}

// "6/10", "6 of 10": a run of cells, the first not done one blinking
function cellsOf(text) {
  const m = /^(\d+)\s*(?:\/|of|von)\s*(\d+)$/i.exec(String(text || '').trim());
  if (!m) return null;
  const total = Math.min(KEEP.dots, Math.max(1, Number(m[2]))), done = Math.min(total, Math.round(Number(m[1]) * total / Number(m[2])));
  return Array.from({ length: total }, (_, i) => ({ state: i < done ? 'done' : i === done ? 'active' : 'todo' }));
}

function configure(h) { host = { ...host, ...(h || {}) }; }

/* ---------- what each template needs, with an example that works ---------- */
const NEEDS = {
  progress: ['value (0-1) or items', { key: 'build', template: 'progress', value: 0.4, title: 'Page build', items: [{ label: 'Hero', value: 1 }, { label: 'Footer', value: 0.2 }] }],
  picture: ['image (a workspace path or https link)', { key: 'hero', template: 'picture', image: 'site/hero.png', title: 'Hero section', text: 'First look' }],
  gallery: ['items: pictures', { key: 'looks', template: 'gallery', title: 'Looks tried', items: [{ src: 'a.png', caption: 'Forest' }, { src: 'b.png', caption: 'Mono' }] }],
  stat: ['number (or value)', { key: 'species', template: 'stat', number: '46', title: 'species found', delta: '+3' }],
  bars: ['items: [{label, value 0-1}]', { key: 'parts', template: 'bars', title: 'Parts', items: [{ label: 'Intro', value: 1 }, { label: 'Habitat', value: 0.5 }] }],
  milestone: ['title', { key: 'facts', template: 'milestone', title: 'Facts verified', text: 'Three sources agree.' }],
  finding: ['title or text', { key: 'father', template: 'finding', title: 'The male carries the young', text: 'Only animals where the father gets pregnant.' }],
  steps: ['items: [{text, state: done|active|todo}]', { key: 'plan', template: 'steps', title: 'Plan', items: [{ text: 'Facts', state: 'done' }, { text: 'Build', state: 'active' }, { text: 'Check' }] }],
  files: ['items: workspace paths of finished files', { key: 'out', template: 'files', title: 'Ready', items: ['site/index.html', 'site/facts.md'] }],
  alert: ['title or text', { key: 'blocked', template: 'alert', title: 'Slide 7 is hard to read', text: 'Contrast 3.1:1, needs 4.5:1.' }],
  line: ['items: at least 2 numbers', { key: 'speed', template: 'line', title: 'Seconds per slide', unit: 's', items: [4.2, 3.9, 3.1, 2.6, 2.1] }],
  spark: ['items: at least 2 numbers', { key: 'render', template: 'spark', number: '2.1 s', title: 'per slide', items: [4.2, 3.1, 2.1] }],
  columns: ['items: [{label, value}]', { key: 'week', template: 'columns', title: 'Slides per day', items: [{ label: 'Mon', value: 4 }, { label: 'Tue', value: 7 }, { label: 'Wed', value: 6 }] }],
  donut: ['items: [{label, value}] (shares)', { key: 'mix', template: 'donut', title: 'Where the time went', items: [{ label: 'Research', value: 12 }, { label: 'Build', value: 30 }, { label: 'Check', value: 8 }] }],
  gauge: ['value (0-1) or number "72%"', { key: 'quality', template: 'gauge', value: 0.72, title: 'Quality score' }],
  dots: ['number "6/10"', { key: 'slides', template: 'dots', number: '6/10', title: 'Slides built' }],
  rings: ['items: up to 3 [{label, value 0-1}]', { key: 'goals', template: 'rings', title: 'Goals', items: [{ label: 'Facts', value: 1 }, { label: 'Look', value: 0.6 }, { label: 'Build', value: 0.3 }] }],
  compare: ['items: two [{label, value}] (before, after)', { key: 'speed-up', template: 'compare', title: 'Render time', unit: 's', items: [{ label: 'Before', value: 4.2 }, { label: 'After', value: 1.6 }] }],
  ranking: ['items: [{label, value}]', { key: 'sources', template: 'ranking', title: 'Best sources', items: [{ label: 'NOAA', value: 9 }, { label: 'FishBase', value: 7 }] }],
};
const refuse = (template) => template + ' needs ' + NEEDS[template][0] + '. Example: ' + JSON.stringify(NEEDS[template][1]);

/* ---------- the blocks ---------- */
const EMPTY = () => ({ title: '', text: '', detail: '', tag: '', tone: 'plain', size: 'full', image: '', value: null, number: '', delta: '', unit: '', items: [], from: '' });

// Applies the fields that were given to what the block already holds. Returns { error } or { block }.
function fill(prev, f, template, job) {
  const b = prev ? { ...prev } : { template, ...EMPTY(), size: HALF.has(template) && template !== 'picture' ? 'half' : 'full' };
  b.template = template;
  if (f.title !== undefined) b.title = one(f.title, CUT.title);
  if (f.text !== undefined) b.text = one(f.text, CUT.text);
  if (f.detail !== undefined) b.detail = long(f.detail, CUT.detail);
  if (f.tag !== undefined) b.tag = one(f.tag, CUT.tag);
  if (f.tone !== undefined) b.tone = oneOf(f.tone, TONES, 'plain');
  if (f.size !== undefined) b.size = oneOf(f.size, ['half', 'full'], b.size);
  if (!HALF.has(template)) b.size = 'full';
  if (f.value !== undefined) b.value = unit(f.value);
  if (f.number !== undefined) b.number = one(f.number, CUT.number);
  if (f.delta !== undefined) b.delta = one(f.delta, CUT.delta);
  if (f.unit !== undefined) b.unit = one(f.unit, CUT.unit);
  if (job) return { block: b };
  if (f.image !== undefined) {
    const src = one(f.image, CUT.src);
    b.image = src ? host.image(src) : '';
    if (src && !b.image) return { error: 'The picture "' + src + '" could not be read. Give a path of an image file in the workspace (png, jpg, gif, webp) or an https link.' };
  }
  const list = rawList(f);
  if (list !== undefined) {
    if (template === 'dots') b.items = listOf(list).map(objOf).slice(0, KEEP.dots).map(SHAPE.dots);
    else if (SHAPE[template]) b.items = itemsOf(template, list);
    else b.items = [];
    if (SHAPE[template] && template !== 'dots' && listOf(list).length && !b.items.length) {
      return { error: (template === 'files' ? 'None of those files could be found in the workspace. Give paths of files that exist.' : template === 'gallery' ? 'None of those pictures could be read. Give image files in the workspace or https links.' : refuse(template)) };
    }
  }
  if (template === 'dots' && (f.number !== undefined || list !== undefined || !prev)) {
    const cells = list !== undefined && b.items.length ? b.items : cellsOf(b.number);
    if (cells) b.items = cells;
  }
  // a gauge may be given as "72%"
  if (template === 'gauge' && b.value === null) b.value = unit(b.number);
  return { block: b };
}

// A block must hold what its template draws.
function holds(b) {
  return Boolean({
    progress: () => b.value !== null || b.items.length,
    picture: () => b.image,
    gallery: () => b.items.length,
    stat: () => b.number || b.value !== null,
    bars: () => b.items.length,
    milestone: () => b.title,
    finding: () => b.title || b.text,
    steps: () => b.items.length,
    files: () => b.items.length,
    alert: () => b.title || b.text,
    line: () => b.items.length >= 2,
    spark: () => b.items.length >= 2,
    columns: () => b.items.length,
    donut: () => b.items.some((i) => i.value > 0),
    gauge: () => b.value !== null,
    dots: () => b.items.length,
    rings: () => b.items.length,
    compare: () => b.items.length >= 2,
    ranking: () => b.items.length,
  }[b.template]());
}

/* ---------- live blocks: a block that follows a real output ---------- */
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;
const kindOf = (from) => (BUILTIN.has(from) ? from : IMAGE_EXT.test(from) ? 'image' : /\.json$/i.test(from) ? 'json' : /\.(csv|tsv)$/i.test(from) ? 'csv' : 'text');
const SOURCE_FIELDS = ['title', 'text', 'tag', 'detail', 'tone', 'value', 'number', 'delta', 'unit', ...LIST_KEYS];

function csvFields(text) {
  const rows = String(text).split(/\r?\n/).map((r) => r.trim()).filter(Boolean).map((r) => r.split(/[,;\t]/).map((c) => c.trim()));
  if (!rows.length) return {};
  const nu = (s) => Number(String(s).replace(',', '.'));
  const body = rows.slice(rows[0].length > 1 && !Number.isFinite(nu(rows[0][1])) ? 1 : 0);
  if (!body.length) return {};
  if (body[0].length === 1) return { items: body.map((r) => nu(r[0])).filter(Number.isFinite) };
  return { items: body.map((r) => ({ label: r[0], value: nu(r[1]) })).filter((i) => Number.isFinite(i.value)) };
}
// a log or a note: the last line is the news, and a "6/10", a "72 %" or a number in it is the figure
function textFields(text, template) {
  const lines = String(text).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const last = lines[lines.length - 1] || '';
  const out = {};
  if (['finding', 'milestone', 'alert'].includes(template)) out.text = last.slice(0, CUT.text);
  const r = /(\d+)\s*(?:\/|of)\s*(\d+)/.exec(last), p = /(\d+(?:\.\d+)?)\s*%/.exec(last), n = /-?\d+(?:\.\d+)?/.exec(last);
  if (r) { out.number = r[1] + '/' + r[2]; if (Number(r[2]) > 0) out.value = Number(r[1]) / Number(r[2]); }
  else if (p) { out.number = p[1] + '%'; out.value = Number(p[1]) / 100; }
  else if (n) out.number = n[0];
  return out;
}
function jsonFields(text) {
  let j;
  try { j = JSON.parse(text); } catch (e) { return { error: 'is not valid JSON' }; }
  if (Array.isArray(j)) return { items: j };
  if (j && typeof j === 'object') { const o = {}; for (const k of SOURCE_FIELDS) if (j[k] !== undefined) o[k] = j[k]; return o; }
  return { number: String(j) };
}

// What a block's source holds now: { data } to put in the block, { waiting } while it has nothing yet, { error }.
function load(b) {
  const from = b.from, kind = kindOf(from);
  if (BUILTIN.has(from)) {
    const list = host.source(from, b.by);
    return Array.isArray(list) && list.length ? { data: { items: list } } : { waiting: true };
  }
  const sig = host.stat(from);
  if (sig === null || sig === undefined) return { waiting: true };
  b.fromSig = String(sig);
  if (kind === 'image') return { data: { image: from } };
  const text = host.read(from);
  if (text === null || text === undefined) return { waiting: true };
  if (kind === 'json') { const j = jsonFields(text); return j.error ? { error: from + ' ' + j.error } : { data: j }; }
  if (kind === 'csv') return { data: csvFields(text) };
  return { data: textFields(text, b.template) };
}

// Reads the source into the block. Returns '' when the block now holds what its template needs, else why not.
function follow(b) {
  const got = load(b);
  if (got.error) return got.error;
  if (got.waiting) return 'waiting';
  const made = fill(b, got.data, b.template);
  if (made.error) return made.error;
  if (!holds(made.block)) return refuse(b.template);
  Object.assign(b, made.block);
  return '';
}

function refresh(force) {
  const now = Date.now();
  let changed = false;
  const files = force === true || now - lastFiles >= 1000;
  if (files) lastFiles = now;
  for (const b of [...items.values()]) {
    if (!b.from || b.id === 'job') continue;
    const builtin = BUILTIN.has(b.from);
    if (!builtin && !files) continue;
    if (!builtin) {
      const sig = host.stat(b.from);
      if (sig === null || sig === undefined || String(sig) === b.fromSig) continue;
    }
    const before = JSON.stringify([b.items, b.value, b.number, b.delta, b.text, b.image, b.title]);
    const was = b.pending;
    const copy = { ...b };
    const why = follow(copy);
    if (why === 'waiting') continue;
    if (why) { if (b.fromError !== why) { b.fromError = why; } continue; }
    Object.assign(b, copy, { fromError: '', pending: false });
    if (was || JSON.stringify([b.items, b.value, b.number, b.delta, b.text, b.image, b.title]) !== before) { b.rev++; b.at = Date.now(); changed = true; }
  }
  if (changed) emit();
}

/* ---------- keeping the column small ---------- */
const others = () => [...items.values()].filter((i) => i.id !== 'job');
const gone = (b) => !host.alive(b.by);

// Who may hold how many: the oldest block of an author whose share is full goes first, then (the column is full) the oldest
// block of an author that has finished, then the oldest of all.
function room(by) {
  const cap = by === 'main' ? MAX_LEAD : MAX_MANAGER;
  const all = others().sort((a, b) => a.at - b.at);
  const mine = all.filter((i) => i.by === by);
  if (mine.length >= cap) return mine[0];
  if (all.length >= MAX_ITEMS) return all.find(gone) || all[0];
  return null;
}

// Blocks of authors that have finished are cleared: after 15 minutes, and after 2 while the column is crowded.
function sweep(now) {
  now = now || Date.now();
  let n = 0;
  for (const b of others()) if (gone(b) && now - b.at > OLD_MS) { items.delete(b.id); n++; }
  if (others().length >= CROWDED) {
    for (const b of others().filter((x) => gone(x) && now - x.at > CROWD_OLD_MS).sort((a, c) => a.at - c.at)) {
      if (others().length < CROWDED) break;
      items.delete(b.id); n++;
    }
  }
  if (n) emit();
  return n;
}

function tick() {
  if (!items.size) { clearInterval(timer); timer = null; return; }
  refresh();
  if (++ticks % SWEEP_EVERY === 0) sweep();
}
function ensureTimer() {
  if (timer || !items.size) return;
  timer = setInterval(tick, POLL_MS);
  if (timer.unref) timer.unref();
}

// The templates not on the column yet, the charts first, each with what it needs.
function unused() {
  const used = new Set(others().map((b) => b.template));
  return SUGGEST.filter((t) => !used.has(t)).slice(0, 5).map((t) => t + ' (' + NEEDS[t][0] + ')');
}

// by: 'main' or an agent id; who: how the window names it. f: the tool's arguments.
function post(by, who, f) {
  f = f && typeof f === 'object' ? f : {};
  const slug = slugOf(f.key);
  if (!slug) return { error: 'key is missing: give the topic a short id of one to three words (e.g. "hero-image"). The same key later updates the block.' };
  const id = by === 'main' && slug === 'job' ? 'job' : (by === 'main' ? 'lead' : by) + '/' + slug;
  if (f.drop === true) {
    if (!items.delete(id)) return { error: 'No block "' + slug + '" of yours to remove.' };
    emit();
    return { removed: slug, count: others().length };
  }
  const prev = items.get(id) || null;
  const given = f.template !== undefined && String(f.template).trim() !== '';
  const template = given ? String(f.template).trim().toLowerCase() : prev && prev.template;
  if (!template) return { error: 'template is missing for a new block. One of: ' + TEMPLATES.join(', ') + '.' };
  if (!TEMPLATES.includes(template)) return { error: 'Unknown template "' + one(f.template, 20) + '". One of: ' + TEMPLATES.join(', ') + '.' };
  if (id === 'job' && template !== 'progress') return { error: 'The block "job" is the whole-task donut: it stays a progress block. Post other news under another key.' };
  const inJob = id === 'job';
  // not ten of a kind: a new block of a template that is already on the column twice is asked to be something else
  if (!inJob) {
    const same = others().filter((i) => i.template === template && i.id !== id).length;
    if (same >= SAME_MAX) return { error: 'The column already shows ' + same + ' ' + template + ' blocks. Show this news with another template (not on the column yet: ' + unused().join('; ') + '), or update or drop one of the ' + template + ' blocks.' };
  }
  // a change of template starts a block over
  const base = prev && prev.template === template ? prev : null;
  const fields = inJob ? { title: f.title, text: f.text, detail: f.detail, tag: f.tag } : f;
  const made = fill(base, fields, template, inJob);
  if (made.error) return { error: made.error };
  const b = made.block;
  b.id = id; b.key = slug; b.by = by; b.who = one(who, CUT.who) || (by === 'main' ? 'Lead' : by);
  let waiting = false, bound = '';
  if (!inJob) {
    // a live block: connected to a real output, filled from it now (or when it has something)
    if (f.from !== undefined) b.from = one(f.from, CUT.src);
    if (b.from) {
      bound = kindOf(b.from);
      const why = follow(b);
      if (why === 'waiting') waiting = true;
      else if (why) return { error: 'The source "' + b.from + '" does not fit a ' + template + ' block: ' + why };
    }
    if (!waiting && !holds(b)) return { error: refuse(template) };
    if (waiting && !holds(b)) b.pending = true;
    else b.pending = false;
  }
  let dropped = null;
  if (!prev && !inJob) {
    const out = room(by);
    if (out) { items.delete(out.id); dropped = out.title || out.template; }
  }
  const now = Date.now();
  b.at = now; b.born = prev ? prev.born : now; b.seq = prev ? prev.seq : ++seq; b.rev = (prev ? prev.rev : 0) + 1;
  items.set(id, b);
  ensureTimer();
  emit();
  const count = others().length;
  return {
    key: slug, template, created: !prev, count, cap: MAX_ITEMS, dropped,
    mine: others().filter((i) => i.by === by).map((i) => i.key),
    crowded: count >= CROWDED, bound: bound ? (BUILTIN.has(b.from) ? b.from : 'file') : '', waiting,
  };
}

/* ---------- the whole job ---------- */
// l: { value 0..1, title, text, bars: [{ label, value, state }] } from the swarm, or null when there is no team.
function setLive(l) {
  const next = l ? { value: round(unit(l.value) || 0), title: one(l.title, CUT.title), text: one(l.text, CUT.text), bars: itemsOf('progress', l.bars) } : null;
  if (JSON.stringify(next) === JSON.stringify(live)) return;
  live = next;
  emit();
}

function jobBlock() {
  if (!live) return null;
  const own = items.get('job');
  const all = live.value >= 1;
  return {
    ...EMPTY(), id: 'job', key: 'job', template: 'progress', by: 'main', who: 'Lead', size: 'full',
    title: (own && own.title) || live.title, text: (own && own.text) || live.text, detail: (own && own.detail) || '', tag: (own && own.tag) || 'Whole task',
    tone: all ? 'good' : 'plain', value: live.value, items: live.bars,
    at: own ? own.at : 0, born: 0, seq: 0, rev: own ? own.rev : 0, live: true,
  };
}

/* ---------- reading ---------- */
// The job first, then what needs the user, then the newest. A block that waits for its source is not shown yet.
function list() {
  const rank = (b) => (b.tone === 'warn' || b.template === 'alert' ? 0 : 1);
  const rest = others().filter((b) => !b.pending).sort((a, b) => rank(a) - rank(b) || b.born - a.born);
  const job = jobBlock();
  return (job ? [job] : []).concat(rest).map((b) => ({ ...b, bound: b.from ? (BUILTIN.has(b.from) ? b.from : 'file') : '' }));
}

function reset() {
  items.clear(); live = null; seq = 0;
  clearInterval(timer); timer = null;
  emit();
}

function emit() {
  if (emitT) return;
  emitT = setTimeout(() => { emitT = 0; const l = list(); for (const fn of listeners) { try { fn(l); } catch (e) { /* a listener must not stop the others */ } } }, 60);
  if (emitT.unref) emitT.unref();
}

module.exports = {
  TEMPLATES, TONES, MAX_ITEMS, MAX_LEAD, MAX_MANAGER, SAME_MAX, CROWDED, CUT, NEEDS,
  configure, post, setLive, list, reset,
  // refresh(false): what the swarm asks at every change (files are looked at once a second); refresh(): look at everything now
  refresh: (force) => refresh(force !== false), sweep,
  count: () => others().length,
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};
