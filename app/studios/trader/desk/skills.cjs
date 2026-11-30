'use strict';
// The desk agents' skills: one Markdown file each in ../skills/<id>.md, with a small front matter block
//   id, title, use, sources, license
// followed by the text the agent reads with skill_read. Files are read once and kept in memory.

const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '..', 'skills');
const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const cache = new Map();

function parse(text) {
  const src = String(text || '').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(src);
  const meta = {};
  if (m) {
    for (const line of m[1].split('\n')) {
      const i = line.indexOf(':');
      if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
  }
  return { meta, body: (m ? src.slice(m[0].length) : src).trim() };
}

// One skill, or null when the id is unknown or the file is missing.
function skill(id) {
  const key = String(id || '');
  if (!ID.test(key)) return null;
  if (cache.has(key)) return cache.get(key);
  let s = null;
  try {
    const { meta, body } = parse(fs.readFileSync(path.join(DIR, key + '.md'), 'utf8'));
    s = { id: key, title: meta.title || key, use: meta.use || '', sources: meta.sources || '', license: meta.license || '', text: body };
  } catch (e) { s = null; }
  cache.set(key, s);
  return s;
}

const ids = () => {
  try { return fs.readdirSync(DIR).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).filter((x) => ID.test(x)).sort(); } catch (e) { return []; }
};

module.exports = { skill, ids, parse, DIR, _clear: () => cache.clear() };
