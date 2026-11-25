'use strict';

const fs = require('node:fs');
const rust = require('./rust-bridge.cjs');
const { oneLine } = require('./textutil.cjs');

const MAX_TASKS = 20, TICK_MS = 30000, FIRST_TICK_MS = 20000;
let file = null, deps = { run: null, saveChat: null, notify: null, changed: null, now: () => Date.now() }, data = null, timer = null, first = null, running = '', queued = [];

const parseSchedule = (text) => { const r = rust.callSync('knowledge.automations.parse_schedule', { text: String(text || '') }); return r && r.error ? { error: r.error } : { every: r.every || null, daily: r.daily || null, changes: Boolean(r.changes), prompt: r.prompt || '', name: r.name || '' }; };
const whenOf = (t) => rust.callSync('knowledge.automations.when_of', { task: t });
const nextRun = (t) => rust.callSync('knowledge.automations.next_run_of', { task: t });
const isDue = (t, now) => Boolean(t.enabled) && now >= nextRun(t);
const load = () => (data ||= rust.callSync('knowledge.automations.load', { file: file || '', nowMs: deps.now() }));
const persist = () => { if (file) rust.callSync('knowledge.automations.save', { file, data }); };
const changed = () => { if (deps.changed) try { deps.changed(list()); } catch (e) {} };
const view = (t) => rust.callSync('knowledge.automations.view_task', { task: t, running, queued });
const list = () => load().tasks.map(view);

function configure(options) { file = options && options.file ? options.file : null; deps = { run: null, saveChat: null, notify: null, changed: null, now: () => Date.now(), ...(options || {}) }; data = null; running = ''; queued = []; }

function create(spec) {
  const d = load(), p = parseSchedule(spec && spec.text); if (p.error) return { error: p.error };
  const folder = spec && typeof spec.folder === 'string' ? spec.folder : '';
  let ok = false; try { ok = Boolean(folder) && fs.statSync(folder).isDirectory(); } catch (e) {}
  if (!ok) return { error: 'Open a project folder first: the task runs in it.' };
  if (d.tasks.length >= MAX_TASKS) return { error: `There are ${MAX_TASKS} tasks already. Remove one first.` };
  const task = rust.callSync('knowledge.automations.clean_task', {
    nowMs: deps.now(), task: { id: 'a' + deps.now().toString(36) + Math.random().toString(36).slice(2, 6), name: p.name, prompt: p.prompt, folder, model: spec && spec.model, effort: spec && spec.effort, changes: p.changes, every: p.every, daily: p.daily, enabled: true, since: deps.now(), lastRun: null },
  });
  if (!task) return { error: 'Choose a model first: the task runs on the one you have selected.' };
  d.tasks.push(task); persist(); changed();
  return { ok: true, task: view(task) };
}

function setEnabled(id, on) {
  const t = load().tasks.find((x) => x.id === id); if (!t) return { error: 'No such task.' };
  if (on === true && !t.enabled) t.since = deps.now();
  t.enabled = on === true; persist(); changed(); return { ok: true };
}
function remove(id) {
  const d = load(), n = d.tasks.length;
  d.tasks = d.tasks.filter((x) => x.id !== id); queued = queued.filter((x) => x !== id);
  if (d.tasks.length === n) return { error: 'No such task.' };
  persist(); changed(); return { ok: true };
}
function setSettings(patch) {
  const s = load().settings;
  for (const k of ['background', 'login', 'told']) if (patch && typeof patch[k] === 'boolean') s[k] = patch[k];
  persist(); changed(); return { ...s };
}

async function runTask(t) {
  running = t.id; changed();
  const began = deps.now(); let out;
  try { out = deps.run ? await deps.run({ task: { ...t } }) : { ok: false, error: 'Nothing to run it with.' }; } catch (e) { out = { ok: false, error: (e && e.message) || 'The run failed.' }; }
  running = '';
  if (out && out.busy) { changed(); return false; }
  const at = deps.now(), text = out && out.ok ? String(out.text || '').trim() : '';
  let chatId = '';
  if ((text || (out && out.error)) && deps.saveChat) try { chatId = deps.saveChat({ task: { ...t }, text: text || ('The run did not finish: ' + String(out.error || 'no answer')), at }) || ''; } catch (e) {}
  t.lastRun = { at, ok: Boolean(out && out.ok), chatId, summary: oneLine(out && out.ok ? text : (out && out.error) || 'No answer.', 300), ms: at - began };
  persist(); changed();
  if (deps.notify) try { deps.notify({ ...t }, t.lastRun); } catch (e) {}
  return true;
}

async function tick() {
  if (running) return;
  const t = rust.callSync('knowledge.automations.pick_due', { data: load(), queued, nowMs: deps.now() });
  if (!t) return;
  queued = queued.filter((q) => q !== t.id);
  const live = load().tasks.find((x) => x.id === t.id);
  if (live) await runTask(live);
}

function runNow(id) {
  const t = load().tasks.find((x) => x.id === id);
  if (!t) return { error: 'No such task.' };
  if (running === id) return { error: 'It is running now.' };
  if (!queued.includes(id)) queued.push(id);
  changed(); tick().catch(() => {}); return { ok: true };
}
const stop = () => { clearInterval(timer); clearTimeout(first); timer = first = null; };
function start() { stop(); timer = setInterval(() => { tick().catch(() => {}); }, TICK_MS); first = setTimeout(() => { tick().catch(() => {}); }, FIRST_TICK_MS); if (timer.unref) timer.unref(); if (first.unref) first.unref(); }

module.exports = { configure, parseSchedule, nextRun, isDue, list, create, setEnabled, remove, runNow, tick, start, stop, activeCount: () => load().tasks.filter((t) => t.enabled).length, getSettings: () => ({ ...load().settings }), setSettings, whenOf, MAX_TASKS };
