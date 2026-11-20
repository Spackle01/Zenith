'use strict';

// Automations: a prompt that Zenith runs by itself, on a schedule, in a project folder, and files the answer in History.
//
//   /schedule every 2h check whether the tests still pass         read-only: the agent can look, not change anything
//   /schedule --changes daily 09:00 update the changelog          may change files and run commands, with no one there to ask
//
// What keeps this safe to leave alone:
//   - a run is read-only unless the task was made with --changes (the user chose that in so many words, and the list says it next to the task);
//   - one run at a time, and never while the user has a chat going: the agents of a run and of a chat share the program, so a run waits for the chat to end
//     (and a message sent while a run is going is answered with that, not mixed in);
//   - the program stays in the background after the window is closed only while at least one task is switched on, with an icon in the notification area
//     that opens it and quits it (Settings > Automations has the switch, and one for starting with Windows);
//   - a task that was due while Zenith was closed runs once when it is open again, not once for every time it missed.
//
// This module is the schedule and the list. How a run is done (the chat pipeline, in the task's folder) and where the answer goes are handed in by main.cjs.

const fs = require('node:fs');
const path = require('node:path');
const { writeJson } = require('./fsutil.cjs');
const { oneLine } = require('./textutil.cjs');

const MAX_TASKS = 20;
const MIN_MINUTES = 5;
const MAX_MINUTES = 30 * 24 * 60;
const TICK_MS = 30000;
const FIRST_TICK_MS = 20000;               // not while the window and the plugins are still starting
const MAX_PROMPT = 4000;
const SYNTAX = 'Write /schedule every 2h <what to do>, or /schedule daily 09:00 <what to do>. Add --changes first to let it change files.';

let file = null;
let deps = { run: null, saveChat: null, notify: null, changed: null, now: () => Date.now() };
let data = null;
let timer = null, first = null, running = '', queued = [];

const pad = (n) => String(n).padStart(2, '0');
const blank = () => ({ version: 1, settings: { background: true, login: false, told: false }, tasks: [] });

function configure(options) {
  file = options && options.file ? options.file : null;
  deps = { run: null, saveChat: null, notify: null, changed: null, now: () => Date.now(), ...(options || {}) };
  data = null; running = ''; queued = [];
}

/* ---------- the schedule ---------- */
// "every 2h", "every 45 min", "every 1d", "hourly", "daily 09:00", after the flag --changes, then what to do.
function parseSchedule(text) {
  let rest = String(text || '').trim();
  let changes = false, m;
  while ((m = /^--(changes|write)\b\s*/i.exec(rest))) { changes = true; rest = rest.slice(m[0].length); }
  let every = null, daily = null;
  if ((m = /^every\s+(\d+(?:\.\d+)?)\s*(m|min|mins|minutes?|h|hr|hrs|hours?|d|days?)\b\s*/i.exec(rest))) {
    const unit = m[2].toLowerCase()[0];
    const minutes = Math.round(Number(m[1]) * (unit === 'd' ? 1440 : unit === 'h' ? 60 : 1));
    if (!(minutes >= MIN_MINUTES)) return { error: 'Not more often than every ' + MIN_MINUTES + ' minutes.' };
    if (minutes > MAX_MINUTES) return { error: 'Not less often than every 30 days.' };
    every = { minutes };
  } else if ((m = /^hourly\b\s*/i.exec(rest))) {
    every = { minutes: 60 };
  } else if ((m = /^daily(?:\s+at)?\s+(\d{1,2}):(\d{2})\b\s*/i.exec(rest))) {
    const h = Number(m[1]), min = Number(m[2]);
    if (h > 23 || min > 59) return { error: 'That is not a time of day: write it as 09:00.' };
    daily = { at: pad(h) + ':' + pad(min) };
  } else {
    return { error: SYNTAX };
  }
  const prompt = rest.slice(m[0].length).trim();
  if (!prompt) return { error: 'What should it do? ' + SYNTAX };
  return { every, daily, changes, prompt: prompt.slice(0, MAX_PROMPT), name: oneLine(prompt, 48) };
}

const whenOf = (t) => (t.daily ? 'daily ' + t.daily.at : t.every.minutes % 1440 === 0 ? 'every ' + t.every.minutes / 1440 + ' d' : t.every.minutes % 60 === 0 ? 'every ' + t.every.minutes / 60 + ' h' : 'every ' + t.every.minutes + ' min');

// When the task is next due: a period after its last run or after it was made or switched on (whichever is later), or the next time of day after that.
function nextRun(t) {
  const base = Math.max(t.lastRun && t.lastRun.at ? t.lastRun.at : 0, t.since);
  if (t.daily) {
    const [h, m] = t.daily.at.split(':').map(Number);
    const d = new Date(base);
    d.setHours(h, m, 0, 0);
    if (d.getTime() <= base) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  return base + t.every.minutes * 60000;
}
const isDue = (t, now) => t.enabled && now >= nextRun(t);

/* ---------- the list, on disk ---------- */
const isModel = (m) => m && typeof m === 'object' && typeof m.provider === 'string' && typeof m.id === 'string' && m.provider.length < 80 && m.id.length < 160;
function cleanTask(t) {
  if (!t || typeof t !== 'object' || typeof t.id !== 'string' || !/^[\w-]{1,40}$/.test(t.id) || typeof t.prompt !== 'string' || !t.prompt.trim() || typeof t.folder !== 'string' || !isModel(t.model)) return null;
  const every = t.every && Number(t.every.minutes) >= MIN_MINUTES ? { minutes: Math.min(MAX_MINUTES, Math.round(Number(t.every.minutes))) } : null;
  const daily = t.daily && /^\d{2}:\d{2}$/.test(String(t.daily.at)) ? { at: t.daily.at } : null;
  if (!every && !daily) return null;
  const last = t.lastRun && typeof t.lastRun === 'object' && Number(t.lastRun.at) > 0
    ? { at: Number(t.lastRun.at), ok: Boolean(t.lastRun.ok), chatId: /^[\w-]{1,64}$/.test(String(t.lastRun.chatId || '')) ? String(t.lastRun.chatId) : '', summary: oneLine(t.lastRun.summary, 300), ms: Math.max(0, Number(t.lastRun.ms) || 0) } : null;
  return {
    id: t.id, name: oneLine(t.name || t.prompt, 48), prompt: t.prompt.slice(0, MAX_PROMPT), folder: t.folder, model: { group: String(t.model.group || ''), provider: t.model.provider, id: t.model.id, name: String(t.model.name || t.model.id) },
    effort: typeof t.effort === 'string' ? t.effort.slice(0, 20) : '', changes: t.changes === true, every, daily: every ? null : daily, enabled: t.enabled !== false, since: Number(t.since) || Number(t.createdAt) || deps.now(), lastRun: last,
  };
}
function load() {
  if (data) return data;
  data = blank();
  if (!file) return data;
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (j && typeof j === 'object') {
      const s = j.settings || {};
      data.settings = { background: s.background !== false, login: s.login === true, told: s.told === true };
      data.tasks = (Array.isArray(j.tasks) ? j.tasks : []).map(cleanTask).filter(Boolean).slice(0, MAX_TASKS);
    }
  } catch (e) { /* none yet, or unreadable: an empty list */ }
  return data;
}
function persist() {
  if (!file) return;
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); writeJson(file, data); } catch (e) { /* the list is kept for this run */ }
}
const changed = () => { if (deps.changed) { try { deps.changed(list()); } catch (e) { /* a window that is gone */ } } };

// What the windows are shown of a task.
const view = (t) => ({
  id: t.id, name: t.name, prompt: t.prompt, folder: t.folder, when: whenOf(t), changes: t.changes, enabled: t.enabled, next: t.enabled ? nextRun(t) : 0, running: running === t.id, queued: queued.includes(t.id),
  lastRun: t.lastRun, model: t.model.name,
});
function list() { return load().tasks.map(view); }

/* ---------- making, switching, removing ---------- */
// spec: { text: what /schedule was given, model, effort, folder }
function create(spec) {
  const d = load();
  const p = parseSchedule(spec && spec.text);
  if (p.error) return { error: p.error };
  if (!isModel(spec.model)) return { error: 'Choose a model first: the task runs on the one you have selected.' };
  const folder = spec && typeof spec.folder === 'string' ? spec.folder : '';
  let ok = false;
  try { ok = Boolean(folder) && fs.statSync(folder).isDirectory(); } catch (e) { ok = false; }
  if (!ok) return { error: 'Open a project folder first: the task runs in it.' };
  if (d.tasks.length >= MAX_TASKS) return { error: 'There are ' + MAX_TASKS + ' tasks already. Remove one first.' };
  const task = cleanTask({
    id: 'a' + deps.now().toString(36) + Math.random().toString(36).slice(2, 6), name: p.name, prompt: p.prompt, folder, model: spec.model, effort: spec.effort,
    changes: p.changes, every: p.every, daily: p.daily, enabled: true, since: deps.now(), lastRun: null,
  });
  d.tasks.push(task);
  persist(); changed();
  return { ok: true, task: view(task) };
}
function setEnabled(id, on) {
  const t = load().tasks.find((x) => x.id === id);
  if (!t) return { error: 'No such task.' };
  // switched on again after a time: it does not owe the runs it missed meanwhile, the count starts now
  if (on === true && !t.enabled) t.since = deps.now();
  t.enabled = on === true;
  persist(); changed();
  return { ok: true };
}
function remove(id) {
  const d = load();
  const n = d.tasks.length;
  d.tasks = d.tasks.filter((x) => x.id !== id);
  queued = queued.filter((x) => x !== id);
  if (d.tasks.length === n) return { error: 'No such task.' };
  persist(); changed();
  return { ok: true };
}
const activeCount = () => load().tasks.filter((t) => t.enabled).length;

function getSettings() { return { ...load().settings }; }
function setSettings(patch) {
  const s = load().settings;
  for (const k of ['background', 'login', 'told']) if (patch && typeof patch[k] === 'boolean') s[k] = patch[k];
  persist(); changed();
  return { ...s };
}

/* ---------- running ---------- */
async function runTask(t) {
  running = t.id; changed();
  const began = deps.now();
  let out;
  try { out = deps.run ? await deps.run({ task: { ...t } }) : { ok: false, error: 'Nothing to run it with.' }; } catch (e) { out = { ok: false, error: (e && e.message) || 'The run failed.' }; }
  running = '';
  if (out && out.busy) { changed(); return false; }            // the program is in use (a chat): the next tick tries again
  const at = deps.now();
  const text = out && out.ok ? String(out.text || '').trim() : '';
  let chatId = '';
  if ((text || (out && out.error)) && deps.saveChat) {
    try { chatId = deps.saveChat({ task: { ...t }, text: text || ('The run did not finish: ' + String(out.error || 'no answer')), at }) || ''; } catch (e) { chatId = ''; }
  }
  t.lastRun = { at, ok: Boolean(out && out.ok), chatId, summary: oneLine(out && out.ok ? text : (out && out.error) || 'No answer.', 300), ms: at - began };
  persist(); changed();
  if (deps.notify) { try { deps.notify({ ...t }, t.lastRun); } catch (e) { /* a notification is nice to have */ } }
  return true;
}
// Runs what is due, or what the user asked to run now, one at a time.
async function tick() {
  if (running) return;
  const d = load();
  const now = deps.now();
  let t = null;
  while (queued.length && !t) t = d.tasks.find((x) => x.id === queued.shift()) || null;
  if (!t) t = d.tasks.filter((x) => isDue(x, now)).sort((a, b) => nextRun(a) - nextRun(b))[0] || null;
  if (t) await runTask(t);
}
function runNow(id) {
  const t = load().tasks.find((x) => x.id === id);
  if (!t) return { error: 'No such task.' };
  if (running === id) return { error: 'It is running now.' };
  if (!queued.includes(id)) queued.push(id);
  changed();
  tick().catch(() => {});
  return { ok: true };
}

function start() {
  stop();
  timer = setInterval(() => { tick().catch(() => {}); }, TICK_MS);
  first = setTimeout(() => { tick().catch(() => {}); }, FIRST_TICK_MS);
  if (timer.unref) timer.unref();
  if (first.unref) first.unref();
}
function stop() { clearInterval(timer); clearTimeout(first); timer = first = null; }

module.exports = { configure, parseSchedule, nextRun, isDue, list, create, setEnabled, remove, runNow, tick, start, stop, activeCount, getSettings, setSettings, whenOf, MAX_TASKS };
