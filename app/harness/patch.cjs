'use strict';

// apply_patch: several files added, changed, moved and deleted in one call, in the format GPT and Codex models write well:
//
//   *** Begin Patch
//   *** Add File: docs/new.md
//   +first line
//   *** Update File: src/app.js
//   *** Move to: src/main.js              (optional)
//   @@ function start()                   (optional: where to look, a line that is in the file)
//    context line (a space in front)
//   -line to remove
//   +line to add
//   *** Delete File: old.txt
//   *** End Patch
//
// This module only reads the patch and works out the new text of a file; the file tool does the reading and writing. A hunk is found by
// its context and removed lines, which must match the file: exactly, else ignoring spaces at the end of a line, else ignoring indentation.
// That is also the safety of it: a patch written from an old reading of a file does not apply and changes nothing.

const BEGIN = '*** Begin Patch', END = '*** End Patch';
const HEAD = /^\*\*\* (Add|Delete|Update) File: (.+)$/;

// -> { ops: [{ type: 'add', path, lines } | { type: 'delete', path } | { type: 'update', path, moveTo, hunks }] } or { error }
function parse(text) {
  const lines = String(text == null ? '' : text).replace(/\r\n/g, '\n').split('\n');
  const trim = () => { while (lines.length && !lines[0].trim()) lines.shift(); while (lines.length && !lines[lines.length - 1].trim()) lines.pop(); };
  trim();
  // A model sometimes writes the patch as a shell heredoc: apply_patch <<'EOF' ... EOF
  const heredoc = /^apply_patch\b.*<<-?\s*['"]?(\w+)['"]?\s*$/.exec(lines[0] || '');
  if (heredoc) { lines.shift(); if (lines[lines.length - 1] === heredoc[1]) lines.pop(); trim(); }
  if (lines[0] !== BEGIN) return { error: 'The patch must start with "' + BEGIN + '".' };
  if (lines[lines.length - 1] !== END) return { error: 'The patch must end with "' + END + '".' };
  const body = lines.slice(1, -1);
  const ops = [];
  for (let i = 0; i < body.length;) {
    const m = HEAD.exec(body[i]);
    if (!m) return { error: 'Line ' + (i + 2) + ' of the patch is not a file header (*** Add File: path, *** Update File: path or *** Delete File: path): ' + body[i].slice(0, 80) };
    const path = m[2].trim();
    i++;
    if (m[1] === 'Delete') { ops.push({ type: 'delete', path }); continue; }
    if (m[1] === 'Add') {
      const content = [];
      for (; i < body.length && !HEAD.test(body[i]); i++) {
        if (body[i][0] !== '+') return { error: 'In "Add File: ' + path + '" every line starts with "+": ' + body[i].slice(0, 80) };
        content.push(body[i].slice(1));
      }
      ops.push({ type: 'add', path, lines: content });
      continue;
    }
    let moveTo = null;
    const mv = /^\*\*\* Move to: (.+)$/.exec(body[i] || '');
    if (mv) { moveTo = mv[1].trim(); i++; }
    const hunks = [];
    let cur = null;
    for (; i < body.length && !HEAD.test(body[i]); i++) {
      const b = body[i];
      if (b.startsWith('@@')) { cur = { header: b.slice(2).trim(), lines: [], eof: false }; hunks.push(cur); continue; }
      if (b === '*** End of File') { if (cur) cur.eof = true; continue; }
      if (b !== '' && b[0] !== ' ' && b[0] !== '-' && b[0] !== '+') return { error: 'In "Update File: ' + path + '" a line starts with something other than a space, "-", "+" or "@@": ' + b.slice(0, 80) };
      if (!cur) { cur = { header: '', lines: [], eof: false }; hunks.push(cur); }
      cur.lines.push(b === '' ? { t: ' ', s: '' } : { t: b[0], s: b.slice(1) });      // an empty line is a blank line of context
    }
    if (!hunks.length && !moveTo) return { error: '"Update File: ' + path + '" changes nothing.' };
    ops.push({ type: 'update', path, moveTo, hunks });
  }
  if (!ops.length) return { error: 'The patch changes nothing.' };
  return { ops };
}

const same = [(a, b) => a === b, (a, b) => a.trimEnd() === b.trimEnd(), (a, b) => a.trim() === b.trim()];
// Where `seq` (lines) is in `src` from `from` on; -1 when it is not. The strictest way of comparing that finds it wins.
function seek(src, seq, from, atEnd) {
  for (const eq of same) {
    if (atEnd) { const at = src.length - seq.length; if (at >= from && seq.every((l, k) => eq(src[at + k], l))) return at; }
    for (let at = from; at + seq.length <= src.length; at++) {
      let k = 0;
      while (k < seq.length && eq(src[at + k], seq[k])) k++;
      if (k === seq.length) return at;
    }
  }
  return -1;
}

// The first line from `from` on that is `line`, compared as strictly as it takes to find it; -1 when there is none.
function find(src, line, from) {
  for (const eq of same) for (let k = from; k < src.length; k++) if (eq(src[k], line)) return k;
  return -1;
}

// The new text of a file after the hunks of one Update, or { error }.
function applyHunks(text, hunks, label) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const src = text.replace(/\r\n/g, '\n').split('\n');
  const endsWithNewline = src.length > 1 && src[src.length - 1] === '';
  if (endsWithNewline) src.pop();
  if (text === '') src.length = 0;
  const edits = [];
  let cursor = 0;
  for (const [n, h] of hunks.entries()) {
    if (h.header) {
      const at = find(src, h.header, cursor);
      if (at < 0) return { error: label + ': the line "' + h.header.slice(0, 80) + '" after "@@" is not in the file (from where the earlier part of the patch ended).' };
      cursor = at + 1;
    }
    const before = h.lines.filter((l) => l.t !== '+').map((l) => l.s);
    const after = h.lines.filter((l) => l.t !== '-').map((l) => l.s);
    // Only lines to add: they go after the "@@" line when there is one, else at the end of the file.
    if (!before.length) { edits.push({ at: h.header ? cursor : src.length, del: 0, ins: after }); continue; }
    const at = seek(src, before, cursor, h.eof);
    if (at < 0) {
      return { error: label + ': part ' + (n + 1) + ' of ' + hunks.length + ' does not match the file. Read the file again and write the patch from what it says now. The lines it looked for start with: ' + before.slice(0, 3).map((l) => '"' + l.slice(0, 60) + '"').join(', ') };
    }
    edits.push({ at, del: before.length, ins: after });
    cursor = at + before.length;
  }
  const out = src.slice();
  for (const e of edits.reverse()) out.splice(e.at, e.del, ...e.ins);
  const joined = out.join(eol);
  return { text: out.length && (endsWithNewline || !text) ? joined + eol : joined };
}

// The paths a patch touches, for the checks that come before it runs (who owns the file): [{ path, content? }] ("content" of a new file).
function targets(text) {
  const p = parse(text);
  if (p.error) return [];
  const out = [];
  for (const op of p.ops) {
    out.push({ path: op.path, ...(op.type === 'add' ? { content: op.lines.join('\n') } : {}) });
    if (op.type === 'update' && op.moveTo) out.push({ path: op.moveTo });
  }
  return out;
}

module.exports = { parse, applyHunks, targets };
