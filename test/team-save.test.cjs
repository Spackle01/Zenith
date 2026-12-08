'use strict';
require('./tmpclean.cjs');                       // removes the temp folders this test makes when it ends

// The account of a team that a restart would lose (app/team-save.cjs): written down, handed over once, removed, old ones cleared.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const teams = require('../app/team-save.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-teams-'));
const folder = path.join(dir, 'teams');
teams.configure(folder);

test('a team is written down, handed over once, and the file is gone after', () => {
  assert.equal(teams.save('chat-1', '- m1 “Owner” (done; src/a.js): built it'), true);
  assert.ok(fs.existsSync(path.join(folder, 'chat-1.json')));
  assert.equal(teams.take('chat-1').text, '- m1 “Owner” (done; src/a.js): built it');
  assert.equal(teams.take('chat-1').text, '', 'once');
  assert.equal(fs.existsSync(path.join(folder, 'chat-1.json')), false);
});

test('the same text is not written again, a new one replaces the old, an empty one removes it', () => {
  teams.save('chat-2', 'first');
  const file = path.join(folder, 'chat-2.json');
  const t1 = fs.statSync(file).mtimeMs;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);
  teams.save('chat-2', 'first');
  assert.equal(fs.statSync(file).mtimeMs, t1, 'unchanged text: no write');
  teams.save('chat-2', 'second');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).text, 'second');
  teams.save('chat-2', '');
  assert.equal(fs.existsSync(file), false);
  assert.equal(teams.take('chat-2').text, '');
});

test('a session name that is not a plain name touches nothing, and a damaged or old file is no team', () => {
  assert.equal(teams.save('../escape', 'x'), false);
  assert.equal(teams.save('', 'x'), false);
  assert.equal(teams.take('../escape').text, '');
  fs.writeFileSync(path.join(folder, 'broken.json'), '{ not json');
  assert.equal(teams.take('broken').text, '');
  fs.writeFileSync(path.join(folder, 'old.json'), JSON.stringify({ at: Date.now() - 20 * 24 * 3600 * 1000, text: 'ancient' }));
  assert.equal(teams.take('old').text, '', 'older than two weeks');
  assert.equal(fs.existsSync(path.join(folder, 'old.json')), false, 'and removed');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['teams'], 'nothing written outside the folder');
});

test('a long account is cut, and the oldest files go when there are too many or they are old', () => {
  teams.save('long', 'x'.repeat(50000));
  assert.equal(teams.take('long').text.length, 12000);
  // a fresh start (as after a restart): prune runs with the first save
  const old = path.join(folder, 'stale.json');
  fs.writeFileSync(old, JSON.stringify({ at: 1, text: 'stale' }));
  const longAgo = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  fs.utimesSync(old, longAgo, longAgo);
  for (let i = 0; i < 70; i++) fs.writeFileSync(path.join(folder, 'many-' + i + '.json'), JSON.stringify({ at: Date.now(), text: 'm' + i }));
  teams.configure(folder);
  teams.save('trigger', 'now');
  const left = fs.readdirSync(folder).filter((f) => f.endsWith('.json'));
  assert.equal(left.includes('stale.json'), false, 'the old one is gone');
  assert.ok(left.length <= 60, 'at most sixty files: ' + left.length);
  assert.ok(left.includes('trigger.json'));
});

test('the agents are kept with the account: handed over with it, once, with keys masked', () => {
  const agents = [{ id: 'm1', name: 'Owner', messages: [{ role: 'user', content: 'brief' }, { role: 'assistant', content: 'the key was sk-abcdefghijklmnopqrstuvwxyz0123456789 and it is built' }] }];
  assert.equal(teams.save('chat-a', 'the team', agents, 'v1'), true);
  assert.ok(!fs.readFileSync(path.join(folder, 'chat-a.json'), 'utf8').includes('abcdefghijklmnopqrstuvwxyz0123456789'), 'a key in a history is not written down');
  const got = teams.take('chat-a');
  assert.equal(got.text, 'the team');
  assert.equal(got.agents.length, 1);
  assert.equal(got.agents[0].name, 'Owner');
  assert.equal(got.agents[0].messages[0].content, 'brief');
  assert.deepEqual(teams.take('chat-a'), { text: '', agents: [], team: null });
});

test('the blueprint and board travel with the agents, and an old file without them reads as none', () => {
  teams.save('chat-e', 'the team', () => ({ agents: [{ id: 'm1', name: 'A', messages: [] }], team: { plan: 'Owner keeps a.js.', board: [{ from: 'm1', text: 'hello' }], version: 2 } }), 's1');
  const got = teams.take('chat-e');
  assert.deepEqual([got.agents.length, got.team.plan, got.team.board[0].text, got.team.version], [1, 'Owner keeps a.js.', 'hello', 2]);
  fs.writeFileSync(path.join(folder, 'chat-f.json'), JSON.stringify({ at: Date.now(), text: 'old format', agents: [] }));
  assert.deepEqual(teams.take('chat-f'), { text: 'old format', agents: [], team: null });
});

test('the agents are made only when something is written: the same text and version is not worked out again, a new version is', () => {
  let made = 0;
  const make = () => { made++; return [{ id: 'm1', name: 'A', messages: [] }]; };
  teams.save('chat-b', 'team', make, 'v1');
  teams.save('chat-b', 'team', make, 'v1');
  assert.equal(made, 1, 'the second save did not even ask for the agents');
  teams.save('chat-b', 'team', make, 'v2');
  assert.equal(made, 2);
  teams.save('chat-b', 'team changed', make, 'v2');
  assert.equal(made, 3);
  assert.equal(teams.take('chat-b').agents.length, 1);
  assert.deepEqual(teams.take('chat-b'), { text: '', agents: [], team: null });
});

test('a file that is far too big keeps the account and leaves the histories out; an account without agents has none', () => {
  const huge = [{ id: 'm1', name: 'Big', messages: [{ role: 'assistant', content: 'x'.repeat(9 * 1024 * 1024) }] }];
  teams.save('chat-c', 'still told', huge, 'v1');
  const got = teams.take('chat-c');
  assert.equal(got.text, 'still told');
  assert.deepEqual(got.agents, []);
  teams.save('chat-d', 'plain');
  assert.deepEqual(teams.take('chat-d'), { text: 'plain', agents: [], team: null });
});

test('saves made while a team works land in the order they were made, and never over a take', async () => {
  // the first save's agents arrive late (an export still on its way); the second is made after it and lands first
  let release; const late = new Promise((r) => { release = r; });
  const first = teams.saveAsync('chat-q', 'the older team', () => ({ agents: late, team: null }), 'v1');
  const second = await teams.saveAsync('chat-q', 'the newer team', () => ({ agents: Promise.resolve([{ id: 'm1', name: 'New', messages: [] }]), team: null }), 'v2');
  assert.equal(second, true);
  release([{ id: 'm1', name: 'Old', messages: [] }]);
  assert.equal(await first, true, 'the older save is answered, but not written');
  const got = teams.take('chat-q');
  assert.equal(got.text, 'the newer team');
  assert.equal(got.agents[0].name, 'New');
  // a save still on its way when the chat takes its team does not bring the taken team back
  let release2; const late2 = new Promise((r) => { release2 = r; });
  teams.save('chat-r', 'before');
  const pending = teams.saveAsync('chat-r', 'during', () => ({ agents: late2, team: null }), 'v3');
  assert.equal(teams.take('chat-r').text, 'before');
  release2([]); await pending;
  assert.equal(teams.take('chat-r').text, '', 'nothing came back');
});

test('without a folder (no app) saving fails quietly', () => {
  teams.configure(null);
  assert.equal(teams.save('x', 'y'), false);
  assert.equal(teams.take('x').text, '');
  teams.configure(folder);
});

test('cleanup', () => { fs.rmSync(dir, { recursive: true, force: true }); });
