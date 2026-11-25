'use strict';

// Multi-file `apply_patch` parser and 4-pass Unicode hunk engine backed by Rust `zenith-codex::patch`.

const rust = require('../rust-bridge.cjs');

const KIND_TO_T = { context: ' ', remove: '-', add: '+' };
const T_TO_KIND = { ' ': 'context', '-': 'remove', '+': 'add' };

function toJsOps(rustOps) {
  return rustOps.map((op) => {
    if (op.type !== 'update') return op;
    return {
      type: 'update',
      path: op.path,
      moveTo: op.move_to ?? null,
      hunks: (op.hunks || []).map((h) => ({
        header: h.header || '',
        eof: !!h.eof,
        lines: (h.lines || []).map((l) => ({ t: KIND_TO_T[l.kind] || ' ', s: l.text })),
      })),
    };
  });
}

function toRustHunks(jsHunks) {
  return (jsHunks || []).map((h) => ({
    header: h.header || '',
    eof: !!h.eof,
    lines: (h.lines || []).map((l) => ({
      kind: l.kind || T_TO_KIND[l.t] || 'context',
      text: l.text !== undefined ? l.text : String(l.s || ''),
    })),
  }));
}

function parse(text) {
  try {
    const ops = rust.callSync('codex.patch.parse', { text: String(text == null ? '' : text) });
    return { ops: toJsOps(ops) };
  } catch (err) {
    return { error: err.message };
  }
}

function applyHunks(text, hunks, label) {
  try {
    return rust.callSync('codex.patch.apply_hunks', {
      text: String(text == null ? '' : text),
      hunks: toRustHunks(hunks),
      label: String(label || 'patch'),
    });
  } catch (err) {
    return { error: err.message };
  }
}

function targets(text) {
  return rust.callSync('codex.patch.targets', { text: String(text == null ? '' : text) });
}

module.exports = { parse, applyHunks, targets };
