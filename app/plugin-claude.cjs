'use strict';

// Claude Code plugin format, read from a folder. Three shapes are understood:
//   - a plugin:      .claude-plugin/plugin.json (optional) plus commands/, agents/, skills/<name>/SKILL.md,
//                    hooks/hooks.json and .mcp.json at the plugin root, or wherever the manifest points;
//   - a skill:       a folder with a SKILL.md (the portable Agent Skills format), or skills/<name>/SKILL.md;
//   - a marketplace: .claude-plugin/marketplace.json, a catalogue of plugins that live in subfolders of the
//                    same repository (or in other GitHub repositories).
// Only files are read here; nothing is run. What Zenith cannot honour is listed in `unsupported` so that the
// approval dialog can say it, never silently dropped: hooks, HTTP/SSE MCP servers, LSP servers, output styles.

const fs = require('node:fs');
const path = require('node:path');
let YAML = null;

const LIMITS = { files: 400, text: 256 * 1024, depth: 4, json: 256 * 1024 };
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const { asList, slug } = require('./textutil.cjs');
const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const lstat = (p) => { try { return fs.lstatSync(p); } catch (e) { return null; } };

// "./skills" / "skills/x" -> a path under root, or null: absolute, parent segments and links are refused.
function under(root, rel) {
  if (typeof rel !== 'string' || !rel.trim() || rel.includes('\0')) return null;
  const clean = rel.trim().replace(/\\/g, '/').replace(/^(?:\.\/+)+/, '');
  if (!clean || clean === '.') return root;
  if (clean.startsWith('/') || /^[A-Za-z]:/.test(clean) || clean.split('/').some((s) => !s || s === '..' || s === '.')) return null;
  let at = root;
  for (const seg of clean.split('/')) {
    at = path.join(at, seg);
    const st = lstat(at);
    if (!st || st.isSymbolicLink()) return null;
  }
  return at;
}

function readText(file) {
  const st = lstat(file);
  if (!st || !st.isFile() || st.isSymbolicLink() || st.size > LIMITS.text) return null;
  try { return fs.readFileSync(file, 'utf8').replace(/^﻿/, ''); } catch (e) { return null; }
}

function readJson(file) {
  const st = lstat(file);
  if (!st) return null;
  if (!st.isFile() || st.isSymbolicLink() || st.size > LIMITS.json) throw new Error(path.basename(file) + ' is not a plain file of a sensible size.');
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch (e) { throw new Error(path.basename(file) + ' is not valid JSON: ' + e.message); }
}

// Markdown with YAML front matter. A malformed header is not fatal: the text is still the instruction.
function parseMarkdown(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(String(text));
  if (!m) return { head: {}, body: String(text).trim() };
  let head = {};
  try { YAML ||= require('yaml'); const doc = YAML.parse(m[1]); if (isObject(doc)) head = doc; } catch (e) {
    for (const line of m[1].split(/\r?\n/)) {
      const k = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line);
      if (k) head[k[1]] = k[2].trim().replace(/^["']|["']$/g, '');
    }
  }
  return { head, body: m[2].trim() };
}
const str = (v) => (typeof v === 'string' ? v.trim() : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '');
const { squash: oneLine } = require('./textutil.cjs');

// Markdown files below a folder (or one file), shortest paths first, bounded.
function markdownFiles(root, spec, opts) {
  const out = [];
  const start = under(root, spec);
  if (!start) return out;
  const walk = (dir, depth) => {
    if (out.length >= LIMITS.files || depth > LIMITS.depth) return;
    let names;
    try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    names.sort((a, b) => a.name.localeCompare(b.name));
    for (const d of names) {
      if (d.isSymbolicLink() || d.name === 'node_modules' || d.name.startsWith('.')) continue;
      const p = path.join(dir, d.name);
      if (d.isDirectory()) walk(p, depth + 1);
      else if (d.isFile() && /\.md$/i.test(d.name) && (!opts.only || opts.only.test(d.name))) out.push(p);
    }
  };
  const st = lstat(start);
  if (!st) return out;
  if (st.isFile()) { if (/\.md$/i.test(start)) out.push(start); } else walk(start, 0);
  return out;
}

const rel = (root, abs) => path.relative(root, abs).replace(/\\/g, '/');

/* ---------- MCP servers ---------- */
// .mcp.json is { mcpServers: { name: {...} } } or the map itself. A server with a command is a stdio server; one with a url
// (type http, streamable-http or sse) is reached over the network (mcp-client.cjs); a WebSocket server needs a transport Zenith does not have.
function mcpServers(root, manifest, unsupported) {
  const found = [];
  const take = (doc, where) => {
    if (!isObject(doc)) return;
    const map = isObject(doc.mcpServers) ? doc.mcpServers : doc;
    for (const [name, raw] of Object.entries(map)) {
      if (!NAME_RE.test(name) || !isObject(raw)) continue;
      const type = String(raw.type || '').toLowerCase();
      if (type === 'ws' || type === 'websocket') {
        unsupported.push('MCP server "' + name + '" is a WebSocket server (' + where + '); Zenith reaches servers over stdio, https and SSE');
        continue;
      }
      if (raw.url || type === 'http' || type === 'sse' || type === 'streamable-http') {
        // A server on the network. The address may hold ${VAR}; whether it is allowed (https) is checked when it is expanded, at start.
        const url = typeof raw.url === 'string' ? raw.url.trim() : '';
        if (!/^(?:https?:\/\/|\$\{)/i.test(url)) { unsupported.push('MCP server "' + name + '" has no usable address (' + where + ')'); continue; }
        found.push({
          name, url,
          headers: isObject(raw.headers) ? Object.fromEntries(Object.entries(raw.headers).filter(([k, v]) => typeof k === 'string' && ['string', 'number', 'boolean'].includes(typeof v)).map(([k, v]) => [k, String(v)]).slice(0, 20)) : {},
        });
        continue;
      }
      if (typeof raw.command !== 'string' || !raw.command.trim()) { unsupported.push('MCP server "' + name + '" has no command'); continue; }
      found.push({
        name,
        command: raw.command.trim(),
        args: Array.isArray(raw.args) ? raw.args.map((a) => String(a)).slice(0, 40) : [],
        env: isObject(raw.env) ? Object.fromEntries(Object.entries(raw.env).filter(([k, v]) => typeof k === 'string' && ['string', 'number', 'boolean'].includes(typeof v)).map(([k, v]) => [k, String(v)]).slice(0, 40)) : {},
        cwd: typeof raw.cwd === 'string' ? raw.cwd : '',
      });
    }
  };
  try { take(readJson(path.join(root, '.mcp.json')), '.mcp.json'); } catch (e) { unsupported.push(e.message); }
  const declared = manifest.mcpServers;
  if (typeof declared === 'string' || Array.isArray(declared)) {
    for (const spec of asList(declared)) {
      const file = under(root, spec);
      if (!file) { unsupported.push('mcpServers path "' + spec + '" is outside the plugin'); continue; }
      try { take(readJson(file), spec); } catch (e) { unsupported.push(e.message); }
    }
  } else if (isObject(declared)) take(declared, 'plugin.json');
  const seen = new Set();
  return found.filter((s) => !seen.has(s.name) && seen.add(s.name));
}

// ${CLAUDE_PLUGIN_ROOT} is the folder the plugin is installed in; ${VAR} and ${VAR:-fallback} read the
// environment of Zenith when the server starts.
function expandVars(text, vars, env) {
  return String(text).replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (all, name, fallback) => {
    if (Object.prototype.hasOwnProperty.call(vars, name)) return vars[name];
    const v = env ? env[name] : undefined;
    return v !== undefined && v !== '' ? v : fallback !== undefined ? fallback : '';
  });
}
function launch(server, root, env) {
  const vars = { CLAUDE_PLUGIN_ROOT: root };
  const fix = (s) => expandVars(s, vars, env || process.env);
  // A server on the network has an address and headers instead of a program; a token comes from the environment as ${TOKEN}.
  if (server.url) return { command: '', args: [], env: {}, cwd: '', url: fix(server.url), headers: Object.fromEntries(Object.entries(server.headers || {}).map(([k, v]) => [k, fix(v)])) };
  return {
    command: fix(server.command),
    args: server.args.map(fix),
    env: Object.fromEntries(Object.entries(server.env).map(([k, v]) => [k, fix(v)])),
    cwd: server.cwd ? fix(server.cwd) : '',
  };
}

/* ---------- a plugin folder ---------- */
// Hooks: { "hooks": { "PreToolUse": [ { "matcher": "Write|Edit", "hooks": [ { "type": "command", "command": "...", "timeout": 10 } ] } ] } }.
// Zenith runs the command hooks of two events, before and after a tool call (app/hooks.cjs); the other events (a session starting,
// the user's prompt, a stop) and other kinds of hook have no place in it and are reported as not running.
const HOOK_EVENTS = new Set(['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'UserPromptSubmit', 'Stop', 'SubagentStop', 'TeammateIdle', 'TaskCompleted', 'SessionStart', 'SessionEnd', 'Notification', 'PreCompact', 'PermissionRequest']);
function hookEntries(root, manifest, unsupported) {
  let n = 0, skipped = 0;
  const list = [];
  const take = (doc) => {
    const h = isObject(doc) && isObject(doc.hooks) ? doc.hooks : doc;
    if (!isObject(h)) return;
    for (const [event, groups] of Object.entries(h)) {
      for (const g of Array.isArray(groups) ? groups : [groups]) {
        n++;
        // a command, or a prompt that a model answers (type "prompt"), or the same with the read-only tools to look things up (type "agent")
        const usable = (x) => isObject(x) && ((x.type === 'command' && typeof x.command === 'string' && x.command.trim()) || ((x.type === 'prompt' || x.type === 'agent') && typeof x.prompt === 'string' && x.prompt.trim()));
        const commands = isObject(g) && Array.isArray(g.hooks) ? g.hooks.filter(usable) : [];
        if (!HOOK_EVENTS.has(event) || !commands.length) { skipped++; continue; }
        for (const x of commands.slice(0, 8)) {
          const timeout = Math.min(120, Math.max(1, Math.round(Number(x.timeout)) || 30));
          const matcher = str(g.matcher).slice(0, 200);
          if (x.type === 'command') list.push({ event, matcher, command: x.command.trim().slice(0, 2000), timeout });
          else list.push({ event, matcher, kind: x.type, command: '', prompt: x.prompt.trim().slice(0, 4000), timeout });
        }
      }
    }
  };
  try { take(readJson(path.join(root, 'hooks', 'hooks.json'))); } catch (e) { /* unreadable hooks are not worth a failure */ }
  for (const spec of asList(manifest.hooks)) {
    const file = under(root, spec);
    if (file) { try { take(readJson(file)); } catch (e) { /* ignore */ } }
  }
  if (isObject(manifest.hooks)) take(manifest.hooks);
  if (skipped) unsupported.push('hooks (' + skipped + ' entr' + (skipped === 1 ? 'y' : 'ies') + '): Zenith runs the hooks (commands, prompts and agents) of PreToolUse, PostToolUse, PostToolUseFailure, UserPromptSubmit, Stop, SubagentStop, TeammateIdle, TaskCompleted, SessionStart, SessionEnd, Notification, PreCompact and PermissionRequest only, so these never run');
  return { n, list: list.slice(0, 32) };
}

// What a plugin folder contributes. `extra` is the plugin's entry in a marketplace, which may carry the same
// fields as plugin.json (and, with strict:false, instead of it).
function readPlugin(root, extra) {
  const unsupported = [];
  let manifest = {};
  const mfile = path.join(root, '.claude-plugin', 'plugin.json');
  const hasManifest = Boolean(lstat(mfile));
  if (hasManifest) { const doc = readJson(mfile); if (isObject(doc)) manifest = doc; }
  // The marketplace entry supplies what plugin.json leaves out; plugin.json wins where both speak.
  if (isObject(extra)) {
    const { name: ignored, source: ignoredSource, ...fields } = extra;
    manifest = { ...fields, ...manifest, name: manifest.name || extra.name };
  }

  const skills = [], commands = [], agents = [];
  // A marketplace entry with "strict": false is the whole definition of its plugin: what it lists is all there is, so the
  // folders Claude Code scans by default (skills/, commands/, agents/) are not scanned for that kind of part.
  const only = (key) => isObject(extra) && extra.strict === false && extra[key] !== undefined;
  const skillDirs = only('skills') ? asList(manifest.skills) : ['skills', ...asList(manifest.skills)];
  const seenFile = new Set();
  const addSkill = (abs, fallback) => {
    if (seenFile.has(abs) || skills.length >= LIMITS.files) return;
    seenFile.add(abs);
    const text = readText(abs);
    if (!text) return;
    const { head, body } = parseMarkdown(text);
    if (!body) return;
    const name = str(head.name) || fallback;
    const dir = path.dirname(abs);
    const extras = fs.existsSync(dir) ? (() => { try { return fs.readdirSync(dir).filter((n) => n !== path.basename(abs) && !n.startsWith('.')).length; } catch (e) { return 0; } })() : 0;
    skills.push({ id: slug(name) || slug(fallback) || 'skill', title: oneLine(name, 120), use: oneLine(head.description || head.when_to_use || '', 600), body, file: rel(root, abs), dir: rel(root, dir) || '.', extras });
  };
  if (!only('skills') && lstat(path.join(root, 'SKILL.md'))) addSkill(path.join(root, 'SKILL.md'), str(manifest.name) || path.basename(root));
  for (const spec of skillDirs) {
    for (const abs of markdownFiles(root, spec, { only: /^SKILL\.md$/i })) addSkill(abs, path.basename(path.dirname(abs)));
  }

  for (const spec of only('commands') ? asList(manifest.commands) : ['commands', ...asList(manifest.commands)]) {
    for (const abs of markdownFiles(root, spec, {})) {
      const text = readText(abs);
      if (!text) continue;
      const { head, body } = parseMarkdown(text);
      if (!body) continue;
      const base = under(root, spec);
      const nested = base && lstat(base) && lstat(base).isDirectory() ? rel(base, abs).replace(/\.md$/i, '').split('/').join(':') : path.basename(abs, '.md');
      const name = str(head.name) || nested;
      if (commands.some((c) => c.name === name)) continue;
      commands.push({ id: slug(name), name, use: oneLine(head.description || '', 600), body, hint: oneLine(head['argument-hint'] || '', 120), file: rel(root, abs) });
    }
  }

  for (const spec of only('agents') ? asList(manifest.agents) : ['agents', ...asList(manifest.agents)]) {
    for (const abs of markdownFiles(root, spec, {})) {
      const text = readText(abs);
      if (!text) continue;
      const { head, body } = parseMarkdown(text);
      if (!body) continue;
      const name = str(head.name) || path.basename(abs, '.md');
      if (agents.some((a) => a.name === name)) continue;
      agents.push({ id: slug(name), name, use: oneLine(head.description || '', 600), body, model: str(head.model).toLowerCase(), file: rel(root, abs) });
    }
  }

  const servers = mcpServers(root, manifest, unsupported);
  const { n: hooks, list: hookList } = hookEntries(root, manifest, unsupported);
  if (manifest.lspServers) unsupported.push('LSP servers: Zenith has none');
  if (manifest.outputStyles) unsupported.push('output styles: Zenith has none');

  const rootSkill = !only('skills') && lstat(path.join(root, 'SKILL.md')) && !hasManifest && !commands.length && !agents.length && !servers.length;
  const any = hasManifest || skills.length || commands.length || agents.length || servers.length || hooks || isObject(extra);
  if (!any) return null;
  const name = str(manifest.name) || (rootSkill && skills[0] ? skills[0].title : '') || path.basename(root);
  return {
    layout: rootSkill ? 'skill' : 'plugin',
    manifest: {
      name: NAME_RE.test(name) ? name : slug(name) || 'plugin',
      displayName: str(manifest.displayName) || name,
      version: /^\d+\.\d+\.\d+/.test(str(manifest.version)) ? str(manifest.version) : '0.0.0',
      description: oneLine(manifest.description || (skills[0] && skills[0].use) || '', 1000),
      author: isObject(manifest.author) ? str(manifest.author.name) : str(manifest.author),
      license: str(manifest.license),
      homepage: str(manifest.homepage),
    },
    skills, commands, agents, mcp: servers, hooks, hookList, unsupported,
    counts: { skills: skills.length, commands: commands.length, agents: agents.length, mcp: servers.length },
  };
}

/* ---------- a marketplace ---------- */
function repoOf(url) {
  const m = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(String(url || '').trim());
  return m ? m[1] + '/' + m[2] : '';
}
// A branch or tag and a folder named by a catalogue are handed to git and the file system: only plain names pass.
function github(repo, raw) {
  const ref = str(raw.ref), folder = str(raw.path).replace(/^(?:\.\/+)+/, '').replace(/\/+$/, '');
  if (ref && (!/^[A-Za-z0-9._\/-]{1,200}$/.test(ref) || ref.startsWith('-') || ref.split('/').some((x) => !x || x === '.' || x === '..'))) return { kind: 'unsupported', why: 'the branch or tag "' + oneLine(ref, 60) + '" is not a plain name' };
  if (folder && (folder.startsWith('/') || /^[A-Za-z]:/.test(folder) || /[\u0000-\u001f\u007f\\]/.test(folder) || folder.split('/').some((x) => !x || x === '.' || x === '..'))) return { kind: 'unsupported', why: 'the folder "' + oneLine(folder, 60) + '" is not a path inside the repository' };
  return { kind: 'github', repo, ref, path: folder };
}

// "./x" is relative to the repository; a bare name ("x") is relative to metadata.pluginRoot, when there is one.
function sourceOf(raw, pluginRoot) {
  if (typeof raw === 'string') {
    const text = raw.trim().replace(/\\/g, '/');
    const explicit = text === '.' || text.startsWith('./');
    const bare = !explicit && Boolean(pluginRoot) && /^[A-Za-z0-9_][A-Za-z0-9_./-]*$/.test(text);
    if (!explicit && !bare) return { kind: 'unsupported', why: 'source "' + oneLine(raw, 80) + '" is not a path inside the repository' };
    const p = [bare ? pluginRoot : '', text.replace(/^(?:\.\/+)+/, '').replace(/^\.$/, '')].filter(Boolean).join('/').replace(/\/+/g, '/').replace(/\/+$/, '');
    if (p.split('/').some((s) => s === '..' || s === '.')) return { kind: 'unsupported', why: 'the source path leaves the repository' };
    return { kind: 'path', path: p };
  }
  if (!isObject(raw)) return { kind: 'unsupported', why: 'no source' };
  const kind = String(raw.source || '').toLowerCase();
  if (kind === 'github') {
    const repo = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(String(raw.repo || '')) ? String(raw.repo) : '';
    return !repo ? { kind: 'unsupported', why: 'a GitHub source without a valid repo' } : github(repo, raw);
  }
  if (kind === 'url' || kind === 'git' || kind === 'git-subdir') {
    const repo = repoOf(raw.url);
    return !repo ? { kind: 'unsupported', why: 'only GitHub repositories can be installed (this one is ' + oneLine(raw.url, 80) + ')' } : github(repo, raw);
  }
  return { kind: 'unsupported', why: 'a "' + kind + '" source, which Zenith cannot install' };
}

function readMarketplace(root) {
  const file = path.join(root, '.claude-plugin', 'marketplace.json');
  const doc = readJson(file);
  if (!doc) return null;
  if (!isObject(doc) || !Array.isArray(doc.plugins)) throw new Error('marketplace.json has no plugins list.');
  const pluginRoot = isObject(doc.metadata) && typeof doc.metadata.pluginRoot === 'string' ? doc.metadata.pluginRoot.trim().replace(/\\/g, '/').replace(/^(?:\.\/+)+/, '').replace(/\/+$/, '') : '';
  const plugins = [];
  for (const raw of doc.plugins.slice(0, 500)) {
    if (!isObject(raw) || !NAME_RE.test(String(raw.name || ''))) continue;
    plugins.push({
      name: raw.name,
      description: oneLine(raw.description || '', 400),
      version: str(raw.version),
      category: str(raw.category),
      source: sourceOf(raw.source, pluginRoot),
      entry: raw,
    });
  }
  return { name: str(doc.name) || 'marketplace', description: oneLine((isObject(doc.metadata) && doc.metadata.description) || doc.description || '', 400), plugins };
}

// Does this folder look like a Claude plugin or a skill at all (before reading it in full)?
function looksLikePlugin(root) {
  if (lstat(path.join(root, '.claude-plugin', 'plugin.json')) || lstat(path.join(root, 'SKILL.md')) || lstat(path.join(root, '.mcp.json'))) return true;
  for (const d of ['commands', 'agents', 'skills']) { const st = lstat(path.join(root, d)); if (st && st.isDirectory()) return true; }
  return Boolean(lstat(path.join(root, 'hooks', 'hooks.json')));
}

module.exports = { readPlugin, readMarketplace, looksLikePlugin, launch, expandVars, NAME_RE };
