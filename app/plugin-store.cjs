'use strict';

// Native plugin store: GitHub plugin repositories are staged under userData/plugins, validated, shown
// to the user for explicit approval, then handed to the runtime through activate()/deactivate().
// Accepted URLs: https://github.com/<owner>/<repo>[.git] and .../tree/<ref>. Credentials, query
// strings, fragments, other hosts and local paths are rejected; cloning uses execFile (no shell),
// no inherited GIT_* configuration, no hooks and no submodules.
//
// Dependencies: installed only by a resolved npm CLI, from a clean temporary package directory, with
// --ignore-scripts, registry.npmjs.org, empty user/global config and no inherited NODE_OPTIONS.
// Repository .npmrc files and non-registry dependency specs are refused. Without an npm CLI the
// install fails with an actionable error rather than installing insecurely.

const fs = require('node:fs');
const path = require('node:path');
const { writeJson } = require('./fsutil.cjs');
const cryptoMod = require('./textutil.cjs').lazy(() => require('node:crypto'));
let _https = null;
const httpsMod = () => (_https ||= require('node:https'));
let _execFile = null;
const execFileFn = () => (_execFile ||= require('node:child_process').execFile);

const getClaude = require('./textutil.cjs').lazy(() => require('./plugin-claude.cjs'));

const LIMITS = { manifest: 256 * 1024, config: 64 * 1024, files: 5000, bytes: 64 * 1024 * 1024, modules: 512 * 1024 * 1024 };
// 'mcp' marks a record that IS an MCP server (no files); 'mcp-servers' is a plugin that starts some.
const CAPABILITIES = ['code', 'skills', 'instructions', 'tools', 'styles', 'renderer', 'presets', 'mcp', 'mcp-servers', 'hooks', 'provider'];
const KINDS = ['zenith', 'dsh', 'claude', 'skill', 'mcp'];
const STATUSES = ['enabled', 'disabled', 'error'];
const ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$/;
const NAME_RE = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;
const SEGMENT_RE = /^[A-Za-z0-9_.-]+$/;
const VERSION_RE = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
// Registry version ranges only: no git, file:, link:, workspace:, npm: aliases or URLs.
const VERSION_RANGE_RE = /^[\^~<>=*v0-9A-Za-z.+ -]+$/;
const WARNING = 'This plugin runs trusted third-party code and has full local access: it can read and change your files and run commands as you. Only install plugins you trust.';

const listOf = (v) => (typeof v === 'string' ? [v] : Array.isArray(v) ? v : []);
const caret = (c) => (typeof c === 'function' ? c : null);
// activate() may answer { warning }: the plugin runs, but part of it did not start. It stays visible, not an error state.
const warnOf = (rec, result) => { if (result && typeof result === 'object' && typeof result.warning === 'string' && result.warning) rec.error = result.warning.slice(0, 2000); else if (rec.status === 'enabled') rec.error = null; };
const call = (fn, arg) => { try { if (fn) fn(arg); } catch (e) { /* UI callbacks never break the store */ } };
const progress = (fn, message) => { try { if (fn) fn({ message }); } catch (e) { /* ignored */ } };
const clone = (o) => JSON.parse(JSON.stringify(o));

/* ---------- repository URLs ---------- */
function parseRepository(input) {
  const bad = (why) => { throw new Error('Invalid repository URL: ' + why); };
  if (typeof input !== 'string' || !input.trim()) bad('empty value');
  const raw = input.trim();
  if (/[\u0000- \u007f]/.test(raw)) bad('contains whitespace or control characters');
  if (raw.includes('\\') || raw.includes('..')) bad('contains a backslash or dot-dot path');
  let u;
  try { u = new URL(raw); } catch (e) { return bad('not an https://github.com URL'); }
  if (u.protocol !== 'https:') bad('only https:// GitHub URLs are accepted');
  if (u.username || u.password) bad('credentials must not be in the URL');
  if (u.port || !/^https:\/\/github\.com(?=[/?#]|$)/i.test(raw.split('#')[0].split('?')[0])) bad('only github.com on the default port is accepted');
  if (u.search) bad('query strings are not accepted');
  if (u.hash) bad('fragments are not accepted');
  if (u.hostname.toLowerCase() !== 'github.com') bad('only github.com is accepted');
  let segs = u.pathname.split('/').slice(1);
  if (segs.length > 1 && segs[segs.length - 1] === '') segs = segs.slice(0, -1);
  for (const s of segs) if (!SEGMENT_RE.test(s)) bad('path contains unsupported characters');
  if (segs.length !== 2 && !(segs.length >= 4 && segs[2] === 'tree')) bad('expected /owner/repo or /owner/repo/tree/<ref>');
  const owner = segs[0];
  let repo = segs[1];
  if (repo.endsWith('.git')) repo = repo.slice(0, -4);
  if (!owner || !repo || owner === '.' || owner === '..' || repo === '.' || repo === '..') bad('missing owner or repository');
  if (owner.length > 100 || repo.length > 100 || owner.startsWith('-') || repo.startsWith('-')) bad('unsafe owner or repository name');
  let ref = null;
  if (segs.length > 2) {
    ref = segs.slice(3).join('/');
    if (!ref || ref.length > 200 || ref.startsWith('-') || ref.split('/').some((s) => !s || s === '.' || s === '..')) bad('unsafe git reference');
  }
  return { owner, repo, ref, url: 'https://github.com/' + owner + '/' + repo };
}

// `part` tells apart several plugins of one repository: a marketplace entry or a folder of the repository.
function idFor(repo, part) {
  const extra = part ? String(part).toLowerCase() : '';
  const canonical = (repo.owner + '/' + repo.repo).toLowerCase() + (extra ? '#' + extra : '');
  const base = (repo.owner + '-' + repo.repo + (extra ? '-' + extra : '')).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'plugin';
  return base.replace(/-+$/g, '') + '-' + cryptoMod().createHash('sha256').update(canonical).digest('hex').slice(0, 8);
}

/* ---------- staging validation ---------- */
function safeRelative(p) {
  if (typeof p !== 'string' || !p || p.length > 300) return false;
  if (p.startsWith('/') || p.startsWith('\\') || /^[A-Za-z]:/.test(p) || p.includes('\\') || p.includes('\0')) return false;
  return p.split('/').every((s) => s && s !== '.' && s !== '..');
}
function inside(root, p) {
  const rel = path.relative(root, p);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : null;
}
// Rejects symlinks/junctions that resolve outside the plugin, odd file types, too many files and too
// much data. A repository may not ship node_modules (install rejects it), so everything in a staged
// copy is counted. On disk afterwards, only this store's own node_modules is exempt from the size
// bounds (it has its own limit); its links must still resolve inside the plugin.
function inspectTree(root, allowModules) {
  let files = 0, bytes = 0;
  const modulesDir = path.join(root, 'node_modules');
  const walk = (dir, exempt) => {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) {
        // npm's .bin links live in the store-installed node_modules; everything else must be a real file.
        if (!exempt) throw new Error('Repository contains a symlink or junction (' + path.relative(root, p) + '); plugins may not link outside their folder.');
        let real;
        try { real = fs.realpathSync(p); } catch (e) { throw new Error('Installed dependency contains a broken link (' + path.relative(root, p) + ').'); }
        if (!inside(root, real)) throw new Error('Installed dependency links outside the plugin (' + path.relative(root, p) + ').');
        continue;
      }
      if (st.isDirectory()) { walk(p, exempt || (allowModules && p === modulesDir)); continue; }
      if (!st.isFile()) throw new Error('Repository contains an unsupported file type (' + path.relative(root, p) + ').');
      if (exempt) continue;
      files++; bytes += st.size;
      if (files > LIMITS.files) throw new Error('Repository has too many files (limit ' + LIMITS.files + ').');
      if (bytes > LIMITS.bytes) throw new Error('Repository is too large (limit ' + Math.round(LIMITS.bytes / 1048576) + ' MB).');
    }
  };
  walk(root, false);
  return { files, bytes };
}
// Declared paths are always relative to the repository root. The repository root itself ('.') is a
// valid directory reference, used by dsh manifests that declare powers without separate files.
// A leading "./" is the same place and is common in dsh manifests, so it is normalised away.
function declaredFile(root, rel, field, kind) {
  if (typeof rel === 'string' && rel.startsWith('./')) rel = rel.replace(/^(?:\.\/+)+/, '') || '.';
  if (rel === '.') {
    if (kind === 'file') throw new Error('Manifest field "' + field + '" must name a file, not the repository root.');
    return '.';
  }
  if (!safeRelative(rel)) throw new Error('Manifest field "' + field + '" must be a safe relative path inside the repository.');
  const p = path.join(root, ...rel.split('/'));
  if (!inside(root, p)) throw new Error('Manifest field "' + field + '" points outside the repository.');
  let st;
  try { st = fs.lstatSync(p); } catch (e) { throw new Error('Manifest field "' + field + '" points to a missing file: ' + rel); }
  if (st.isSymbolicLink()) throw new Error('Manifest field "' + field + '" is a symlink or junction: ' + rel);
  if (kind === 'file' && !st.isFile()) throw new Error('Manifest field "' + field + '" must be a file: ' + rel);
  if (!st.isFile() && !st.isDirectory()) throw new Error('Manifest field "' + field + '" has an unsupported type: ' + rel);
  return rel;
}
function stringArray(value, field) {
  const arr = listOf(value);
  if (value !== undefined && !arr.length) throw new Error('Manifest field "' + field + '" must be a string or an array of strings.');
  if (arr.length > 200) throw new Error('Manifest field "' + field + '" lists too many entries.');
  for (const item of arr) if (typeof item !== 'string' || !item.trim() || item.length > 300) throw new Error('Manifest field "' + field + '" has an invalid entry.');
  return arr;
}
// A renderer is evaluated as a function(api) expression; inline ones are functions or arrows.
// A file path can never look like this, so the two forms cannot be confused.
const isRendererScript = (v) => typeof v === 'string' && (/^\s*\(?\s*(?:async\s+)?function\b/.test(v) || v.includes('=>'));

const NOT_A_PLUGIN = 'Not a Zenith plugin: it has no "zenith" or "dsh" manifest in package.json and no Claude Code plugin or skill layout (.claude-plugin/plugin.json, skills/, commands/, agents/, .mcp.json or SKILL.md).';

// A Claude Code plugin, an Agent Skill or a folder of them: no package.json needed, nothing installed from npm.
function inspectClaude(root, extra) {
  const found = getClaude().readPlugin(root, extra);
  if (!found) throw new Error(NOT_A_PLUGIN);
  const caps = new Set();
  if (found.skills.length || found.commands.length) caps.add('skills');
  if (found.agents.length) caps.add('presets');
  if (found.mcp.length) caps.add('mcp-servers');
  if (found.hookList.length) caps.add('hooks');
  if (!caps.size) {
    throw new Error('Nothing in this plugin can run in Zenith: it has no skills, commands, agents, MCP servers or tool hooks' + (found.unsupported.length ? ' (' + found.unsupported.slice(0, 3).join('; ') + ')' : '') + '.');
  }
  return {
    kind: found.layout === 'skill' ? 'skill' : 'claude',
    manifest: { ...found.manifest, claude: { layout: found.layout, counts: found.counts } },
    capabilities: CAPABILITIES.filter((c) => caps.has(c)),
    entry: null, dependencies: {}, notes: found.unsupported.slice(0, 12),
    runsCode: found.mcp.length > 0 || found.hookList.some((h) => h.command),
    hooks: found.hookList.map((h) => (h.kind ? { event: h.event, matcher: h.matcher, command: '', kind: h.kind, prompt: h.prompt.slice(0, 300) } : { event: h.event, matcher: h.matcher, command: h.command.slice(0, 300) })),
    servers: found.mcp.map((s) => (s.url
      ? { name: s.name, url: s.url, headers: Object.keys(s.headers || {}) }
      : { name: s.name, command: [s.command, ...s.args].join(' ').slice(0, 300) })),
    counts: found.counts,
  };
}

function inspectPackage(root, extra) {
  let pkg = null;
  try {
    const st = fs.lstatSync(path.join(root, 'package.json'));
    if (st.isFile() && !st.isSymbolicLink() && st.size <= LIMITS.manifest) pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  } catch (e) { pkg = null; }
  const native = Boolean(pkg) && typeof pkg === 'object' && (pkg.zenith !== undefined || pkg.dsh !== undefined);
  if (!native && (extra || getClaude().looksLikePlugin(root))) return inspectClaude(root, extra);
  return inspectNative(root);
}

// Reads and validates package.json; returns {manifest, capabilities, entry, dependencies, config}.
function inspectNative(root) {
  const pkgPath = path.join(root, 'package.json');
  let st;
  try { st = fs.lstatSync(pkgPath); } catch (e) { throw new Error('package.json is missing. ' + NOT_A_PLUGIN); }
  if (st.isSymbolicLink()) throw new Error('package.json may not be a symlink or junction.');
  if (!st.isFile()) throw new Error('package.json is not a regular file.');
  if (st.size > LIMITS.manifest) throw new Error('package.json is too large (limit ' + Math.round(LIMITS.manifest / 1024) + ' KB).');
  let pkg;
  try { pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')); } catch (e) { throw new Error('package.json is not valid JSON: ' + e.message); }
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) throw new Error('package.json must contain a JSON object.');
  if (typeof pkg.name !== 'string' || !NAME_RE.test(pkg.name) || pkg.name.length > 214) throw new Error('package.json "name" must be a valid package name.');
  if (typeof pkg.version !== 'string' || !VERSION_RE.test(pkg.version)) throw new Error('package.json "version" must be a semantic version.');
  if (pkg.description !== undefined && typeof pkg.description !== 'string') throw new Error('package.json "description" must be a string.');
  if (pkg.description && pkg.description.length > 1000) throw new Error('package.json "description" is too long.');

  const zen = pkg.zenith, dsh = pkg.dsh;
  if (zen === undefined && dsh === undefined) throw new Error(NOT_A_PLUGIN);
  if (zen !== undefined && (!zen || typeof zen !== 'object' || Array.isArray(zen))) throw new Error('package.json "zenith" must be an object.');
  if (dsh !== undefined && (!dsh || typeof dsh !== 'object' || Array.isArray(dsh))) throw new Error('package.json "dsh" must be an object.');

  const declared = new Set();
  let entry = null;
  const claim = (rel, field, kind, cap) => {
    const checked = declaredFile(root, rel, field, kind);
    declared.add(cap);
    return checked;
  };
  // The runtime accepts a renderer as a file inside the plugin or as an inline function(api)
  // expression; the installer must accept both. A path never contains "=>" nor starts with function.
  const claimRenderer = (value, field) => {
    const text = typeof value === 'string' ? value : String(value);
    try { claim(text, field, 'file', 'renderer'); return; }
    catch (e) {
      if (typeof value !== 'string' || !isRendererScript(text)) throw e;
      if (text.length > LIMITS.config) throw new Error('Manifest field "' + field + '" is too large.');
      declared.add('renderer');
    }
  };
  if (zen) {
    if (zen.main !== undefined) entry = claim(String(zen.main), 'zenith.main', 'file', 'code');
    if (zen.renderer !== undefined) claimRenderer(zen.renderer, 'zenith.renderer');
    for (const [field, cap] of [['skills', 'skills'], ['presets', 'presets'], ['instructions', 'instructions'], ['styles', 'styles']]) {
      for (const rel of stringArray(zen[field], 'zenith.' + field)) claim(rel, 'zenith.' + field, 'any', cap);
    }
    if (zen.config !== undefined) {
      if (!zen.config || typeof zen.config !== 'object' || Array.isArray(zen.config)) throw new Error('"zenith.config" must be an object.');
      if (JSON.stringify(zen.config).length > LIMITS.config) throw new Error('"zenith.config" is too large.');
    }
  }
  if (dsh) {
    const dshEntry = dsh.main !== undefined ? dsh.main : pkg.main;
    if (dshEntry !== undefined) entry = claim(String(dshEntry), 'dsh main', 'file', 'code');
    if (dsh.bundle !== undefined) {
      // Cordis/Dsh bundles are YAML inserts applied by the runtime adapter; they declare no main.
      if (!dsh.bundle || typeof dsh.bundle !== 'object' || Array.isArray(dsh.bundle)) throw new Error('"dsh.bundle" must be an object.');
      if (dsh.bundle.patch !== undefined) claim(String(dsh.bundle.patch), 'dsh.bundle.patch', 'file', 'code');
    }
    for (const [field, cap] of [['skills', 'skills'], ['presets', 'presets'], ['instructions', 'instructions'], ['styles', 'styles']]) {
      for (const rel of stringArray(dsh[field], 'dsh.' + field)) claim(rel, 'dsh.' + field, 'any', cap);
    }
    if (dsh.renderer !== undefined) claimRenderer(dsh.renderer, 'dsh.renderer');
    if (Array.isArray(dsh.tools) || typeof dsh.tools === 'string') {
      for (const rel of stringArray(dsh.tools, 'dsh.tools')) claim(rel, 'dsh.tools', 'any', 'tools');
    } else if (dsh.tools !== undefined) {
      // dsh plugins may declare their tool subset inline instead of in separate files.
      if (!dsh.tools || typeof dsh.tools !== 'object' || JSON.stringify(dsh.tools).length > LIMITS.config) throw new Error('"dsh.tools" must be an object, a path or a list of paths.');
      declared.add('tools');
    }
  }
  if (!declared.size) throw new Error('Not a Zenith plugin: the manifest declares no entry point, tools, skills, instructions, styles or presets.');

  if (pkg.workspaces !== undefined) throw new Error('package.json "workspaces" is not supported for plugins.');
  const deps = {};
  for (const field of ['dependencies', 'optionalDependencies']) {
    const d = pkg[field];
    if (d === undefined) continue;
    if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('package.json "' + field + '" must be an object.');
    for (const [name, spec] of Object.entries(d)) {
      if (!NAME_RE.test(name) || name.length > 214) throw new Error('Invalid dependency name in package.json: ' + name);
      if (typeof spec !== 'string' || !spec.trim() || spec.length > 100 || !VERSION_RANGE_RE.test(spec)) {
        throw new Error('Dependency "' + name + '" must use a plain registry version range; git, file, workspace, alias and URL specs are refused.');
      }
      deps[name] = spec;
    }
  }
  if (fs.existsSync(path.join(root, '.npmrc'))) throw new Error('Repository contains .npmrc; npm configuration from a plugin is refused.');
  // A DeepSeek Harness model provider (an adapter on the llm service) is a different thing from a tool plugin.
  const peers = pkg.peerDependencies && typeof pkg.peerDependencies === 'object' ? Object.keys(pkg.peerDependencies) : [];
  if (dsh && (peers.includes('@deepseek-ai/dsh-llm') || listOf(pkg.keywords).includes('llm-provider'))) declared.add('provider');
  const notes = [];
  if (dsh && dsh.client && !(zen && zen.renderer) && dsh.renderer === undefined) notes.push('Its browser UI (dsh.client: settings page, dashboard) is not shown in Zenith; only the part that runs here is used.');
  if (dsh && dsh.bundle) notes.push('A DeepSeek Harness bundle: Zenith supplies the agents, tools and llm services; others (credentials, commands, web server) are not available, so those features stay off.');
  return {
    kind: dsh && !zen ? 'dsh' : 'zenith', manifest: pkg, capabilities: CAPABILITIES.filter((c) => declared.has(c)), entry, dependencies: deps,
    notes, runsCode: true, servers: [], counts: {},
  };
}

/* ---------- file removal ---------- */
// Electron's recursive remove can refuse a fresh .git folder on Windows (EPERM on the directory),
// and a read-only file inside a repository or an installed dependency can stop a plain remove too.
// A fallback deletes bottom-up, clears a read-only bit when needed and never follows a link.
function clearReadOnly(target) {
  try {
    const st = fs.lstatSync(target);
    if (!st.isSymbolicLink() && !(st.mode & 0o200)) fs.chmodSync(target, st.isDirectory() ? 0o777 : 0o666);
  } catch (e) { /* best effort */ }
}
function removeTreeManual(target) {
  const st = fs.lstatSync(target);
  if (st.isSymbolicLink()) {
    // A link itself is removed, never what it points at. A directory junction needs rmdir, not unlink.
    try { fs.unlinkSync(target); } catch (e) { if (e.code === 'EPERM' || e.code === 'EISDIR' || e.code === 'EACCES') fs.rmdirSync(target); else throw e; }
    return;
  }
  if (st.isDirectory()) {
    for (const name of fs.readdirSync(target)) removeTreeManual(path.join(target, name));
    clearReadOnly(target);
    fs.rmdirSync(target);
    return;
  }
  try { fs.unlinkSync(target); } catch (e) {
    if (e.code !== 'EPERM' && e.code !== 'EACCES') throw e;
    clearReadOnly(target);
    fs.unlinkSync(target);
  }
}
function removeTree(target) {
  try { fs.rmSync(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 120 }); }
  catch (e) {
    if (!['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY'].includes(e.code)) throw e;
    try { removeTreeManual(target); } catch (again) { if (again.code !== 'ENOENT') throw again; }
  }
}

/* ---------- git ---------- */
const gitEnv = (configFile) => {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^GIT_/i.test(k)) env[k] = v;
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.GIT_CONFIG_GLOBAL = configFile;
  env.GIT_TERMINAL_PROMPT = '0';
  env.GIT_ASKPASS = '';
  env.GIT_SSH_COMMAND = 'false';
  env.GCM_INTERACTIVE = 'never';
  return env;
};
const runGit = (args, opts) => new Promise((resolve, reject) => {
  const { input, ...rest } = opts || {};
  const child = execFileFn()('git', args, { timeout: 180000, maxBuffer: 4 * 1024 * 1024, windowsHide: true, shell: false, ...rest }, (err, stdout, stderr) => {
    if (err) reject(new Error(String(stderr || err.message || 'git failed').trim().split('\n').slice(-3).join(' ').slice(0, 400)));
    else resolve(String(stdout || '').trim());
  });
  if (input !== undefined && child.stdin) { child.stdin.on('error', () => {}); child.stdin.end(input); }
});

// The path of a sparse-checkout line that matches this literal file or folder and what is inside it.
// Glob characters are escaped: a repository chooses WHICH paths to fetch, never a pattern.
const sparseLiteral = (rel, dir) => '/' + String(rel).replace(/^\/+|\/+$/g, '').replace(/[\\*?[\]]/g, '\\$&').replace(/^([#!])/, '\\$1') + (dir ? '/' : '');

// A blobless, depth-1 checkout that is grown in steps: first the manifest files, then only what the plugin
// needs. A 3 GB monorepo that holds a plugin in one folder costs a few MB instead of the lot. Used only for
// real installs; tests hand the store a downloader instead.
async function gitCheckout(repo, dest, staging, cloneUrl) {
  const configFile = path.join(staging, '.gitconfig-empty');
  fs.writeFileSync(configFile, '');
  const env = gitEnv(configFile);
  const base = ['-c', 'core.hooksPath=' + path.join(staging, '.git-no-hooks'), '-c', 'core.symlinks=false'];
  const args = [...base, 'clone', '--depth', '1', '--single-branch', '--no-tags', '--no-recurse-submodules', '--filter=blob:none', '--no-checkout'];
  if (repo.ref) args.push('--branch', repo.ref);
  args.push('--', cloneUrl || repo.url, dest);
  await runGit(args, { cwd: staging, env });
  let commit = null;
  try { commit = await runGit(['-C', dest, 'rev-parse', 'HEAD'], { cwd: staging, env }); } catch (e) { commit = null; }
  const wanted = [];
  return {
    commit,
    // Make these paths present as well (cumulative); each is a ready sparse-checkout line.
    async fetch(patterns) {
      for (const p of patterns) if (!wanted.includes(p)) wanted.push(p);
      const lines = wanted;
      await runGit([...base, '-C', dest, 'sparse-checkout', 'set', '--no-cone', '--stdin'], { cwd: staging, env, input: lines.join('\n') + '\n' });
      await runGit([...base, '-C', dest, 'checkout', '-q', 'HEAD'], { cwd: staging, env });
    },
    // The checkout metadata is not plugin content: drop it before validation so it cannot bloat the tree.
    finish() { removeTree(path.join(dest, '.git')); },
  };
}

// "tree/<ref>/<folder>": a branch name may itself contain slashes, so the longest name the repository really
// has decides where the folder starts. Only asked when the link has more than a ref in it.
async function resolveTree(repo, staging, cloneUrl) {
  if (!repo.ref) return { ref: null, subdir: '' };
  const segs = repo.ref.split('/');
  if (segs.length === 1) return { ref: segs[0], subdir: '' };
  const configFile = path.join(staging, '.gitconfig-empty');
  fs.writeFileSync(configFile, '');
  let names = new Set();
  try {
    const out = await runGit(['ls-remote', '--heads', '--tags', '--', cloneUrl || repo.url], { cwd: staging, env: gitEnv(configFile) });
    for (const line of out.split('\n')) { const m = /\trefs\/(?:heads|tags)\/(.+?)(?:\^\{\})?$/.exec(line); if (m) names.add(m[1]); }
  } catch (e) { names = new Set(); }
  for (let n = segs.length - 1; n >= 1; n--) {
    const cand = segs.slice(0, n).join('/');
    if (names.has(cand)) return { ref: cand, subdir: segs.slice(n).join('/') };
  }
  return { ref: segs[0], subdir: segs.slice(1).join('/') };
}

/* ---------- npm (isolated, scripts disabled) ---------- */
function npmCli() {
  const cands = [];
  const execPath = process.env.npm_execpath;
  if (execPath && /\.(?:c?js|mjs)$/i.test(execPath)) cands.push(execPath);
  const nodeDir = path.dirname(process.execPath);
  cands.push(path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  cands.push(path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  // Electron's process.execPath is electron.exe, so also look at the sibling Node/npm of a normal install.
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir || !path.isAbsolute(dir)) continue;
    cands.push(path.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'));
    cands.push(path.join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  }
  for (const c of cands) {
    try {
      if (fs.existsSync(c) && fs.statSync(c).isFile() && !fs.lstatSync(c).isSymbolicLink()) return c;
    } catch (e) { /* next */ }
  }
  return null;
}
async function installDependencies(deps, dest, staging) {
  const names = Object.keys(deps);
  if (!names.length) return;
  const cli = npmCli();
  if (!cli) throw new Error('This plugin declares runtime dependencies (' + names.slice(0, 5).join(', ') + (names.length > 5 ? ', ...' : '') + ') but Zenith could not find its bundled npm CLI. It was not installed; ask the plugin author for a dependency-free build.');
  const work = path.join(staging, '.deps');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'package.json'), JSON.stringify({ name: 'zenith-plugin-deps', version: '0.0.0', private: true, dependencies: deps }));
  const userconfig = path.join(work, '.npmrc-user');
  const globalconfig = path.join(work, '.npmrc-global');
  fs.writeFileSync(userconfig, '');
  fs.writeFileSync(globalconfig, '');
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(?:GIT_|NODE_OPTIONS|NODE_PATH|NODE_EXTRA_CA_CERTS|npm_config_|NPM_CONFIG_)/i.test(k)) env[k] = v;
  Object.assign(env, {
    npm_config_userconfig: userconfig, npm_config_globalconfig: globalconfig,
    npm_config_registry: 'https://registry.npmjs.org/', npm_config_cache: path.join(staging, '.npm-cache'),
    npm_config_audit: 'false', npm_config_fund: 'false', npm_config_update_notifier: 'false',
    npm_config_ignore_scripts: 'true', npm_config_omit: 'dev', npm_config_package_lock: 'false', NO_COLOR: '1', CI: '1',
  });
  // When Electron is the host, process.execPath is electron.exe: run it in plain Node mode.
  if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1';
  await new Promise((resolve, reject) => {
    execFileFn()(process.execPath, [cli, 'install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--package-lock=false', '--no-save'], {
      cwd: work, env, timeout: 180000, maxBuffer: 1024 * 1024, windowsHide: true, shell: false,
    }, (err, stdout, stderr) => {
      if (!err) return resolve();
      reject(new Error('Dependency installation failed: ' + String(stderr || err.message || '').trim().split('\n').slice(-3).join(' ').slice(0, 400)));
    });
  });
  const modules = path.join(work, 'node_modules');
  let st;
  try { st = fs.lstatSync(modules); } catch (e) { st = null; }
  if (st && st.isSymbolicLink()) throw new Error('Dependency installation produced a symlink; refusing to use it.');
  if (!st || !st.isDirectory()) throw new Error('Dependency installation finished but no node_modules directory was produced.');
  const target = path.join(dest, 'node_modules');
  if (fs.existsSync(target)) throw new Error('Plugin already contains node_modules; refusing to overwrite it.');
  fs.renameSync(modules, target);
  let bytes = 0;
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name), s = fs.lstatSync(p);
      if (s.isSymbolicLink()) {
        // npm's .bin links are normal; they must still resolve inside the installed tree.
        let real;
        try { real = fs.realpathSync(p); } catch (e) { throw new Error('Installed dependency contains a broken link; refusing to use it.'); }
        if (!inside(target, real)) throw new Error('Installed dependency links outside the plugin folder; refusing to use it.');
        continue;
      }
      if (s.isDirectory()) walk(p);
      else { bytes += s.size; if (bytes > LIMITS.modules) throw new Error('Installed dependencies are too large (limit ' + Math.round(LIMITS.modules / 1048576) + ' MB).'); }
    }
  };
  walk(target);
}

/* ---------- MCP servers (a GitHub repository that is not a plugin but an MCP server) ---------- */
// The MCP registry manifest (server.json) is read from the repository without cloning it: rea and
// similar servers are large, and only the npm package + arguments matter.
function fetchJson(url, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const req = httpsMod().get(url, { timeout: timeoutMs, headers: { 'User-Agent': 'Zenith', Accept: 'application/json' } }, (res) => {
      if (res.statusCode !== 200) { res.resume(); reject(new Error('HTTP ' + res.statusCode)); return; }
      let size = 0, body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > 256 * 1024) { req.destroy(new Error('server.json is too large')); return; }
        body += chunk;
      });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch (e) { reject(new Error('server.json is not JSON')); } });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', reject);
  });
}
// MCP registry: an npm package with a stdio transport and positional arguments, e.g. rea-agents.
function mcpFromRegistry(doc) {
  if (!doc || typeof doc !== 'object') return null;
  const packages = Array.isArray(doc.packages) ? doc.packages : [];
  const pkg = packages.find((p) => p && p.registryType === 'npm'
    && typeof p.identifier === 'string' && NAME_RE.test(p.identifier) && p.identifier.length <= 214
    && p.transport && p.transport.type === 'stdio');
  if (!pkg) return null;
  const args = (Array.isArray(pkg.packageArguments) ? pkg.packageArguments : [])
    .filter((a) => a && a.type === 'positional' && typeof a.value === 'string' && a.value.length > 0 && a.value.length <= 300)
    .slice(0, 20)
    .map((a) => a.value);
  return {
    name: typeof doc.title === 'string' && doc.title.trim() ? doc.title.trim().slice(0, 120) : pkg.identifier,
    version: typeof pkg.version === 'string' && VERSION_RE.test(pkg.version) ? pkg.version : String(doc.version || '').slice(0, 64),
    description: typeof doc.description === 'string' ? doc.description.slice(0, 500) : '',
    package: pkg.identifier,
    args,
  };
}
async function readMcp(repo, fetchMcp) {
  try {
    if (typeof fetchMcp === 'function') return mcpFromRegistry(await fetchMcp(repo));
    const ref = (repo.ref || 'HEAD').split('/').map((s) => encodeURIComponent(s)).join('/');
    const url = 'https://raw.githubusercontent.com/' + repo.owner + '/' + repo.repo + '/' + ref + '/server.json';
    return mcpFromRegistry(await fetchJson(url));
  } catch (e) { return null; }
}

/* ---------- what to fetch ---------- */
// The paths a package.json hands to npm ("files") plus what its own manifest declares and the usual extras.
// Without a "files" list there is nothing to narrow down and everything is taken (null).
function packagePatterns(pkg) {
  if (!pkg || !Array.isArray(pkg.files)) return null;
  const out = ['/package.json', '/README*', '/LICENSE*', '/LICENCE*', '/NOTICE*'];
  const clean = (rel) => String(rel).replace(/^(?:\.\/+)+/, '').replace(/\/+$/, '');
  for (const entry of pkg.files) {
    if (typeof entry !== 'string') continue;
    const rel = clean(entry);
    if (!rel || rel.startsWith('!') || rel.startsWith('/') || rel.includes('\\') || rel.split('/').some((x) => x === '..')) continue;
    out.push('/' + rel);          // npm globs are sparse-checkout globs too
  }
  const declared = [];
  const take = (v) => { for (const x of listOf(v)) if (typeof x === 'string') declared.push(x); };
  const zen = pkg.zenith && typeof pkg.zenith === 'object' ? pkg.zenith : {}, dsh = pkg.dsh && typeof pkg.dsh === 'object' ? pkg.dsh : {};
  take(pkg.main); take(zen.main); take(zen.skills); take(zen.presets); take(zen.instructions); take(zen.styles); take(zen.renderer);
  take(dsh.main); take(dsh.skills); take(dsh.presets); take(dsh.instructions); take(dsh.styles); take(dsh.renderer);
  take(dsh.bundle && dsh.bundle.patch); take(dsh.tools);
  for (const x of declared) {
    const rel = clean(x);
    if (rel && rel !== '.' && safeRelative(rel)) out.push(sparseLiteral(rel, false));
  }
  return out;
}
const under = (sub, line) => (sub ? '/' + sub + line : line);
// With an injected downloader everything is already on disk: drop what the plugin does not list, the way a
// sparse checkout leaves it out. A line matches a path, or a folder above it; * stays inside a name, ** crosses them.
function pruneTo(dir, patterns) {
  const rules = patterns.map((line) => {
    const rel = line.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\\([\\*?[\]#!])/g, '$1');
    const source = rel.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '.*');
    return new RegExp('^' + source + '(?:/|$)');
  });
  const keeps = (rel) => rules.some((re) => re.test(rel));
  const walk = (folder, prefix) => {
    for (const name of fs.readdirSync(folder)) {
      const p = path.join(folder, name), rel = prefix ? prefix + '/' + name : name;
      if (keeps(rel)) continue;
      let st;
      try { st = fs.lstatSync(p); } catch (e) { continue; }
      if (st.isDirectory() && !st.isSymbolicLink()) {
        walk(p, rel);
        try { if (!fs.readdirSync(p).length) fs.rmdirSync(p); } catch (e) { /* not empty */ }
      } else removeTree(p);
    }
  };
  walk(dir, '');
}

/* ---------- store ---------- */
function createPluginStore(opts) {
  const options = opts || {};
  if (typeof options.root !== 'string' || !options.root) throw new Error('createPluginStore needs a root directory.');
  const root = path.resolve(options.root);
  const registryFile = path.join(root, 'registry.json');
  const approve = caret(options.approve);
  const changed = caret(options.changed);
  const report = caret(options.progress);
  const activate = caret(options.activate);
  const deactivate = caret(options.deactivate);
  const download = caret(options.download);

  let records = [];
  let loadError = null;
  let chain = Promise.resolve();
  const locked = (fn) => {
    const run = chain.then(fn, fn);
    chain = run.then(() => {}, () => {});
    return run;
  };
  const targetOf = (id) => path.join(root, id);
  const fail = (error, extra) => ({ ok: false, error, ...(extra || {}) });

  function save() {
    writeJson(registryFile, { version: 1, plugins: records });
  }

  function sanitize(raw) {
    if (!raw || typeof raw !== 'object' || !ID_RE.test(raw.id || '')) return null;
    const id = raw.id;
    const capabilities = [...new Set(Array.isArray(raw.capabilities) ? raw.capabilities.filter((c) => CAPABILITIES.includes(c)) : [])];
    const isMcp = capabilities.includes('mcp');
    const repo = typeof raw.repository === 'string' && raw.repository ? (() => { try { return parseRepository(raw.repository); } catch (e) { return null; } })() : null;
    // A plugin needs its GitHub repository to be re-installed; an MCP server may be package-only.
    if (!repo && !isMcp) return null;
    const rec = {
      id, name: typeof raw.name === 'string' ? raw.name.slice(0, 214) : id,
      version: typeof raw.version === 'string' ? raw.version.slice(0, 64) : '0.0.0',
      description: typeof raw.description === 'string' ? raw.description.slice(0, 1000) : '',
      repository: repo ? repo.url : '', commit: typeof raw.commit === 'string' ? raw.commit.slice(0, 64) : null,
      directory: isMcp ? null : targetOf(id), enabled: raw.enabled === true,
      status: STATUSES.includes(raw.status) ? raw.status : 'disabled',
      error: typeof raw.error === 'string' ? raw.error.slice(0, 2000) : null,
      capabilities, manifest: raw.manifest && typeof raw.manifest === 'object' && !Array.isArray(raw.manifest) ? raw.manifest : null,
      mcp: null,
      kind: KINDS.includes(raw.kind) ? raw.kind : isMcp ? 'mcp' : (raw.manifest && raw.manifest.dsh && !raw.manifest.zenith ? 'dsh' : 'zenith'),
      notes: Array.isArray(raw.notes) ? raw.notes.filter((n) => typeof n === 'string').map((n) => n.slice(0, 400)).slice(0, 12) : [],
      source: raw.source && typeof raw.source === 'object' && !Array.isArray(raw.source)
        ? { plugin: String(raw.source.plugin || '').slice(0, 80), folder: String(raw.source.folder || '').slice(0, 300), from: String(raw.source.from || '').slice(0, 200) } : null,
      extra: raw.extra && typeof raw.extra === 'object' && !Array.isArray(raw.extra) && JSON.stringify(raw.extra).length <= 16384 ? raw.extra : null,
    };
    if (isMcp && raw.mcp && typeof raw.mcp === 'object') {
      rec.mcp = {
        package: typeof raw.mcp.package === 'string' ? raw.mcp.package.slice(0, 214) : '',
        version: typeof raw.mcp.version === 'string' ? raw.mcp.version.slice(0, 64) : '',
        args: Array.isArray(raw.mcp.args) ? raw.mcp.args.filter((x) => typeof x === 'string').slice(0, 20) : [],
        command: typeof raw.mcp.command === 'string' ? raw.mcp.command.slice(0, 500) : '',
        env: raw.mcp.env && typeof raw.mcp.env === 'object' && !Array.isArray(raw.mcp.env)
          ? Object.fromEntries(Object.entries(raw.mcp.env).filter(([k, v]) => typeof k === 'string' && typeof v === 'string').slice(0, 20))
          : {},
        cwd: typeof raw.mcp.cwd === 'string' ? raw.mcp.cwd.slice(0, 600) : '',
        // A server on the network (mcp-client.cjs HttpMcpClient): its address, and the headers it is signed in with.
        url: typeof raw.mcp.url === 'string' ? raw.mcp.url.slice(0, 2000) : '',
        headers: raw.mcp.headers && typeof raw.mcp.headers === 'object' && !Array.isArray(raw.mcp.headers)
          ? Object.fromEntries(Object.entries(raw.mcp.headers).filter(([k, v]) => typeof k === 'string' && typeof v === 'string').slice(0, 20))
          : {},
      };
    }
    if (rec.status === 'enabled' && !rec.enabled) rec.status = 'disabled';
    if (rec.enabled && rec.status === 'disabled') rec.status = 'enabled';
    return rec;
  }

  // Trust only the id and reconstruct the directory; registry.json can never redirect removal elsewhere.
  // The manifest is re-inspected from disk so the record handed to the runtime is never stale.
  // Returns an error message (and marks the record) or null when the files are usable. A previous
  // error is kept until the plugin is enabled again or starts successfully, so it stays visible.
  function verify(rec) {
    const dir = targetOf(rec.id);
    const markError = (why) => { rec.status = 'error'; rec.error = why; return why; };
    // An MCP server has no plugin files: its registry record is the configuration.
    if (rec.capabilities.includes('mcp')) {
      if (!rec.mcp) return markError('MCP server configuration is missing.');
      if (rec.mcp.url) {
        try { const m = require('./mcp-client.cjs'); m.checkEndpoint(rec.mcp.url); m.checkHeaders(rec.mcp.headers); } catch (e) { return markError('MCP server configuration is invalid: ' + e.message); }
        return null;
      }
      if (!rec.mcp.command && !(rec.mcp.package && NAME_RE.test(rec.mcp.package))) return markError('MCP server configuration is invalid.');
      return null;
    }
    let st;
    try { st = fs.lstatSync(dir); } catch (e) { return markError('Plugin files are missing from disk.'); }
    if (st.isSymbolicLink() || !st.isDirectory()) return markError('Plugin directory is not a real folder.');
    try {
      // On disk, node_modules can only be the one this store installed; it is still scanned for links.
      inspectTree(dir, true);
      const info = inspectPackage(dir, rec.extra);
      rec.manifest = info.manifest;
      rec.capabilities = info.capabilities;
      rec.kind = info.kind;
      rec.notes = info.notes || [];
      if (typeof info.manifest.name === 'string') rec.name = info.manifest.displayName || info.manifest.name;
      if (typeof info.manifest.version === 'string') rec.version = info.manifest.version;
      if (typeof info.manifest.description === 'string') rec.description = info.manifest.description;
      return null;
    } catch (e) { return markError('Plugin files are invalid: ' + e.message); }
  }

  async function init() {
    return locked(async () => {
      try {
        fs.mkdirSync(root, { recursive: true });
        loadError = null;
        let data = null;
        try { data = JSON.parse(fs.readFileSync(registryFile, 'utf8')); } catch (e) {
          if (e.code !== 'ENOENT') {
            loadError = 'Plugin registry could not be read: ' + e.message;
            try { fs.renameSync(registryFile, registryFile + '.corrupt-' + Date.now()); } catch (e2) { /* keep going */ }
          }
        }
        const list = data && Array.isArray(data.plugins) ? data.plugins : [];
        records = list.map(sanitize).filter(Boolean);
        let dirty = false;
        const todo = [];
        for (const rec of records) {
          if (verify(rec)) { dirty = true; continue; }
          if (rec.enabled && activate) todo.push(rec);
        }
        const start = async (rec) => {
          try {
            const before = rec.error;
            warnOf(rec, await activate(clone(rec)));
            if (rec.status !== 'enabled') { rec.status = 'enabled'; dirty = true; }
            if (rec.error !== before) dirty = true;
          } catch (e) { rec.status = 'error'; rec.error = 'Plugin did not start after restart: ' + (e && e.message ? e.message : String(e)); dirty = true; }
        };
        // An MCP server is a process of its own that takes seconds to answer: they start side by side. Plugin code starts
        // one after another, in the order installed, because the first plugin to claim a tool name keeps it.
        const isMcp = (rec) => rec.capabilities.includes('mcp');
        await Promise.all([
          (async () => { for (const rec of todo.filter((r) => !isMcp(r))) await start(rec); })(),
          ...todo.filter(isMcp).map(start),
        ]);
        if (dirty) save();
        if (records.length || dirty) call(changed);
        return loadError ? fail(loadError) : { ok: true };
      } catch (e) { return fail('Plugin store could not start: ' + e.message); }
    });
  }

  function list() { return records.map(clone); }
  // Only records the runtime actually runs; a failed start is visible in list() but is not live.
  function enabled() { return records.filter((r) => r.enabled && r.status === 'enabled').map(clone); }

  // A repository that ships an MCP registry manifest (server.json) instead of a plugin manifest is
  // installed as an MCP server: no files are kept, the npm package and its arguments are the record.
  async function installMcp(repo, id, mcp) {
    const record = {
      id, name: mcp.name, version: mcp.version, description: mcp.description,
      repository: repo.url, commit: null, directory: null, enabled: true, status: 'enabled', error: null,
      capabilities: ['mcp'], manifest: { mcp: { package: mcp.package, version: mcp.version, args: mcp.args } },
      mcp: { package: mcp.package, version: mcp.version, args: mcp.args, command: '', env: {} },
    };
    progress(report, 'Waiting for approval…');
    const infoForUser = {
      id, name: record.name, version: record.version, description: record.description, repository: record.repository,
      commit: null, capabilities: ['mcp'], manifest: record.manifest, dependencies: {},
      requiresDependencies: false, mcp: record.mcp, warning: WARNING,
    };
    let ok = false;
    try { ok = (await approve(infoForUser)) === true; } catch (e) { return fail('Installation cancelled: approval could not be obtained (' + e.message + ').'); }
    if (!ok) return fail('Installation cancelled: the plugin was not approved.');
    records.push(record);
    save();
    if (activate) {
      progress(report, 'Starting MCP server…');
      try { await activate(clone(record)); }
      catch (e) {
        record.status = 'error';
        record.error = 'MCP server installed but did not start: ' + (e && e.message ? e.message : String(e));
        save(); call(changed);
        return fail(record.error, { record: clone(record) });
      }
    }
    call(changed);
    return { ok: true, record: clone(record) };
  }

  // The repository is fetched in steps: first its manifest files, then only the part that is the plugin.
  // A link may name a folder (tree/<ref>/<folder>), and a Claude Code marketplace names its plugins as folders
  // or as other GitHub repositories. Returns { dir, commit, repo, identity, extra, subdir } or { choose }.
  async function acquire(repo, staging, want, depth, fixed) {
    const cloneUrl = typeof options.cloneUrl === 'function' ? options.cloneUrl(repo) : null;
    const tree = fixed || (download
      ? (typeof options.resolveTree === 'function' ? await options.resolveTree(repo) : { ref: repo.ref, subdir: '' })
      : await resolveTree(repo, staging, cloneUrl));
    if (tree.subdir && !safeRelative(tree.subdir)) throw new Error('The folder in the link is not a safe path inside the repository.');
    const at = { ...repo, ref: tree.ref || null, subdir: tree.subdir || '' };
    const co = path.join(staging, 'checkout' + depth);
    let commit = null, src;
    if (download) {
      fs.mkdirSync(co, { recursive: true });
      await download(at, co);
      // An injected downloader may record the commit it fetched in this marker; it is not plugin content.
      const marker = path.join(co, '.zenith-commit');
      try { commit = fs.readFileSync(marker, 'utf8').trim().slice(0, 64) || null; fs.rmSync(marker, { force: true }); } catch (e) { commit = null; }
      src = { fetch: async () => {}, finish: () => {} };
    } else {
      src = await gitCheckout(at, co, staging, cloneUrl);
      commit = src.commit;
    }
    const manifestLines = (sub) => [['package.json', false], ['.claude-plugin', true], ['.mcp.json', false], ['SKILL.md', false]].map(([p, dir]) => sparseLiteral((sub ? sub + '/' : '') + p, dir));
    let sub = at.subdir;
    await src.fetch(manifestLines(sub));
    const at0 = sub ? path.join(co, ...sub.split('/')) : co;
    if (!fs.existsSync(at0)) throw new Error('The folder "' + sub + '" does not exist in ' + repo.owner + '/' + repo.repo + '.');
    let identity = '', extra = null, listed = null;
    // A folder that is itself a Zenith or dsh plugin is that, even when it also carries a marketplace file for Claude Code.
    let here = null;
    try { here = JSON.parse(fs.readFileSync(path.join(at0, 'package.json'), 'utf8')); } catch (e) { here = null; }
    const nativeHere = Boolean(here) && typeof here === 'object' && (here.zenith !== undefined || here.dsh !== undefined);
    const market = nativeHere ? null : getClaude().readMarketplace(at0);
    if (market) {
      const name = want.plugin || (market.plugins.length === 1 ? market.plugins[0].name : '');
      if (!name) {
        return { choose: market.plugins.map((p) => ({ name: p.name, description: p.description, version: p.version, category: p.category, ok: p.source.kind !== 'unsupported', why: p.source.why || '' })), marketplace: market.name };
      }
      const pick = market.plugins.find((p) => p.name === name);
      if (!pick) throw new Error('The marketplace "' + market.name + '" has no plugin named "' + name + '".');
      if (pick.source.kind === 'unsupported') throw new Error('"' + name + '" cannot be installed: ' + pick.source.why + '.');
      identity = pick.name; extra = pick.entry;
      // An entry with "strict": false lists its parts itself (a repository of skills, one plugin per subset): fetch only those.
      if (extra.strict === false) {
        const paths = ['skills', 'commands', 'agents'].flatMap((k) => (extra[k] === undefined ? [] : [].concat(extra[k]))).filter((p) => typeof p === 'string');
        if (paths.length) listed = paths;
      }
      if (pick.source.kind === 'github') {
        if (depth > 0) throw new Error('A marketplace plugin that points at another marketplace is not followed.');
        const other = parseRepository('https://github.com/' + pick.source.repo);
        const inner = await acquire(other, staging, { plugin: '' }, depth + 1, { ref: pick.source.ref || null, subdir: pick.source.path || '' });
        if (inner.choose) throw new Error('"' + name + '" points at another marketplace.');
        return { ...inner, identity, extra: inner.extra || extra };
      }
      sub = [sub, pick.source.path].filter(Boolean).join('/');
      if (sub && !safeRelative(sub)) throw new Error('The plugin folder in the marketplace is not a safe path.');
      await src.fetch(manifestLines(sub));
    }
    const base = sub ? path.join(co, ...sub.split('/')) : co;
    if (!fs.existsSync(base)) throw new Error('The plugin folder "' + sub + '" does not exist in the repository.');
    // What the plugin needs: the files its package.json lists, or the whole folder.
    let pkg = null;
    try { pkg = JSON.parse(fs.readFileSync(path.join(base, 'package.json'), 'utf8')); } catch (e) { pkg = null; }
    const narrow = pkg && (pkg.zenith !== undefined || pkg.dsh !== undefined) ? packagePatterns(pkg) : null;
    const own = listed ? listed.map((p) => p.trim().replace(/^(?:\.\/+)+/, '').replace(/\/+$/, '')).filter((p) => p && safeRelative(p)).map((p) => sparseLiteral((sub ? sub + '/' : '') + p, false)) : [];
    await src.fetch(own.length ? own : narrow ? narrow.map((l) => under(sub, l)) : [sub ? sparseLiteral(sub, true) : '/*']);
    src.finish();
    const dir = path.join(staging, 'plugin' + depth);
    fs.renameSync(base, dir);
    if (narrow && download) pruneTo(dir, narrow);
    return { dir, commit, repo: at, identity, extra, subdir: sub };
  }

  async function install(url, opts) {
    const want = { plugin: opts && typeof opts.plugin === 'string' ? opts.plugin.trim().slice(0, 80) : '' };
    return locked(async () => {
      let repo, id;
      try { repo = parseRepository(url); id = idFor(repo); } catch (e) { return fail(e.message); }
      // Installing runs third-party code; without a way to ask the user, installation must not proceed.
      if (!approve) return fail('Installation needs the user\'s explicit approval, but no approval handler is configured.');
      if (!want.plugin) {
        if (records.some((r) => r.id === id)) return fail('Plugin "' + id + '" is already installed. Remove it first to reinstall.');
        if (fs.existsSync(targetOf(id))) return fail('Plugin folder already exists: ' + id);
      }
      fs.mkdirSync(root, { recursive: true });
      // Not every repository is a plugin: an MCP server is recognised before anything is cloned.
      if (!want.plugin && (typeof options.fetchMcp === 'function' || !download) && !(repo.ref && repo.ref.includes('/'))) {
        const mcp = await readMcp(repo, options.fetchMcp);
        if (mcp) return installMcp(repo, id, mcp);
      }
      const staging = fs.mkdtempSync(path.join(root, '.staging-'));
      const cleanup = () => { try { removeTree(staging); } catch (e) { /* best effort */ } };
      try {
        progress(report, 'Downloading ' + repo.owner + '/' + repo.repo + '…');
        const got = await acquire(repo, staging, want, 0, null);
        if (got.choose) {
          return fail('This is a plugin marketplace' + (got.marketplace ? ' (' + got.marketplace + ')' : '') + ' with ' + got.choose.length + ' plugins; choose one to install.', { choose: got.choose, marketplace: got.marketplace });
        }
        id = idFor(repo, got.identity || got.subdir || '');
        if (records.some((r) => r.id === id)) return fail('Plugin "' + id + '" is already installed. Remove it first to reinstall.');
        const target = targetOf(id);
        if (fs.existsSync(target)) return fail('Plugin folder already exists: ' + id);
        const dest = got.dir, commit = got.commit;
        progress(report, 'Checking plugin files…');
        // A repository may not ship a prebuilt dependency tree: only the store installs dependencies.
        let shippedModules;
        try { shippedModules = fs.lstatSync(path.join(dest, 'node_modules')); } catch (e) { shippedModules = null; }
        if (shippedModules) throw new Error('Repository ships a node_modules folder; plugins must declare dependencies in package.json instead of bundling them.');
        // Read the manifest before walking the whole tree: a large repository that is not a plugin
        // should say so at once, instead of failing on a file-count limit first.
        const info = inspectPackage(dest, got.extra);
        const tree = inspectTree(dest);
        const deps = Object.keys(info.dependencies);
        const record = {
          id, name: info.manifest.displayName || info.manifest.name, version: info.manifest.version, description: info.manifest.description || '',
          repository: repo.url, commit, directory: target, enabled: true, status: 'enabled', error: null,
          capabilities: info.capabilities, manifest: info.manifest,
          kind: info.kind, notes: info.notes || [],
          source: { plugin: got.identity || '', folder: got.subdir || '', from: got.repo && got.repo.owner ? got.repo.owner + '/' + got.repo.repo : '' },
          extra: got.extra && JSON.stringify(got.extra).length <= 16384 ? got.extra : null,
        };
        if (approve) {
          progress(report, 'Waiting for approval…');
          const infoForUser = {
            id, name: record.name, version: record.version, description: record.description, repository: repo.url,
            commit, capabilities: info.capabilities, manifest: info.manifest, dependencies: info.dependencies,
            requiresDependencies: deps.length > 0, warning: WARNING,
            kind: info.kind, notes: info.notes || [], runsCode: info.runsCode !== false, servers: info.servers || [], hooks: info.hooks || [], counts: info.counts || {}, source: record.source,
          };
          let ok = false;
          try { ok = (await approve(infoForUser)) === true; } catch (e) { return fail('Installation cancelled: approval could not be obtained (' + e.message + ').'); }
          if (!ok) return fail('Installation cancelled: the plugin was not approved.');
        }
        if (deps.length) {
          progress(report, 'Installing runtime dependencies (scripts disabled)…');
          await installDependencies(info.dependencies, dest, staging);
        }
        if (fs.existsSync(target)) throw new Error('Plugin folder appeared during install: ' + id);
        progress(report, 'Installing plugin…');
        fs.renameSync(dest, target);
        records.push(record);
        save();
        if (record.enabled && activate) {
          progress(report, 'Starting plugin…');
          try { warnOf(record, await activate(clone(record))); }
          catch (e) {
            record.status = 'error'; record.enabled = true;
            record.error = 'Plugin installed but did not start: ' + (e && e.message ? e.message : String(e));
            save(); call(changed);
            return fail(record.error, { record: clone(record) });
          }
          save();
        }
        // Announce once the record is persisted and the runtime contributions are actually live.
        call(changed);
        return { ok: true, record: clone(record), files: tree.files };
      } catch (e) {
        return fail(e && e.message ? e.message : String(e));
      } finally { cleanup(); }
    });
  }

  async function remove(id) {
    return locked(async () => {
      const rec = records.find((r) => r.id === id);
      if (!rec) return fail('No such plugin: ' + String(id));
      // A record already in error state may never have reached the runtime, so removal must still work.
      if (rec.enabled && deactivate) {
        try { await deactivate(id); }
        catch (e) {
          if (rec.status !== 'error') return fail('Plugin could not be stopped, so it was not removed: ' + (e && e.message ? e.message : String(e)));
        }
      }
      const target = targetOf(rec.id);
      // Only ever touch root/<id>; never a path from the registry or the source repository.
      if (path.dirname(target) !== root || !ID_RE.test(rec.id)) return fail('Refusing to remove an unsafe plugin directory.');
      if (!rec.capabilities.includes('mcp')) {
        try {
          const st = fs.lstatSync(target);
          if (st.isSymbolicLink()) fs.unlinkSync(target);
          else if (st.isDirectory()) removeTree(target);
          else fs.unlinkSync(target);
        } catch (e) { if (e.code !== 'ENOENT') return fail('Plugin folder could not be removed: ' + e.message); }
      }
      records = records.filter((r) => r.id !== rec.id);
      save();
      progress(report, 'Removed ' + rec.name);
      call(changed);
      return { ok: true, id: rec.id };
    });
  }

  async function toggle(id, on) {
    return locked(async () => {
      const want = on === true;
      const rec = records.find((r) => r.id === id);
      if (!rec) return fail('No such plugin: ' + String(id));
      if (rec.enabled === want && rec.status !== 'error') return { ok: true, record: clone(rec) };
      if (!want) {
        if (rec.enabled && deactivate && rec.status !== 'error') {
          try { await deactivate(rec.id); }
          catch (e) { return fail('Plugin could not be stopped, so it stays enabled: ' + (e && e.message ? e.message : String(e))); }
        }
        rec.enabled = false; rec.status = 'disabled'; rec.error = null;
      } else {
        // Fresh disk state and manifest before it goes live; a repaired folder clears a prior error.
        if (verify(rec)) { save(); call(changed); return fail(rec.error, { record: clone(rec) }); }
        rec.enabled = true; rec.status = 'enabled'; rec.error = null;
        if (activate) {
          try { warnOf(rec, await activate(clone(rec), { interactive: true })); }
          catch (e) {
            rec.status = 'error'; rec.error = 'Plugin did not start: ' + (e && e.message ? e.message : String(e));
            save(); call(changed);
            return fail(rec.error, { record: clone(rec) });
          }
        }
      }
      save(); call(changed);
      return { ok: true, record: clone(rec) };
    });
  }

  /* ---------- for the agent: inspect and edit an installed plugin, or connect an npm MCP server ---------- */
  function recordOf(id) { return records.find((r) => r.id === String(id || '')); }
  function idForPackage(name, version) {
    const base = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'mcp';
    return base.replace(/-+$/g, '') + '-' + cryptoMod().createHash('sha256').update(String(name) + '@' + String(version || '')).digest('hex').slice(0, 8);
  }
  function catalog() {
    return records.map((r) => ({
      id: r.id, name: r.name, version: r.version, description: r.description,
      enabled: r.enabled, status: r.status, error: r.error, capabilities: r.capabilities, kind: r.kind, notes: r.notes,
      // The address of a remote server is shown, never the headers it is signed in with.
      mcp: r.mcp ? { package: r.mcp.package, version: r.mcp.version, args: r.mcp.args, ...(r.mcp.url ? { url: r.mcp.url, headers: Object.keys(r.mcp.headers || {}) } : {}) } : null,
    }));
  }
  // Paths are always relative to the plugin folder and cannot leave it.
  function fileOf(rec, rel) {
    if (!rec.capabilities.includes('mcp')) {
      if (!safeRelative(rel)) throw new Error('The path must be a safe relative path inside the plugin.');
      const dir = targetOf(rec.id);
      const abs = path.join(dir, ...rel.split('/'));
      if (!inside(dir, abs)) throw new Error('The path leaves the plugin folder.');
      return abs;
    }
    throw new Error('"' + rec.name + '" is an MCP server, not a file plugin; it has no files to edit.');
  }
  function readFile(id, rel) {
    const rec = recordOf(id);
    if (!rec) return fail('No plugin with id "' + String(id) + '". Use plugin_list.');
    try {
      const abs = fileOf(rec, rel);
      const st = fs.lstatSync(abs);
      if (st.isSymbolicLink() || !st.isFile()) return fail('Not a plain file: ' + rel);
      if (st.size > 512 * 1024) return fail('The file is too large to read (limit 512 KB).');
      return { ok: true, path: rel, content: fs.readFileSync(abs, 'utf8') };
    } catch (e) { return fail(e.message); }
  }
  function writeFile(id, rel, content) {
    const rec = recordOf(id);
    if (!rec) return fail('No plugin with id "' + String(id) + '". Use plugin_list.');
    const text = typeof content === 'string' ? content : String(content == null ? '' : content);
    if (text.length > 512 * 1024) return fail('The content is too large to write (limit 512 KB).');
    try {
      const abs = fileOf(rec, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, text);
      return { ok: true, path: rel, bytes: Buffer.byteLength(text) };
    } catch (e) { return fail(e.message); }
  }
  async function reload(id) {
    return locked(async () => {
      const rec = recordOf(id);
      if (!rec) return fail('No plugin with id "' + String(id) + '". Use plugin_list.');
      if (rec.capabilities.includes('mcp')) return fail('"' + rec.name + '" is an MCP server; there are no files to reload. Reconnect it by toggling it off and on.');
      if (rec.enabled && deactivate) {
        try { await deactivate(rec.id); }
        catch (e) { return fail('The plugin could not be stopped before reloading: ' + (e && e.message ? e.message : String(e))); }
      }
      if (verify(rec)) { save(); call(changed); return fail(rec.error); }
      rec.status = rec.enabled ? 'enabled' : 'disabled'; rec.error = null;
      if (rec.enabled && activate) {
        try { warnOf(rec, await activate(clone(rec))); }
        catch (e) { rec.status = 'error'; rec.error = 'Plugin did not start after reload: ' + (e && e.message ? e.message : String(e)); }
      }
      save(); call(changed);
      return rec.status === 'error' ? fail(rec.error, { record: clone(rec) }) : { ok: true, record: clone(rec) };
    });
  }
  // A server that lives on this computer: a program and its arguments as the server's own README gives them (node server.js,
  // python -m x, uvx x), optionally with the API keys it wants as environment variables and the folder it runs in.
  function idForCommand(name, command, args) {
    const base = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'local-mcp';
    return base + '-' + cryptoMod().createHash('sha256').update(JSON.stringify([command, args])).digest('hex').slice(0, 8);
  }
  function idForRemote(name, url) {
    const base = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'remote-mcp';
    return base + '-' + cryptoMod().createHash('sha256').update(String(url)).digest('hex').slice(0, 8);
  }
  function localServer(input) {
    const command = String(input.command).trim();
    if (!command || command.length > 400 || /[\u0000-\u001f]/.test(command)) return { error: 'The command must be one program (a name on the PATH, or a full path) on one line; its arguments go in args.' };
    const args = (Array.isArray(input.args) ? input.args : []).map((a) => String(a)).filter((a) => a && a.length <= 600 && !/\u0000/.test(a)).slice(0, 30);
    const env = {};
    const given = input.env && typeof input.env === 'object' && !Array.isArray(input.env) ? Object.entries(input.env).slice(0, 20) : [];
    for (const [k, v] of given) {
      if (!/^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(k) || typeof v !== 'string' || v.length > 4000 || /\u0000/.test(v)) return { error: 'env: names like API_KEY with text values, at most 20.' };
      env[k] = v;
    }
    let cwd = '';
    if (input.cwd != null && String(input.cwd).trim()) {
      cwd = String(input.cwd).trim();
      let st = null;
      try { st = fs.statSync(cwd); } catch (e) { st = null; }
      if (!path.isAbsolute(cwd) || !st || !st.isDirectory()) return { error: 'cwd must be the full path of an existing folder.' };
    }
    return { command, args, env, cwd };
  }
  // Connecting an MCP server: an npm package by name (the form the provider's documentation gives), or a program on this computer.
  async function connectMcp(input) {
    return locked(async () => {
      const title = input && typeof input.title === 'string' ? input.title.trim().slice(0, 120) : '';
      const description = input && typeof input.description === 'string' ? input.description.slice(0, 500) : '';
      const base = { version: '', description, repository: '', commit: null, directory: null, enabled: true, status: 'enabled', error: null, capabilities: ['mcp'] };
      let record;
      if (input && typeof input.endpoint === 'string' && input.endpoint.trim()) {
        // A server on the network: its address and the headers it wants (an API key, a bearer token) as the provider's documentation gives them.
        let url, headers;
        try { const m = require('./mcp-client.cjs'); url = m.checkEndpoint(input.endpoint); headers = m.checkHeaders(input.headers); } catch (e) { return fail(e.message); }
        const name = title || new URL(url).host;
        record = { ...base, id: idForRemote(name, url), name, manifest: { mcp: { url } }, mcp: { package: '', version: '', args: [], command: '', env: {}, cwd: '', url, headers } };
      } else if (input && typeof input.command === 'string' && input.command.trim()) {
        const s = localServer(input);
        if (s.error) return fail(s.error);
        const name = title || (s.cwd ? path.basename(s.cwd) : '') || path.basename(s.command).replace(/\.(?:exe|cmd|bat)$/i, '') || 'Local MCP server';
        record = { ...base, id: idForCommand(name, s.command, s.args), name, manifest: { mcp: { command: s.command, args: s.args } }, mcp: { package: '', version: '', args: s.args, command: s.command, env: s.env, cwd: s.cwd } };
      } else {
        const pkg = String((input && input.package) || '').trim();
        if (!NAME_RE.test(pkg) || pkg.length > 214) return fail('A valid npm package name is required (for example "rea-agents"), or the program of a server on this computer as "command" with its "args".');
        const version = input && input.version ? String(input.version).trim() : '';
        if (version && !VERSION_RE.test(version)) return fail('The version must be a semantic version.');
        const args = (Array.isArray(input && input.args) ? input.args : []).map((a) => String(a)).filter((a) => a && a.length <= 300).slice(0, 20);
        record = { ...base, id: idForPackage(pkg, version), name: title || pkg, version, manifest: { mcp: { package: pkg, version, args } }, mcp: { package: pkg, version, args, command: '', env: {} } };
      }
      if (records.some((r) => r.id === record.id)) return fail('MCP server "' + record.name + '" is already connected.');
      if (!approve) return fail('Connecting an MCP server needs the user\'s approval, but no approval handler is configured.');
      const infoForUser = {
        id: record.id, name: record.name, version: record.version, description: record.description, repository: '',
        commit: null, capabilities: ['mcp'], manifest: record.manifest, dependencies: {},
        requiresDependencies: false, mcp: record.mcp, warning: WARNING,
      };
      progress(report, 'Waiting for approval…');
      let ok = false;
      try { ok = (await approve(infoForUser)) === true; } catch (e) { return fail('Connection cancelled: approval could not be obtained (' + e.message + ').'); }
      if (!ok) return fail('Connection cancelled: the MCP server was not approved.');
      records.push(record);
      save();
      if (activate) {
        progress(report, 'Starting MCP server…');
        try { await activate(clone(record), { interactive: true }); }
        catch (e) {
          record.status = 'error';
          record.error = 'MCP server connected but did not start: ' + (e && e.message ? e.message : String(e));
          save(); call(changed);
          return fail(record.error, { record: clone(record) });
        }
      }
      call(changed);
      return { ok: true, record: clone(record) };
    });
  }

  return { init, install, remove, toggle, list, enabled, catalog, readFile, writeFile, reload, connectMcp };
}

module.exports = { createPluginStore, parseRepository, removeTree };
