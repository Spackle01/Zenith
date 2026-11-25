'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const git = require('../app/git.cjs');

test('git helper handles non-repo, init, status counts, diff, suggestMessage, and commit cleanly', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-git-test-'));
  try {
    // 1. Before git init
    const pre = await git.status(dir);
    assert.equal(pre.ok, true);
    assert.equal(pre.installed, true);
    assert.equal(pre.isRepo, false);
    assert.equal(pre.total, 0);

    // 2. Init repo & set local git identity
    const ini = await git.init(dir);
    assert.equal(ini.ok, true);
    assert.equal(ini.status.isRepo, true);
    assert.equal(ini.status.total, 0);
    execFileSync('git', ['config', 'user.name', 'Zenith Test'], { cwd: dir });
    execFileSync('git', ['config', 'user.email', 'test@zenith.local'], { cwd: dir });

    // 3. Untracked file shows up in status + diff + suggestMessage
    fs.writeFileSync(path.join(dir, 'hello.txt'), 'first line\nsecond line\n');
    const s1 = await git.status(dir);
    assert.equal(s1.isRepo, true);
    assert.equal(s1.total, 1);
    assert.equal(s1.untracked, 1);
    assert.equal(s1.files[0].path, 'hello.txt');
    assert.equal(s1.files[0].code, '?');

    const d1 = await git.diff(dir, 'hello.txt');
    assert.equal(d1.ok, true);
    assert.match(d1.diff, /\+ first line/);

    assert.equal(git.suggestMessage(s1.files), 'Add hello.txt');

    // 4. First commit with custom message
    const c1 = await git.commit(dir, 'Initial snapshot');
    assert.equal(c1.ok, true);
    assert.equal(c1.message, 'Initial snapshot');
    assert.equal(c1.committed, 1);
    assert.equal(c1.status.total, 0);
    assert.ok(c1.status.commits.length >= 1);
    assert.equal(c1.status.commits[0].subject, 'Initial snapshot');

    // 5. Modified + added files -> status counts, diff against HEAD, auto-message commit
    fs.writeFileSync(path.join(dir, 'hello.txt'), 'first line\nupdated line\n');
    fs.writeFileSync(path.join(dir, 'extra.js'), 'console.log(1);\n');
    const s2 = await git.status(dir);
    assert.equal(s2.total, 2);
    assert.equal(s2.modified, 1);
    assert.equal(s2.untracked, 1);

    const d2 = await git.diff(dir, 'hello.txt');
    assert.equal(d2.ok, true);
    assert.match(d2.diff, /updated line/);

    const c2 = await git.commit(dir, '');
    assert.equal(c2.ok, true);
    assert.match(c2.message, /^Update /);
    assert.equal(c2.status.total, 0);

    // 6. Clean repo refuses empty commit cleanly
    const c3 = await git.commit(dir, 'Should not commit');
    assert.equal(c3.ok, false);
    assert.match(c3.error, /nothing to commit/i);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
