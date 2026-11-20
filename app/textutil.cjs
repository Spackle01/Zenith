'use strict';

// Small text and file helpers that several modules had each written out for themselves (the four modules of the brain, the two plugin
// modules, brain and projects). They are the same in every copy; where a module's own version differs in what it does with an empty or
// falsy value, the module keeps its own.

const fs = require('node:fs');

// One line: white space collapsed, trimmed, cut to n characters with an ellipsis (n is optional).
const oneLine = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return n && s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };
// HH:MM in the local time.
const clock = () => { const d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
// The name of a note from its relative path: no folder, no .md.
const nameOf = (rel) => String(rel).replace(/^.*\//, '').replace(/\.md$/i, '');
const lower = (s) => String(s == null ? '' : s).trim().toLowerCase();
// A string or a list of strings as a clean list of non-empty strings.
const asList = (v) => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []).map((x) => x.trim()).filter(Boolean);
// A name as a slug: lower case letters and digits, one dash between words.
const slug = (s) => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
// Text cut to n characters with an ellipsis, white space kept as it is (output shown to a model or a user).
const clip = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '…' : s; };
// One line, white space collapsed, cut hard to n characters (no ellipsis: a value that is kept, such as a title).
const squash = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
// A module that is loaded when it is first used, not when the program starts: const crypto = lazy(() => require('node:crypto')); crypto().randomUUID()
const lazy = (load) => { let value, loaded = false; return () => { if (!loaded) { value = load(); loaded = true; } return value; }; };
// A version as people write it: 0.0.24-a is 0.0.24a (the dash before a letter goes; 1.2.3-beta.1 is 1.2.3beta.1 and nothing else changes).
const shownVersion = (v) => String(v || '').replace(/-(?=[a-z])/i, '');
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } };

module.exports = { oneLine, clip, squash, lazy, shownVersion, clock, nameOf, lower, asList, slug, isDir };
