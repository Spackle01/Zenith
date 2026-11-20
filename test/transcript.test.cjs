'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { toMarkdown } = require('../app/renderer/transcript.js');
const secrets = require('../app/renderer/secrets.js');

test('who said what, in order', () => {
  const md = toMarkdown([{ role: 'user', content: 'make a page' }, { role: 'assistant', content: 'Done.\n\n```js\nlet a = 1\n```' }]);
  assert.equal(md, '# Conversation\n\n## You\n\nmake a page\n\n## Zen\n\nDone.\n\n```js\nlet a = 1\n```\n');
});

test('attached files and the files a turn changed come under the message they belong to', () => {
  const md = toMarkdown(
    [{ role: 'user', content: 'fix it', attachments: [{ name: 'shot.png', path: 'x' }, 'notes.txt'] }, { role: 'assistant', content: 'Fixed.' }, { role: 'user', content: 'thanks' }],
    { changed: [{ after: 1, more: 2, files: [{ path: 'src/a.js', status: 'modified', add: 3, del: 1 }, { path: 'new.md', status: 'added', add: 5, del: 0 }, { path: 'old.txt', status: 'deleted', add: 0, del: 4 }, { path: 'bin.dat', status: 'modified', add: null, del: null }] }] });
  assert.match(md, /fix it\n\n_Attached: shot\.png, notes\.txt_\n\n## Zen\n\nFixed\.\n\n_Files this turn changed:_\n\n- `src\/a\.js` \(changed, \+3 −1\)\n- `new\.md` \(new, \+5 −0\)\n- `old\.txt` \(deleted, \+0 −4\)\n- `bin\.dat` \(changed\)\n- … and 2 more\n\n## You\n\nthanks/);
});

test('a mask function is applied: pasted keys are not copied out', () => {
  const key = 'sk-proj-AbCdEfGh1234567890IjKlMnOpQrStUv';
  const md = toMarkdown([{ role: 'user', content: 'my key is ' + key }], { mask: secrets.mask });
  assert.ok(!md.includes(key) && /sk-p•+Uv/.test(md), md);
});

test('odd input does not throw', () => {
  assert.equal(toMarkdown(null), '# Conversation\n');
  assert.equal(toMarkdown([null, { role: 'system', content: 'x' }, { role: 'user' }]), '# Conversation\n\n## You\n');
  assert.ok(toMarkdown([{ role: 'user', content: 'a `tick`' }], { changed: [{ after: 0, files: [{ path: 'we`ird', status: 'added' }] }] }).includes("`we'ird`"));
});
