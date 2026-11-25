'use strict';

// Finding a skill by words (library.searchSkills, skill_get {query}): what an agent asks for against the skills there are.

const test = require('node:test');
const assert = require('node:assert');
const library = require('../app/harness/library.cjs');
const skillTools = require('../app/harness/skill-tools.cjs');

const ids = (q, o) => library.searchSkills(q, o).map((k) => k.id);

test('what is asked for in plain words finds the skill that is for it, first', () => {
  assert.strictEqual(ids('slides that look right')[0], 'slide-decks');
  assert.strictEqual(ids('three js performance')[0], 'threejs-performance');
  assert.strictEqual(ids('typographic scale')[0], 'typography');
  assert.strictEqual(ids('fix a bug')[0], 'debugging');
  assert.strictEqual(ids('find facts on the web with sources')[0], 'web-research');
  assert.strictEqual(ids('a game with enemies')[0], 'web-games');
  assert.strictEqual(ids('strip ai slop writing filler')[0], 'anti-slop-editing');
  assert.strictEqual(ids('wcag accessibility design tokens focus')[0], 'accessibility-design');
  assert.ok(ids('wcag contrast keyboard focus').includes('accessibility-design'));
  assert.strictEqual(ids('threejs shaders bloom')[0], 'threejs-shaders-fx');
  assert.strictEqual(ids('sqlite migrations indexes')[0], 'database-engineering');
  assert.strictEqual(ids('playwright browser e2e qa')[0], 'e2e-browser-qa');
  assert.strictEqual(ids('triangulate verify sources counter-evidence')[0], 'source-verification');
});

test('endings do not matter, and a word nobody has finds nothing', () => {
  assert.ok(ids('typographic').includes('typography'));
  assert.ok(ids('presentations').includes('slide-decks') || ids('presentation').includes('slide-decks'));
  assert.deepStrictEqual(ids('banana'), []);
  assert.deepStrictEqual(ids(''), []);
  assert.deepStrictEqual(ids('the and for'), []);
});

test('only what is close to the best match is returned, at most the limit', () => {
  const all = ids('design');
  assert.ok(all.length <= 8);
  assert.ok(ids('design', { limit: 2 }).length <= 2);
  assert.ok(ids('typography').length < library.skills().length / 2, 'not the whole library');
});

test('the skills of the brain are only searched with Brain mode on', () => {
  const brainSkill = library.skills().find((k) => k.brain);
  assert.ok(brainSkill, 'the library has brain skills');
  const q = brainSkill.id.replace(/-/g, ' ');
  assert.ok(!ids(q).includes(brainSkill.id));
  assert.ok(ids(q, { brain: true }).includes(brainSkill.id));
});

test('skill_get with a query answers with the matches as lines, with nothing found it says how to go on', async () => {
  const hit = await skillTools.call('skill_get', { query: 'slide layout contrast' }, {});
  assert.match(hit, /^Skills that match "slide layout contrast" \(best first\)\./);
  assert.match(hit, /^- slide-decks/m);
  const none = await skillTools.call('skill_get', { query: 'banana' }, {});
  assert.match(none, /^No skill matches "banana"\. Try other words, or skill_get with no arguments lists them all \(\d+\)\./);
});

test('skill_get with an id that does not exist names the close ones; with no arguments it lists them all', async () => {
  const miss = await skillTools.call('skill_get', { id: 'threejs-perf' }, {});
  assert.match(miss.error, /No skill "threejs-perf"\. Close: .*threejs-performance/);
  const list = await skillTools.call('skill_get', {}, {});
  assert.match(list, /^Skills \(id \[where\]: use\)/);
  assert.ok(list.split('\n').length > 20);
  const one = await skillTools.call('skill_get', { id: 'typography' }, {});
  assert.strictEqual(one.id, 'typography');
  assert.ok(one.body.length > 100);
});

test('the tool says in one line that it searches', () => {
  const d = skillTools.defs.find((x) => x.name === 'skill_get');
  assert.match(d.description, /by words \(query\)/);
  assert.ok(d.parameters.properties.query && d.parameters.properties.id);
  assert.ok(d.description.length < 260, 'a description is paid for by every request');
});

test('compactSkillList highlights matched skills and saves significant context characters', () => {
  const full = library.skillList(null, { brain: false });
  const compact = library.compactSkillList('threejs slide layout contrast', { brain: false });
  assert.ok(compact.length < full.length * 0.6, `expected compact (${compact.length}) to be <60% of full (${full.length})`);
  assert.match(compact, /^- slide-decks:/m);
  assert.match(compact, /More \(skill_get \{id\|query\}\):/);
  assert.ok(!/brain-keep/.test(compact), 'brain skills stay hidden when brain is off');
  const withBrain = library.compactSkillList('brain keep', { brain: true });
  assert.match(withBrain, /brain-keep/);
});
