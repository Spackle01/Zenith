'use strict';

// Stopping a program and what it started (app/proctree.cjs), and above all not stopping one that has already ended: its process id may belong to another program by then.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { killTree, alive } = require('../app/proctree.cjs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const running = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return false; } };
const closed = (child) => new Promise((resolve) => { if (child.exitCode !== null || child.signalCode !== null) return resolve(); child.once('close', resolve); });
const LONG = ['-e', 'setTimeout(() => {}, 60000)'];

test('alive: a running child is, an ended one and a missing one are not', async () => {
  const child = spawn(process.execPath, LONG, { stdio: 'ignore', windowsHide: true });
  assert.equal(alive(child), true);
  killTree(child);
  await closed(child);
  assert.equal(alive(child), false);
  assert.equal(alive(null), false);
  assert.equal(alive({}), false);
  assert.equal(alive({ pid: 1234, exitCode: 0, signalCode: null }), false);
  assert.equal(alive({ pid: 1234, exitCode: null, signalCode: 'SIGTERM' }), false);
});

test('a child that is running is stopped', async () => {
  const child = spawn(process.execPath, LONG, { stdio: 'ignore', windowsHide: true });
  const killer = killTree(child);
  await closed(child);
  assert.ok(child.exitCode !== null || child.signalCode !== null, 'it ended');
  if (process.platform === 'win32') assert.ok(killer, 'on Windows the caller gets the taskkill to wait for');
});

test('what the child started is stopped with it (Windows: taskkill /T)', { skip: process.platform !== 'win32' }, async () => {
  // a child that starts a grandchild and prints its process id
  const parent = spawn(process.execPath, ['-e', "const c = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' }); console.log(c.pid); setTimeout(() => {}, 60000);"], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  const grandchild = await new Promise((resolve) => parent.stdout.once('data', (d) => resolve(Number(String(d).trim()))));
  assert.equal(running(grandchild), true);
  const killer = killTree(parent);
  await new Promise((resolve) => killer.on('close', resolve));
  await closed(parent);
  await sleep(300);
  assert.equal(running(grandchild), false, 'the grandchild went with it');
});

test('a child that has ended is left alone, even when its process id now belongs to another program', async () => {
  // the other program: it has the id that the ended child once had
  const victim = spawn(process.execPath, LONG, { stdio: 'ignore', windowsHide: true });
  try {
    const ended = { pid: victim.pid, exitCode: 0, signalCode: null, killed: false, kill() { throw new Error('must not be signalled'); } };
    assert.equal(killTree(ended), null);
    const bySignal = { pid: victim.pid, exitCode: null, signalCode: 'SIGTERM', kill() { throw new Error('must not be signalled'); } };
    assert.equal(killTree(bySignal), null);
    await sleep(700);                                              // long enough for a taskkill that had been started to have done its work
    assert.equal(running(victim.pid), true, 'the other program is still running');
  } finally {
    killTree(victim);
    await closed(victim);
  }
});

test('nothing to stop is not an error', () => {
  assert.equal(killTree(null), null);
  assert.equal(killTree(undefined), null);
  assert.equal(killTree({ pid: null, exitCode: null, signalCode: null }), null);
});
