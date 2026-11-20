'use strict';
require('./tmpclean.cjs');                       // removes the temp folders this test makes when it ends

// Automations (app/automations.cjs): the grammar of /schedule, when a task is due, the list on disk, and the runner with a clock and a run that the test hands in.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const au = require('../app/automations.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-auto-'));
const folder = path.join(dir, 'project'); fs.mkdirSync(folder);
const file = path.join(dir, 'automations.json');
const MODEL = { group: 'api', provider: 'mockA', id: 'm-1', name: 'M one' };
let clock = new Date(2026, 10, 20, 8, 0, 0).getTime();          // 20 Nov 2026, 08:00 local
const HOUR = 3600000, MIN = 60000;
const setup = (extra) => { au.configure({ file, now: () => clock, ...(extra || {}) }); };
const make = (text, extra) => au.create({ text, model: MODEL, effort: 'high', folder, ...(extra || {}) });

test('the grammar of /schedule: periods, times of day, the flag, and what is refused', () => {
  const p = (t) => au.parseSchedule(t);
  assert.deepEqual([p('every 2h check the tests').every, p('every 2h check the tests').prompt, p('every 2h check the tests').changes], [{ minutes: 120 }, 'check the tests', false]);
  assert.deepEqual(p('every 45 min look at the logs').every, { minutes: 45 });
  assert.deepEqual(p('every 1 day summarise').every, { minutes: 1440 });
  assert.deepEqual(p('every 1.5h x').every, { minutes: 90 });
  assert.deepEqual(p('hourly poll the build').every, { minutes: 60 });
  assert.deepEqual(p('daily 9:05 report').daily, { at: '09:05' });
  assert.deepEqual(p('daily at 17:30 report').daily, { at: '17:30' });
  const c = p('--changes daily 09:00 update the changelog');
  assert.deepEqual([c.changes, c.daily, c.prompt], [true, { at: '09:00' }, 'update the changelog']);
  assert.equal(p('--changes --write every 1h x').changes, true);
  assert.match(p('every 2 minutes x').error, /Not more often than every 5 minutes/);
  assert.match(p('every 90d x').error, /30 days/);
  assert.match(p('daily 25:00 x').error, /not a time of day/);
  assert.match(p('daily 09:61 x').error, /not a time of day/);
  assert.match(p('check the tests').error, /\/schedule every 2h/);
  assert.match(p('every 2h').error, /What should it do/);
  assert.match(p('').error, /\/schedule every 2h/);
  assert.equal(p('every 1h ' + 'x'.repeat(9000)).prompt.length, 4000);
  assert.equal(p('every 1h ' + 'word '.repeat(40)).name.length <= 48, true);
});

test('when a task is due: a period after the last run or after it was made, or the next time of day', () => {
  setup();
  const t = make('every 2h check').task;
  assert.ok(t && t.id);
  const raw = () => JSON.parse(fs.readFileSync(file, 'utf8')).tasks[0];
  assert.equal(au.nextRun(raw()), clock + 2 * HOUR, 'not yet run: two hours after it was made');
  assert.equal(au.isDue(raw(), clock + 2 * HOUR - 1), false);
  assert.equal(au.isDue(raw(), clock + 2 * HOUR), true);
  const ran = { ...raw(), lastRun: { at: clock + 3 * HOUR } };
  assert.equal(au.nextRun(ran), clock + 5 * HOUR, 'after a run: two hours after that run');
  assert.equal(au.isDue({ ...raw(), enabled: false }, clock + 99 * HOUR), false, 'switched off: never');
  // time of day
  const daily = { since: clock, daily: { at: '09:00' }, enabled: true, lastRun: null };
  assert.equal(new Date(au.nextRun(daily)).getHours() + ':' + new Date(au.nextRun(daily)).getDate(), '9:20', 'made at 08:00: today at 09:00');
  const late = { since: new Date(2026, 10, 20, 10, 0).getTime(), daily: { at: '09:00' }, enabled: true, lastRun: null };
  assert.equal(new Date(au.nextRun(late)).getDate(), 21, 'made after 09:00: tomorrow at 09:00');
  const ranDaily = { since: clock, daily: { at: '09:00' }, enabled: true, lastRun: { at: new Date(2026, 10, 20, 9, 0, 5).getTime() } };
  assert.equal(new Date(au.nextRun(ranDaily)).getDate(), 21, 'ran at 09:00:05: the next is tomorrow, not again today');
});

test('making a task: the model and an existing folder are needed; the list is kept on disk; limits', () => {
  fs.rmSync(file, { force: true });
  setup();
  assert.match(au.create({ text: 'every 2h x', model: null, folder }).error, /Choose a model/);
  assert.match(au.create({ text: 'every 2h x', model: MODEL, folder: path.join(dir, 'nope') }).error, /project folder/);
  assert.match(au.create({ text: 'nonsense', model: MODEL, folder }).error, /\/schedule/);
  const r = make('--changes every 6h tidy the docs');
  assert.equal(r.ok, true);
  assert.deepEqual([r.task.when, r.task.changes, r.task.enabled, r.task.model, r.task.folder], ['every 6 h', true, true, 'M one', folder]);
  // a new run of the program reads it back
  setup();
  assert.equal(au.list().length, 1);
  assert.equal(au.list()[0].name, 'tidy the docs');
  assert.equal(au.activeCount(), 1);
  assert.equal(au.whenOf({ every: { minutes: 1440 } }), 'every 1 d');
  assert.equal(au.whenOf({ every: { minutes: 45 } }), 'every 45 min');
  assert.equal(au.whenOf({ daily: { at: '07:15' } }), 'daily 07:15');
  // the limit
  setup();
  fs.rmSync(file);
  setup();
  for (let i = 0; i < au.MAX_TASKS; i++) assert.equal(make('every 1d task ' + i).ok, true);
  assert.match(make('every 1d one too many').error, /Remove one first/);
  fs.rmSync(file);
});

test('a damaged or foreign file is an empty list, and bad records are dropped', () => {
  fs.writeFileSync(file, '{ not json');
  setup();
  assert.deepEqual(au.list(), []);
  fs.writeFileSync(file, JSON.stringify({ tasks: [{ id: 'good1', prompt: 'x', folder, model: MODEL, every: { minutes: 60 } }, { id: '../bad', prompt: 'x', folder, model: MODEL, every: { minutes: 60 } }, { id: 'nomodel', prompt: 'x', folder, every: { minutes: 60 } }, { id: 'noschedule', prompt: 'x', folder, model: MODEL }, { id: 'tooOften', prompt: 'x', folder, model: MODEL, every: { minutes: 1 } }], settings: { background: 'yes' } }));
  setup();
  assert.deepEqual(au.list().map((t) => t.id), ['good1']);
  assert.deepEqual(au.getSettings(), { background: true, login: false, told: false });
  fs.rmSync(file);
});

test('switching, removing, and the settings', () => {
  setup();
  const id = make('every 1h x').task.id;
  assert.equal(au.setEnabled(id, false).ok, true);
  assert.equal(au.activeCount(), 0);
  assert.equal(au.list()[0].next, 0, 'a task that is off has no next run');
  clock += 10 * HOUR;
  au.setEnabled(id, true);
  assert.equal(au.list()[0].next, clock + HOUR, 'switched on again: counted from now, no runs owed for the time it was off');
  assert.match(au.setEnabled('nope', true).error, /No such task/);
  assert.deepEqual(au.setSettings({ background: false, login: true, junk: 1, told: 'x' }), { background: false, login: true, told: false });
  setup();
  assert.deepEqual(au.getSettings(), { background: false, login: true, told: false }, 'kept on disk');
  assert.equal(au.remove(id).ok, true);
  assert.match(au.remove(id).error, /No such task/);
  fs.rmSync(file);
});

test('the runner: what is due runs once, one at a time, the answer is filed, and the result is written down', async () => {
  const runs = [], saved = [], notified = [];
  setup({
    run: async ({ task }) => { runs.push(task.id); await new Promise((r) => setTimeout(r, 30)); return { ok: true, text: 'All is well in ' + path.basename(task.folder) }; },
    saveChat: ({ task, text }) => { saved.push([task.name, text]); return 'auto-' + task.id; },
    notify: (task, last) => notified.push([task.name, last.ok]),
  });
  const a = make('every 1h look at the build').task, b = make('every 2h look at the logs').task;
  await au.tick();
  assert.deepEqual(runs, [], 'nothing is due yet');
  clock += 3 * HOUR;
  const both = Promise.all([au.tick(), au.tick()]);              // two ticks at once: one run at a time
  await both;
  assert.equal(runs.length, 1, 'one run at a time');
  assert.equal(runs[0], a.id, 'the one that was due longest ago first');
  await au.tick();
  assert.deepEqual(runs, [a.id, b.id]);
  assert.deepEqual(saved.map((x) => x[1]), ['All is well in project', 'All is well in project']);
  const l = au.list().find((t) => t.id === a.id);
  assert.deepEqual([l.lastRun.ok, l.lastRun.chatId, l.lastRun.summary, l.next], [true, 'auto-' + a.id, 'All is well in project', clock + HOUR]);
  assert.deepEqual(notified.map((x) => x[1]), [true, true]);
  await au.tick();
  assert.equal(runs.length, 2, 'both ran once: not again before they are due');
  // a task that was due for days runs once, not once for every missed period
  clock += 100 * HOUR;
  await au.tick(); await au.tick(); await au.tick();
  assert.equal(runs.length, 4, 'each of the two ran once more');
  fs.rmSync(file);
});

test('a run that fails is written down as failed and tried again at the next time; one that finds the program busy is not counted', async () => {
  let mode = 'fail';
  const saved = [];
  setup({
    run: async () => (mode === 'fail' ? { ok: false, error: 'The provider is at its limit.' } : mode === 'busy' ? { ok: false, busy: true } : { ok: true, text: 'fine' }),
    saveChat: ({ text }) => { saved.push(text); return 'c1'; },
  });
  const t = make('every 1h poll').task;
  clock += 2 * HOUR;
  await au.tick();
  let l = au.list()[0];
  assert.deepEqual([l.lastRun.ok, l.lastRun.summary, l.next], [false, 'The provider is at its limit.', clock + HOUR]);
  assert.match(saved[0], /did not finish: The provider is at its limit/, 'the failure is in History too');
  clock += 2 * HOUR;
  mode = 'busy';
  await au.tick();
  assert.equal(au.list()[0].lastRun.at, l.lastRun.at, 'busy: the last run is as it was');
  assert.equal(au.list()[0].next < clock, true, 'and the task is still due: the next tick tries again');
  mode = 'ok';
  await au.tick();
  assert.equal(au.list()[0].lastRun.ok, true);
  fs.rmSync(file);
});

test('run now: queued, started at once, and not twice while it runs', async () => {
  const runs = [];
  let release = null;
  setup({ run: ({ task }) => new Promise((resolve) => { runs.push(task.id); release = () => resolve({ ok: true, text: 'done' }); }), saveChat: () => 'c' });
  const t = make('every 1d something').task;
  assert.equal(au.runNow(t.id).ok, true);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(runs, [t.id], 'it did not wait for its time');
  assert.equal(au.list()[0].running, true);
  assert.match(au.runNow(t.id).error, /running now/);
  release();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(au.list()[0].running, false);
  assert.equal(au.list()[0].lastRun.ok, true);
  assert.match(au.runNow('nope').error, /No such task/);
  fs.rmSync(file);
});

test('a run that throws is a failed run, and the changes are announced to the windows', async () => {
  const seen = [];
  setup({ run: async () => { throw new Error('boom'); }, saveChat: () => '', changed: (l) => seen.push(l.length) });
  make('every 1h x');
  clock += 2 * HOUR;
  await au.tick();
  assert.deepEqual([au.list()[0].lastRun.ok, au.list()[0].lastRun.summary], [false, 'boom']);
  assert.ok(seen.length >= 3, 'created, started, finished: ' + seen.length);
  fs.rmSync(file);
});

test('cleanup', () => { au.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
