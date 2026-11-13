'use strict';

// The library: manager presets and skills, as plain Markdown files with a small header.
//
//   app/harness/presets/*.md      a manager the lead can start: its role, how it works, the skills it brings
//   app/harness/skills/*.md       one piece of know-how (rules, methods, checks) an agent works by
//
// Built-in files are part of the harness. The user's own live in userData/extensions/presets and
// userData/extensions/skills and are marked as extensions; a file with the id of a built-in one replaces it.
// Files are read fresh (with a short cache), so an edit takes effect at the next start of an agent.
//
// Header (between two lines of ---): "key: value" per line; lists are comma separated.
//   preset: id, title, use, skills, worker_skills, level, effort, minutes, delegate, architect, reopen, tests, after
//   skill:  id, title, use, sources

const fs = require('node:fs');
const path = require('node:path');
const plugins = require('../plugins.cjs');

const BUILT_IN = { presets: path.join(__dirname, 'presets'), skills: path.join(__dirname, 'skills') };
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const LEVELS = ['low', 'medium', 'high'], EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const TTL = 3000;
const ORDER = ['idea', 'research', 'design', 'writing', 'build3d', 'logic', 'backend', 'composition', 'kritik'];
const PHASES = ['concept', 'research', 'design', 'build', 'compose', 'review'];

function extensionDir(kind) {
  try { return path.join(require('electron').app.getPath('userData'), 'extensions', kind); } catch (e) { return null; }
}

const list = (v) => String(v || '').split(',').map((x) => x.trim().toLowerCase()).filter((x) => ID_RE.test(x));
const flag = (v, dflt) => (v === undefined ? dflt : /^(true|yes|1)$/i.test(String(v).trim()));

function parse(text) {
  const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) return null;
  const head = {};
  for (const line of m[1].split(/\r?\n/)) {
    const k = /^([A-Za-z_]+)\s*:\s*(.*)$/.exec(line);
    if (k) head[k[1].toLowerCase()] = k[2].trim();
  }
  return { head, body: m[2].trim() };
}

function readDir(dir, source) {
  const out = [];
  if (!dir) return out;
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.toLowerCase().endsWith('.md')).sort(); } catch (e) { return out; }
  for (const n of names) {
    let p = null;
    try { p = parse(fs.readFileSync(path.join(dir, n), 'utf8')); } catch (e) {}
    if (!p) continue;
    const id = String(p.head.id || n.slice(0, -3)).toLowerCase();
    if (!ID_RE.test(id) || !p.body) continue;
    out.push({ id, source, head: p.head, body: p.body });
  }
  return out;
}

let cache = null, cacheAt = 0, pluginRevision = -1;
function load() {
  const revision = plugins.revision();
  if (cache && pluginRevision === revision && Date.now() - cacheAt < TTL) return cache;
  const skills = new Map(), presets = new Map();
  for (const [dir, source] of [[BUILT_IN.skills, 'harness'], [extensionDir('skills'), 'extension']]) {
    for (const f of readDir(dir, source)) {
      skills.set(f.id, { id: f.id, source: f.source, title: f.head.title || f.id, use: f.head.use || '', sources: f.head.sources || '', brain: flag(f.head.brain, false), body: f.body.slice(0, 12000) });
    }
  }
  const contributions = plugins.contributions();
  for (const skill of contributions.skills) skills.set(skill.id, { ...skill, source: 'extension' });
  for (const [dir, source] of [[BUILT_IN.presets, 'harness'], [extensionDir('presets'), 'extension']]) {
    for (const f of readDir(dir, source)) {
      const h = f.head;
      const own = list(h.skills).filter((s) => skills.has(s));
      const minutes = Number(h.minutes);
      presets.set(f.id, {
        id: f.id, source: f.source, title: h.title || f.id, use: h.use || '', body: f.body.slice(0, 12000),
        skills: own,
        workerSkills: h.worker_skills === undefined ? own : list(h.worker_skills).filter((s) => skills.has(s)),
        level: LEVELS.includes(h.level) ? h.level : 'medium',
        effort: EFFORTS.includes(h.effort) ? h.effort : 'medium',
        phase: PHASES.includes(String(h.phase || '').toLowerCase()) ? String(h.phase).toLowerCase() : 'build',
        minutes: minutes > 0 && minutes <= 120 ? minutes : 6,
        delegate: flag(h.delegate, true),      // may hand pieces to workers
        architect: flag(h.architect, false),   // writes the structure everyone builds into, and assembles the parts afterwards
        reopen: flag(h.reopen, false),         // may send work back to an agent that has finished
        tests: flag(h.tests, false),           // starts only when what it needs is finished, never on a structure alone
        after: list(h.after),                  // presets whose managers it waits for when the lead names no needs
      });
    }
  }
  for (const preset of contributions.presets) presets.set(preset.id, { ...preset, source: 'extension' });
  // The order the lead reads them in follows a job from first idea to final check; the user's own come last.
  const rank = (id) => { const i = ORDER.indexOf(id); return i < 0 ? ORDER.length : i; };
  const sorted = new Map([...presets.entries()].sort((x, y) => rank(x[0]) - rank(y[0]) || (x[0] < y[0] ? -1 : 1)));
  cache = { skills, presets: sorted }; cacheAt = Date.now(); pluginRevision = revision;
  return cache;
}

const mark = (x) => (x.plugin ? ' [plugin: ' + x.plugin + ']' : x.source === 'extension' ? ' [extension]' : '');

module.exports = {
  preset: (id) => load().presets.get(String(id || '').trim().toLowerCase()) || null,
  skill: (id) => load().skills.get(String(id || '').trim().toLowerCase()) || null,
  presets: () => [...load().presets.values()],
  skills: () => [...load().skills.values()],
  // Ids that exist, in the order given, without repeats.
  known(ids) {
    const s = load().skills, seen = new Set();
    return (Array.isArray(ids) ? ids : []).map((x) => String(x || '').trim().toLowerCase()).filter((x) => s.has(x) && !seen.has(x) && seen.add(x));
  },
  unknown(ids) {
    const s = load().skills;
    return (Array.isArray(ids) ? ids : []).map((x) => String(x || '').trim().toLowerCase()).filter((x) => x && !s.has(x));
  },
  // The skills themselves, as they are put into an agent's instructions.
  skillText(ids) {
    const s = load().skills;
    return module.exports.known(ids).map((id) => { const k = s.get(id); return '## Skill: ' + k.title + ' (' + k.id + ')\n' + k.body; }).join('\n\n');
  },
  // What the lead chooses from.
  presetList() {
    return module.exports.presets().map((p) => '- ' + p.id + ' — ' + p.title + mark(p) + ': ' + p.use +
      (p.skills.length ? ' Skills: ' + p.skills.join(', ') + '.' : '')).join('\n');
  },
  // What the lead chooses from. Brain skills only appear while Brain mode is on;
  // an id passed explicitly (a preset, a manager) is always honoured.
  skillList(ids, opts) {
    const all = module.exports.skills();
    const pick = Array.isArray(ids) ? all.filter((k) => ids.includes(k.id)) : all.filter((k) => !k.brain || Boolean(opts && opts.brain));
    return pick.map((k) => '- ' + k.id + mark(k) + ': ' + (k.use || k.title)).join('\n');
  },
  reload() { cache = null; },
  LEVELS, EFFORTS, PHASES,
};
