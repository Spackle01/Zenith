'use strict';
// The news column's store: one block per topic, small by construction, and the whole-task block that only the swarm fills.
// Run with: node --test test/news.test.cjs

const test = require('node:test');
const assert = require('node:assert/strict');
const news = require('../app/news.cjs');

const fresh = () => {
  news.reset();
  news.configure({
    image: (s) => (/missing/.test(s) ? '' : String(s)), file: (p) => (/missing/.test(p) ? null : { path: p, name: p.split('/').pop() }),
    alive: () => true, source: () => null, stat: () => null, read: () => null,
  });
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// blocks of different templates, as the column asks for (never more than two of a kind)
const MIX = [
  (t) => ({ template: 'finding', title: t }), (t) => ({ template: 'milestone', title: t }), (t) => ({ template: 'stat', number: '1', title: t }),
  (t) => ({ template: 'gauge', value: 0.5, title: t }), (t) => ({ template: 'dots', number: '1/3', title: t }), (t) => ({ template: 'alert', title: t }),
];
const mix = (i, key, title) => ({ key, ...MIX[i % MIX.length](title) });

test('a block needs a key and a known template', () => {
  fresh();
  assert.match(news.post('main', 'Lead', { template: 'stat', number: '3' }).error, /key is missing/);
  assert.match(news.post('main', 'Lead', { key: 'a', number: '3' }).error, /template is missing/);
  assert.match(news.post('main', 'Lead', { key: 'a', template: 'pie', number: '3' }).error, /Unknown template "pie"/);
  assert.equal(news.count(), 0);
});

test('every template names what it needs and draws nothing without it', () => {
  fresh();
  const bad = {
    progress: {}, picture: {}, gallery: {}, stat: {}, bars: {}, milestone: {}, finding: {}, steps: {}, files: {}, spark: { points: [1] }, alert: {},
  };
  for (const t of news.TEMPLATES) {
    const r = news.post('main', 'Lead', { key: 'x', template: t, ...bad[t] });
    assert.ok(r.error && r.error.startsWith(t), t + ': ' + JSON.stringify(r));
  }
  assert.equal(news.count(), 0);
  const good = {
    progress: { value: 0.4 }, picture: { image: 'a.png' }, gallery: { images: [{ src: 'a.png', caption: 'one' }] }, stat: { number: '12' },
    bars: { bars: [{ label: 'a', value: 0.5 }] }, milestone: { title: 'Done' }, finding: { text: 'x' }, steps: { steps: [{ text: 'a', state: 'done' }] },
    files: { files: ['out/a.html'] }, spark: { points: [1, 2, 3] }, alert: { title: 'Stuck' },
    line: { items: [1, 2, 3] }, columns: { items: [{ label: 'Mon', value: 4 }] }, donut: { items: [{ label: 'a', value: 1 }] }, gauge: { value: 0.5 },
    dots: { number: '3/5' }, rings: { items: [{ label: 'a', value: 0.5 }] }, compare: { items: [1, 2] }, ranking: { items: [{ label: 'a', value: 3 }] },
  };
  news.TEMPLATES.forEach((t, i) => assert.ok(!news.post('main', 'Lead', { key: 'k' + i, template: t, ...good[t] }).error, t));
});

test('the same key updates the block in place, and only what was given changes', () => {
  fresh();
  const a = news.post('m1', 'Deck design', { key: 'Hero Image', template: 'picture', image: 'a.png', title: 'Cover', text: 'first try' });
  assert.equal(a.created, true);
  const b = news.post('m1', 'Deck design', { key: 'hero-image', text: 'second try' });
  assert.equal(b.created, false);
  assert.equal(news.count(), 1);
  const [one] = news.list();
  assert.equal(one.title, 'Cover');
  assert.equal(one.text, 'second try');
  assert.equal(one.image, 'a.png');
  assert.equal(one.rev, 2);
  assert.equal(one.who, 'Deck design');
});

test('two managers can use the same key without touching each other', () => {
  fresh();
  news.post('m1', 'One', { key: 'status', template: 'finding', title: 'from one' });
  news.post('m2', 'Two', { key: 'status', template: 'finding', title: 'from two' });
  assert.deepEqual(news.list().map((b) => b.title).sort(), ['from one', 'from two']);
});

test('a manager holds three blocks, the lead four, and the oldest of an author is the one replaced', async () => {
  fresh();
  for (let i = 1; i <= 3; i++) { news.post('m1', 'One', mix(i - 1, 'k' + i, 't' + i)); await sleep(3); }
  const r = news.post('m1', 'One', mix(3, 'k4', 't4'));
  assert.equal(r.dropped, 't1');
  assert.deepEqual(news.list().map((b) => b.title).sort(), ['t2', 't3', 't4']);
  fresh();
  for (let i = 1; i <= 5; i++) { news.post('main', 'Lead', mix(i - 1, 'k' + i, 'l' + i)); await sleep(3); }
  assert.equal(news.count(), 4);
});

test('the column never holds more than ten blocks', async () => {
  fresh();
  const ex = Object.values(news.NEEDS).map((x) => x[1]);
  for (let m = 1; m <= 5; m++) for (let i = 0; i < 3; i++) { news.post('m' + m, 'M' + m, ex[(m * 3 + i) % ex.length]); await sleep(2); }
  assert.equal(news.count(), news.MAX_ITEMS);
  assert.equal(news.list().length, news.MAX_ITEMS);
});

test('updating a block does not use up room, and drop removes it', () => {
  fresh();
  for (let i = 0; i < 40; i++) news.post('m1', 'One', { key: 'same', template: 'stat', number: String(i) });
  assert.equal(news.count(), 1);
  assert.equal(news.list()[0].number, '39');
  assert.deepEqual(news.post('m1', 'One', { key: 'same', drop: true }), { removed: 'same', count: 0 });
  assert.match(news.post('m1', 'One', { key: 'same', drop: true }).error, /No block/);
});

test('values are 0 to 1, a plain percentage is read as one, and text is cut', () => {
  fresh();
  news.post('main', 'Lead', { key: 'p', template: 'progress', value: 62, bars: [{ label: 'a', value: 7 }, { label: 'b', value: 'x' }, { label: '' }] });
  const [b] = news.list();
  assert.equal(b.value, 0.62);
  assert.deepEqual(b.items.map((x) => [x.label, x.value, x.state]), [['a', 0.07, 'working'], ['b', 0, 'working']]);
  news.post('main', 'Lead', { key: 't', template: 'finding', title: 'x'.repeat(500), text: 'y'.repeat(500), detail: 'z'.repeat(5000) });
  const t = news.list().find((x) => x.key === 't');
  assert.equal(t.title.length, news.CUT.title);
  assert.equal(t.text.length, news.CUT.text);
  assert.equal(t.detail.length, news.CUT.detail);
});

test('a picture that cannot be read is refused with what to give instead', () => {
  fresh();
  const r = news.post('m1', 'One', { key: 'p', template: 'picture', image: 'missing.png' });
  assert.match(r.error, /could not be read/);
  assert.match(news.post('m1', 'One', { key: 'g', template: 'gallery', images: [{ src: 'missing.png' }] }).error, /None of those pictures/);
  assert.match(news.post('m1', 'One', { key: 'f', template: 'files', files: ['missing.txt'] }).error, /None of those files/);
  assert.equal(news.count(), 0);
});

test('a change of template starts the block over', () => {
  fresh();
  news.post('m1', 'One', { key: 'x', template: 'finding', title: 'old', text: 'old line' });
  news.post('m1', 'One', { key: 'x', template: 'stat', number: '4' });
  const [b] = news.list();
  assert.equal(b.template, 'stat');
  assert.equal(b.title, '');
  assert.equal(b.number, '4');
});

test('the whole-task block is Zenith\'s: live numbers, the lead may only word it', () => {
  fresh();
  assert.equal(news.list().length, 0);
  news.setLive({ value: 0.4, title: 'A deck about seahorses', text: '1 of 3 finished', bars: [{ label: 'Design', value: 1, state: 'done' }, { label: 'Facts', value: 0.3, state: 'working' }] });
  let [job] = news.list();
  assert.equal(job.id, 'job');
  assert.equal(job.live, true);
  assert.equal(job.value, 0.4);
  assert.equal(job.items.length, 2);
  assert.equal(job.tag, 'Whole task');
  // the lead words it but cannot move the numbers
  const r = news.post('main', 'Lead', { key: 'job', template: 'progress', title: 'Seahorse deck', value: 1, bars: [{ label: 'fake', value: 1 }], text: 'Nearly there' });
  assert.ok(!r.error);
  [job] = news.list();
  assert.equal(job.title, 'Seahorse deck');
  assert.equal(job.text, 'Nearly there');
  assert.equal(job.value, 0.4);
  assert.deepEqual(job.items.map((b) => b.label), ['Design', 'Facts']);
  assert.equal(news.count(), 0, 'the whole-task block is not one of the ten');
  assert.match(news.post('main', 'Lead', { key: 'job', template: 'stat', number: '1' }).error, /stays a progress block/);
  news.setLive({ value: 1, title: 'x', text: 'y', bars: [] });
  assert.equal(news.list()[0].tone, 'good');
  news.setLive(null);
  assert.equal(news.list().length, 0);
});

test('the order: the whole task, then what needs the user, then the newest', async () => {
  fresh();
  news.setLive({ value: 0.2, title: 't', text: '', bars: [] });
  news.post('m1', 'One', { key: 'a', template: 'finding', title: 'first' }); await sleep(3);
  news.post('m1', 'One', { key: 'b', template: 'alert', title: 'needs you' }); await sleep(3);
  news.post('m2', 'Two', { key: 'c', template: 'finding', title: 'last' }); await sleep(3);
  news.post('m1', 'One', { key: 'a', text: 'updated' });                      // an update keeps its place
  assert.deepEqual(news.list().map((b) => b.title), ['t', 'needs you', 'last', 'first']);
});

test('changes are announced once for a burst, and a new chat empties the column', async () => {
  fresh();
  let n = 0, last = null;
  const off = news.onChange((l) => { n++; last = l; });
  for (let i = 0; i < 20; i++) news.post('m1', 'One', { key: 'k', template: 'stat', number: String(i) });
  await sleep(150);
  assert.equal(n, 1);
  assert.equal(last[0].number, '19');
  news.reset();
  await sleep(150);
  assert.equal(n, 2);
  assert.deepEqual(last, []);
  off();
});

test('there are nineteen templates, and the example of every one posts as it is written', () => {
  fresh();
  assert.equal(news.TEMPLATES.length, 19);
  assert.deepEqual(Object.keys(news.NEEDS).sort(), [...news.TEMPLATES].sort());
  Object.entries(news.NEEDS).forEach(([t, [, example]], i) => {
    const r = news.post('m' + i, 'M' + i, example);
    assert.ok(!r.error, t + ': ' + JSON.stringify(r));
  });
  assert.equal(news.count(), 19 > news.MAX_ITEMS ? news.MAX_ITEMS : 19);
});

test('a refusal says what the template needs and shows an example that works', () => {
  fresh();
  const r = news.post('m1', 'One', { key: 'x', template: 'columns', title: 'Days' });
  assert.match(r.error, /^columns needs items: \[\{label, value\}\]\. Example: \{"key":"week","template":"columns"/);
  const ex = JSON.parse(r.error.split('Example: ')[1]);
  assert.ok(!news.post('m1', 'One', ex).error);
});

test('the list is read forgivingly: a map, "label: number" words, bare numbers, a comma list', () => {
  fresh();
  const get = (key) => news.list().find((b) => b.key === key);
  news.post('m1', 'One', { key: 'a', template: 'columns', items: { Mon: 4, Tue: '7', Wed: -2 } });
  assert.deepEqual(get('a').items.map((i) => [i.label, i.value]), [['Mon', 4], ['Tue', 7], ['Wed', 0]]);
  news.post('m1', 'One', { key: 'b', template: 'donut', items: ['Research: 12', 'Build: 30', 'Check: 8'] });
  assert.deepEqual(get('b').items.map((i) => [i.label, i.value]), [['Research', 12], ['Build', 30], ['Check', 8]]);
  news.post('m1', 'One', { key: 'c', template: 'line', values: [4.2, '3,9', 3.1, 'x'] });
  assert.deepEqual(get('c').items.map((i) => i.value), [4.2, 3.9, 3.1]);
  news.post('m1', 'One', { key: 'd', template: 'steps', items: 'Facts, Build, Check' });
  assert.deepEqual(get('d').items.map((i) => [i.label, i.state]), [['Facts', 'todo'], ['Build', 'todo'], ['Check', 'todo']]);
  news.post('m2', 'Two', { key: 'e', template: 'bars', bars: [{ name: 'a', v: 0.5 }, { text: 'b', amount: 80 }] });
  assert.deepEqual(get('e').items.map((i) => [i.label, i.value]), [['a', 0.5], ['b', 0.8]]);
});

test('lists are cut to what a template can draw, and a line keeps the newest points', () => {
  fresh();
  const get = (key) => news.list().find((b) => b.key === key);
  news.post('m1', 'One', { key: 'r', template: 'rings', items: [1, 2, 3, 4, 5].map((n) => ({ label: 'r' + n, value: n / 10 })) });
  assert.equal(get('r').items.length, 3);
  news.post('m1', 'One', { key: 'c', template: 'compare', items: [1, 2, 3] });
  assert.deepEqual(get('c').items.map((i) => i.value), [1, 2]);
  news.post('m1', 'One', { key: 'l', template: 'line', items: Array.from({ length: 40 }, (_, i) => i) });
  assert.equal(get('l').items.length, 24);
  assert.equal(get('l').items[23].value, 39);
  assert.match(news.post('m2', 'Two', { key: 'd', template: 'donut', items: [{ label: 'a', value: 0 }] }).error, /^donut needs/);
});

test('dots read "6/10" and "3 of 5": the next one to do is the active one', () => {
  fresh();
  const get = (key) => news.list().find((b) => b.key === key);
  news.post('m1', 'One', { key: 'a', template: 'dots', number: '6/10', title: 'Slides' });
  const s = get('a').items.map((i) => i.state);
  assert.equal(s.length, 10);
  assert.deepEqual([s.filter((x) => x === 'done').length, s.filter((x) => x === 'active').length, s.filter((x) => x === 'todo').length], [6, 1, 3]);
  news.post('m1', 'One', { key: 'a', number: '7/10' });
  assert.equal(get('a').items.filter((i) => i.state === 'done').length, 7);
  news.post('m1', 'One', { key: 'b', template: 'dots', number: '3 of 5' });
  assert.equal(get('b').items.length, 5);
  news.post('m1', 'One', { key: 'b', drop: true });
  news.post('m1', 'One', { key: 'c', template: 'dots', number: '300/1000' });
  assert.equal(get('c').items.length, 24);
  assert.equal(get('c').items.filter((i) => i.state === 'done').length, 7);
  news.post('m1', 'One', { key: 'c', drop: true });
  assert.match(news.post('m1', 'One', { key: 'd', template: 'dots', title: 'x' }).error, /^dots needs number "6\/10"/);
});

test('a gauge may be given as "72%", a stat carries a change and a unit', () => {
  fresh();
  const get = (key) => news.list().find((b) => b.key === key);
  news.post('m1', 'One', { key: 'g', template: 'gauge', number: '72%', title: 'Quality' });
  assert.equal(get('g').value, 0.72);
  news.post('m1', 'One', { key: 's', template: 'stat', number: '46', delta: '+3', unit: 'x', title: 'species' });
  assert.equal(get('s').delta, '+3');
  assert.equal(get('s').unit, 'x');
});

test('the shelf: a skill or a file handed over lands in one files block of its author, newest first, and never fails a call', () => {
  fresh();
  news.configure({ file: (p) => (/missing/.test(p) ? null : { path: p, name: p.split('/').pop(), size: 2048 }) });
  const first = news.shelf('m1', 'Maker', [{ path: 'skills/release-notes.md', label: 'Release notes', note: 'skill' }]);
  assert.ok(first && first.created && first.template === 'files', JSON.stringify(first));
  let b = news.list().find((x) => x.id === 'm1/shelf');
  assert.equal(b.tag, 'Files');
  assert.equal(b.title, 'Ready to open');
  assert.deepEqual(b.items, [{ path: 'skills/release-notes.md', name: 'release-notes.md', size: 2048, label: 'Release notes', note: 'skill' }]);
  // a second file goes in front; the same file again moves to the front instead of twice
  news.shelf('m1', 'Maker', ['out/deck.html']);
  news.shelf('m1', 'Maker', [{ path: 'skills/release-notes.md', label: 'Release notes', note: 'skill' }]);
  b = news.list().find((x) => x.id === 'm1/shelf');
  assert.deepEqual(b.items.map((i) => i.name), ['release-notes.md', 'deck.html']);
  assert.equal(news.count(), 1, 'one block, updated in place');
  // the shelf holds the last six
  for (let i = 1; i <= 8; i++) news.shelf('m1', 'Maker', ['out/f' + i + '.md']);
  b = news.list().find((x) => x.id === 'm1/shelf');
  assert.deepEqual(b.items.map((i) => i.name), ['f8.md', 'f7.md', 'f6.md', 'f5.md', 'f4.md', 'f3.md']);
  // a file that is not there is not shelved, and nothing throws
  assert.equal(news.shelf('m1', 'Maker', ['out/missing.md']), null);
  assert.equal(news.shelf('m1', 'Maker', []), null);
  assert.equal(news.shelf('m1', 'Maker', null), null);
  // the lead's shelf is its own; a label that only repeats the name is not kept
  news.shelf('main', 'Lead', [{ path: 'a/report.md', label: 'report.md' }]);
  const lead = news.list().find((x) => x.id === 'lead/shelf');
  assert.deepEqual(lead.items, [{ path: 'a/report.md', name: 'report.md', size: 2048 }]);
});

test('a column that cannot take one more files block does not break the shelf, and the shelf is not a second files block once it exists', () => {
  fresh();
  news.post('main', 'Lead', { key: 'a', template: 'files', items: ['x/a.md'] });
  news.post('m1', 'Maker', { key: 'b', template: 'files', items: ['x/b.md'] });
  assert.equal(news.shelf('m2', 'Other', ['x/c.md']), null, 'two files blocks are the most: refused quietly');
  assert.equal(news.count(), 2);
  fresh();
  news.shelf('m1', 'Maker', ['x/one.md']);
  news.post('main', 'Lead', { key: 'a', template: 'files', items: ['x/a.md'] });
  assert.ok(news.shelf('m1', 'Maker', ['x/two.md']), 'its own block is updated, not counted again');
  assert.equal(news.list().find((x) => x.id === 'm1/shelf').items.length, 2);
});
