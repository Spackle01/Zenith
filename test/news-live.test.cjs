'use strict';
// The news column's rules about variety, live blocks and keeping small: no more than two blocks of one template, a block
// connected to a real output that follows it, and a column that clears what is old.
// Run with: node --test test/news-live.test.cjs

const test = require('node:test');
const assert = require('node:assert/strict');
const news = require('../app/news.cjs');

const files = {};
const fresh = () => {
  news.reset();
  for (const k of Object.keys(files)) delete files[k];
  news.configure({
    image: (s) => (/missing/.test(s) ? '' : 'img:' + s + ':' + (files[s] ? files[s].sig : '')),
    file: (p) => (/missing/.test(p) ? null : { path: p, name: p.split('/').pop() }),
    alive: () => true, source: () => null,
    stat: (p) => (files[p] ? files[p].sig : null), read: (p) => (files[p] ? files[p].text : null),
  });
};
const at = (text, sig) => ({ text, sig: String(sig) });
const EX = () => Object.values(news.NEEDS).map((x) => x[1]);
const MIX = [
  (t) => ({ template: 'finding', title: t }), (t) => ({ template: 'milestone', title: t }), (t) => ({ template: 'stat', number: '1', title: t }),
  (t) => ({ template: 'gauge', value: 0.5, title: t }), (t) => ({ template: 'dots', number: '1/3', title: t }), (t) => ({ template: 'alert', title: t }),
];
const mix = (i, key, title) => ({ key, ...MIX[i % MIX.length](title) });
const get = (key) => news.list().find((b) => b.key === key);

/* ---------- a template of its own, for every block ---------- */
test('no more than two blocks of one template: the third is asked to be something else, and told what is unused', () => {
  fresh();
  assert.ok(!news.post('m1', 'One', { key: 'a', template: 'finding', title: '1' }).error);
  assert.ok(!news.post('m2', 'Two', { key: 'b', template: 'finding', title: '2' }).error);
  const r = news.post('m3', 'Three', { key: 'c', template: 'finding', title: '3' });
  assert.match(r.error, /^The column already shows 2 finding blocks\. Show this news with another template \(not on the column yet: line \(items: at least 2 numbers\); columns \(items: \[\{label, value\}\]\)/);
  assert.ok(!news.post('m1', 'One', { key: 'a', title: '1 again' }).error, 'an update is not a new block');
  assert.ok(!news.post('m1', 'One', { key: 'a', template: 'milestone', title: 'turned' }).error, 'a block that turns into another template frees its old one');
  assert.ok(!news.post('m3', 'Three', { key: 'c', template: 'finding', title: '3' }).error);
  assert.equal(news.SAME_MAX, 2);
});

/* ---------- live blocks ---------- */
test('a block connected to a JSON file shows it, follows it when it changes, and stops when it is dropped', () => {
  fresh();
  files['out/q.json'] = at('{"value":0.4,"title":"Quality"}', 1);
  const r = news.post('m1', 'One', { key: 'q', template: 'gauge', from: 'out/q.json' });
  assert.equal(r.bound, 'file');
  assert.equal(r.waiting, false);
  assert.equal(get('q').value, 0.4);
  assert.equal(get('q').title, 'Quality');
  assert.equal(get('q').bound, 'file');
  const rev = get('q').rev;
  files['out/q.json'] = at('{"value":0.8}', 2);
  news.refresh();
  assert.equal(get('q').value, 0.8);
  assert.ok(get('q').rev > rev);
  const rev2 = get('q').rev;
  news.refresh();
  assert.equal(get('q').rev, rev2, 'a file that did not change changes nothing');
  files['out/q.json'] = at('{"oops', 3);
  news.refresh();
  assert.equal(get('q').value, 0.8, 'an unreadable change keeps what the block had');
  news.post('m1', 'One', { key: 'q', drop: true });
  files['out/q.json'] = at('{"value":1}', 4);
  news.refresh();
  assert.equal(news.list().length, 0);
});

test('a CSV becomes the entries of a chart, a log its last line, an image a live picture', () => {
  fresh();
  files['out/speed.csv'] = at('slide,seconds\n1,4.2\n2,3.1\n3,2.4\n', 1);
  news.post('m1', 'One', { key: 'l', template: 'line', unit: 's', from: 'out/speed.csv' });
  assert.deepEqual(get('l').items.map((i) => [i.label, i.value]), [['1', 4.2], ['2', 3.1], ['3', 2.4]]);
  files['out/speed.csv'] = at('slide,seconds\n1,4.2\n2,3.1\n3,2.4\n4,1.9\n', 2);
  news.refresh();
  assert.equal(get('l').items.length, 4);
  files['out/nums.csv'] = at('5\n7\n6\n', 1);
  news.post('m2', 'Two', { key: 'c', template: 'columns', from: 'out/nums.csv' });
  assert.deepEqual(get('c').items.map((i) => i.value), [5, 7, 6]);
  files['out/run.log'] = at('starting\nslides built 6/10\n', 1);
  news.post('m3', 'Three', { key: 'd', template: 'dots', from: 'out/run.log' });
  assert.equal(get('d').items.filter((i) => i.state === 'done').length, 6);
  files['out/run.log'] = at('starting\nslides built 7/10\n', 2);
  news.refresh();
  assert.equal(get('d').items.filter((i) => i.state === 'done').length, 7);
  files['out/cov.txt'] = at('coverage 72 %\n', 1);
  news.post('m4', 'Four', { key: 'g', template: 'gauge', from: 'out/cov.txt' });
  assert.equal(get('g').value, 0.72);
  files['out/last.log'] = at('build ok\nDeploy failed: missing key\n', 1);
  news.post('m5', 'Five', { key: 'a', template: 'alert', title: 'Build', from: 'out/last.log' });
  assert.equal(get('a').text, 'Deploy failed: missing key');
  files['out/shot.png'] = at('', 1);
  news.post('m6', 'Six', { key: 'p', template: 'picture', from: 'out/shot.png' });
  assert.equal(get('p').image, 'img:out/shot.png:1');
  files['out/shot.png'] = at('', 2);
  news.refresh();
  assert.equal(get('p').image, 'img:out/shot.png:2');
});

test('a block whose file is not there yet appears when it is; a file that does not fit the template is refused', () => {
  fresh();
  const r = news.post('m1', 'One', { key: 'w', template: 'gauge', from: 'out/later.json' });
  assert.equal(r.waiting, true);
  assert.equal(news.list().length, 0, 'nothing is shown while there is nothing to show');
  assert.equal(news.count(), 1);
  files['out/later.json'] = at('{"value":0.3}', 1);
  news.refresh();
  assert.equal(news.list().length, 1);
  assert.equal(news.list()[0].value, 0.3);
  files['out/bad.json'] = at('{"value":3}', 1);
  assert.match(news.post('m2', 'Two', { key: 'x', template: 'columns', from: 'out/bad.json' }).error, /^The source "out\/bad\.json" does not fit a columns block: columns needs items/);
  files['out/broken.json'] = at('nope', 1);
  assert.match(news.post('m2', 'Two', { key: 'y', template: 'gauge', from: 'out/broken.json' }).error, /is not valid JSON/);
});

test('"workers" and "files" follow the agents: the entries come from the host and are checked again as they change', () => {
  fresh();
  let workers = [{ label: 'Sources', value: 0.2, state: 'working' }, { label: 'Numbers', value: 0, state: 'queued' }];
  let made = [];
  news.configure({ source: (kind, by) => (kind === 'workers' ? (by === 'm1' ? workers : null) : kind === 'files' ? made : null) });
  const r = news.post('m1', 'Facts', { key: 'crew', template: 'bars', from: 'workers' });
  assert.equal(r.bound, 'workers');
  assert.deepEqual(get('crew').items.map((i) => [i.label, i.value, i.state]), [['Sources', 0.2, 'working'], ['Numbers', 0, 'queued']]);
  workers = [{ label: 'Sources', value: 1, state: 'done' }, { label: 'Numbers', value: 0.5, state: 'working' }];
  news.refresh();
  assert.deepEqual(get('crew').items.map((i) => [i.value, i.state]), [[1, 'done'], [0.5, 'working']]);
  assert.equal(news.post('m2', 'Other', { key: 'crew', template: 'bars', from: 'workers' }).waiting, true, 'an author without workers waits');
  assert.equal(news.list().filter((b) => b.key === 'crew').length, 1);
  const f = news.post('m1', 'Facts', { key: 'made', template: 'files', from: 'files' });
  assert.equal(f.waiting, true);
  made = ['site/index.html', 'site/facts.md'];
  news.refresh();
  assert.deepEqual(get('made').items.map((i) => i.name), ['index.html', 'facts.md']);
});

/* ---------- a column that stays small ---------- */
test('the agent is told what it holds, and when the column is nearly full', () => {
  fresh();
  const ex = EX();
  const first = news.post('m1', 'One', ex[0]);
  assert.deepEqual(first.mine, [ex[0].key]);
  assert.equal(first.crowded, false);
  let last;
  for (let i = 1; i < news.CROWDED; i++) last = news.post('m' + (i + 1), 'M', ex[i]);
  assert.equal(last.count, news.CROWDED);
  assert.equal(last.crowded, true);
});

test('the blocks of a finished author are cleared after fifteen minutes; the ones of an author at work stay', () => {
  fresh();
  const gone = new Set();
  news.configure({ alive: (by) => !gone.has(by) });
  news.post('m1', 'One', mix(0, 'a', 'old'));
  news.post('m2', 'Two', mix(1, 'b', 'kept'));
  gone.add('m1');
  assert.equal(news.sweep(Date.now() + 5 * 60000), 0, 'not old enough, and the column is not crowded');
  assert.equal(news.sweep(Date.now() + 16 * 60000), 1);
  assert.deepEqual(news.list().map((b) => b.title), ['kept']);
  assert.equal(news.sweep(Date.now() + 99 * 60000), 0, 'an author at work keeps its block however old it is');
});

test('a crowded column clears finished authors after two minutes, down to just under the limit', () => {
  fresh();
  const gone = new Set();
  news.configure({ alive: (by) => !gone.has(by) });
  const ex = EX();
  for (let i = 0; i < news.CROWDED; i++) news.post('m' + i, 'M' + i, ex[i]);
  for (let i = 0; i < 5; i++) gone.add('m' + i);
  assert.equal(news.sweep(Date.now() + 30 * 1000), 0, 'too fresh');
  assert.equal(news.sweep(Date.now() + 3 * 60000), 1);
  assert.equal(news.count(), news.CROWDED - 1);
  assert.equal(news.sweep(Date.now() + 3 * 60000), 0, 'once it is not crowded it is left alone until they are fifteen minutes old');
});

test('when the column is full the block of an author that has finished is replaced first, not the oldest', () => {
  fresh();
  const gone = new Set();
  news.configure({ alive: (by) => !gone.has(by) });
  const ex = EX();
  for (let i = 0; i < news.MAX_ITEMS; i++) news.post('m' + i, 'M' + i, ex[i]);
  gone.add('m5');
  const r = news.post('m10', 'M10', ex[10]);
  assert.equal(r.dropped, ex[5].title);
  assert.equal(news.count(), news.MAX_ITEMS);
  assert.ok(news.list().some((b) => b.by === 'm0'), 'the oldest block of an author at work stays');
});
