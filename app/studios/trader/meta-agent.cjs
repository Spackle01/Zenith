'use strict';
// Trader Studio Autonomous Meta-Agent & Custom High-Speed Repo Harness.
// Powers:
//   (a) Interactive in-app development of Trader Studio (frontend + backend + .md skills) from the right-hand chat panel
//   (b) Full user-level runtime controls (start, stop, pause, resume, restart, settings, live inspection)
//   (c) Autonomous periodic self-improvement loop (reads journal.jsonl / losses, forms hypotheses, makes validated surgical edits, reloads studio, tracks outcomes & rolls back on failure).

const fs = require('node:fs');
const path = require('node:path');
const reloader = require('./reloader.cjs');

const TRADER_DIR = __dirname;
const APP_DIR = path.resolve(TRADER_DIR, '..', '..');
const REPO_ROOT = path.resolve(APP_DIR, '..');

function userDataDir() {
  try {
    const { app } = require('electron');
    if (app && typeof app.getPath === 'function') return path.join(app.getPath('userData'), 'trader-desk');
  } catch (e) {}
  return null;
}

function safeResolve(relOrAbs) {
  const raw = String(relOrAbs || '').trim();
  if (!raw) return null;
  const full = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(APP_DIR, raw.replace(/^app[\\/]/i, ''));
  const normApp = path.resolve(APP_DIR) + path.sep;
  if (full !== path.resolve(APP_DIR) && !full.startsWith(normApp)) return null;
  return full;
}

// Writes stay inside the Trader Studio (its backend, skills and UI); reads may look at all of app/.
const WRITE_ROOTS = [TRADER_DIR, path.join(APP_DIR, 'renderer', 'studios', 'trader')].map((d) => path.resolve(d) + path.sep);
function writableResolve(relOrAbs) {
  const full = safeResolve(relOrAbs);
  return full && WRITE_ROOTS.some((root) => full.startsWith(root)) ? full : null;
}

function readJsonlTail(filePath, limit = 40) {
  if (!filePath || !fs.existsSync(filePath)) return [];
  try {
    const lines = fs.readFileSync(filePath, 'utf8').split('\n').filter((l) => l.trim());
    return lines.slice(-limit).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch (e) {
    return [];
  }
}

function appendJsonl(filePath, obj) {
  if (!filePath) return;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.appendFileSync(filePath, JSON.stringify(obj) + '\n', 'utf8');
  } catch (e) {}
}

// Fast pre-indexed Trader Studio repo map (~250 tokens) so the Meta-Agent never wastes turns searching.
function buildRepoMap() {
  const listDir = (dir, exts) => {
    const out = [];
    if (!fs.existsSync(dir)) return out;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (ent.name === 'node_modules' || ent.name === 'retired') continue;
        out.push(...listDir(full, exts));
      } else if (ent.isFile() && exts.some((e) => ent.name.endsWith(e))) {
        const st = fs.statSync(full);
        out.push({ path: path.relative(APP_DIR, full).replace(/\\/g, '/'), bytes: st.size });
      }
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  };

  return {
    appRoot: APP_DIR,
    backend: [
      ...listDir(TRADER_DIR, ['.cjs']),
      ...['trading-pnl.cjs', 'trading-accounts.cjs', 'decision.cjs'].filter((f) => fs.existsSync(path.join(APP_DIR, f))).map((f) => ({
        path: f,
        bytes: fs.statSync(path.join(APP_DIR, f)).size,
      })),
    ],
    frontend: listDir(path.join(APP_DIR, 'renderer', 'studios', 'trader'), ['.js', '.css']),
    skills: listDir(path.join(TRADER_DIR, 'skills'), ['.md']),
  };
}

function inspectTrader({ journalLimit = 25, logLimit = 25 } = {}) {
  const ds = require('./desk-service.cjs');
  const status = ds.status();
  const dir = userDataDir();
  const dir2 = dir ? path.join(path.dirname(dir), 'trader-desk-2') : null;
  const tsOf = (x) => Date.parse(x && (x.closedAt || x.openedAt || x.ts)) || 0;
  const journal1 = readJsonlTail(dir ? path.join(dir, 'journal.jsonl') : null, journalLimit).map((x) => ({ ...x, desk: 'desk1' }));
  const journal2 = readJsonlTail(dir2 ? path.join(dir2, 'journal.jsonl') : null, journalLimit).map((x) => ({ ...x, desk: 'desk2' }));
  const journal = [...journal1, ...journal2].sort((a, b) => tsOf(a) - tsOf(b)).slice(-journalLimit);
  const act1 = readJsonlTail(dir ? path.join(dir, 'activity.jsonl') : null, logLimit).map((x) => ({ ...x, desk: 'desk1' }));
  const act2 = readJsonlTail(dir2 ? path.join(dir2, 'activity.jsonl') : null, logLimit).map((x) => ({ ...x, desk: 'desk2' }));
  const activity = [...act1, ...act2].sort((a, b) => tsOf(a) - tsOf(b)).slice(-logLimit);
  const experiments = readJsonlTail(dir ? path.join(dir, 'meta-experiments.jsonl') : null, 15);

  const wins = journal.filter((t) => t.outcome === 'win');
  const losses = journal.filter((t) => t.outcome === 'loss');
  const totalPnl = Number(journal.reduce((s, t) => s + (Number(t.realizedPnlUsd) || 0), 0).toFixed(2));
  const avgR = journal.length ? Number((journal.reduce((s, t) => s + (Number(t.realizedR) || 0), 0) / journal.length).toFixed(2)) : 0;
  const winRate = journal.length ? Number(((wins.length / journal.length) * 100).toFixed(1)) : 0;

  return {
    ok: true,
    desk: {
      on: status.on,
      runMode: status.runMode,
      mode: status.mode,
      paused: Boolean(status.paused),
      goal: status.goal,
      maxLoss: status.maxLoss,
      jevLoopSec: status.jevLoopSec,
      aggression: status.aggression,
      sessionPnl: status.sessionPnl,
      unrealizedPnl: status.unrealizedPnl,
      effectivePnl: status.effectivePnl,
      jevConnected: status.jevConnected,
      connected: status.connected,
      openPositions: status.positions || [],
      errors: [
        ...(status.errors || []).slice(0, 6),
        ...((status.second && status.second.errors) || []).slice(0, 6).map((e) => ({ ...e, desk: 'desk2' })),
      ],
      agents: (status.agents || []).map((a) => ({ id: a.id, state: a.state, activity: a.activity, error: a.error })),
      second: status.second ? {
        on: status.second.on,
        sessionPnl: status.second.sessionPnl,
        unrealizedPnl: status.second.unrealizedPnl,
        effectivePnl: status.second.effectivePnl,
        openPositions: status.second.positions || [],
      } : null,
    },
    journalStats: { count: journal.length, wins: wins.length, losses: losses.length, winRatePct: winRate, totalPnlUsd: totalPnl, avgR },
    recentJournal: journal.slice(-12),
    recentActivity: activity.slice(-15),
    recentExperiments: experiments.slice(-8),
  };
}

// Create an isolated tool execution session with automatic pre-edit backup & instant rollback.
function createToolSession({ webContents = null } = {}) {
  const backups = new Map(); // absPath -> { existed: boolean, content: string | null }
  const touched = [];

  function snapshotBeforeEdit(absPath) {
    if (backups.has(absPath)) return;
    if (fs.existsSync(absPath)) {
      backups.set(absPath, { existed: true, content: fs.readFileSync(absPath, 'utf8') });
    } else {
      backups.set(absPath, { existed: false, content: null });
    }
  }

  function rollbackAll() {
    const restored = [];
    for (const [absPath, snap] of backups.entries()) {
      try {
        if (snap.existed) fs.writeFileSync(absPath, snap.content, 'utf8');
        else if (fs.existsSync(absPath)) fs.unlinkSync(absPath);
        restored.push(path.relative(APP_DIR, absPath).replace(/\\/g, '/'));
      } catch (e) {}
    }
    backups.clear();
    return { ok: true, restored };
  }

  const TOOLS = [
    {
      name: 'repo_map',
      description: 'Get the instant pre-indexed map of all Trader Studio backend (.cjs), frontend (.js), and skill (.md) files with byte sizes.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
    {
      name: 'read_file',
      description: 'Read a file inside Zenith app/ (backend, frontend, or .md skill). Optionally specify 1-based startLine and endLine.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Path relative to app/ (e.g. "studios/trader/desk/risk.cjs" or "renderer/studios/trader/trader-studio.js").' },
          startLine: { type: 'integer', minimum: 1 },
          endLine: { type: 'integer', minimum: 1 },
        },
        required: ['path'],
        additionalProperties: false,
      },
    },
    {
      name: 'search_code',
      description: 'Fast search for a string or regex pattern across Trader Studio backend, frontend, and skills.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Case-insensitive substring or regex pattern.' },
          scope: { type: 'string', enum: ['all', 'backend', 'frontend', 'skills'], description: 'Default "all".' },
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
    {
      name: 'edit_file',
      description: 'Surgical exact-match replacement in any Trader Studio frontend/backend/skill file. Automatically snapshots original file for rollback.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          target: { type: 'string', description: 'Exact existing text to replace.' },
          replacement: { type: 'string', description: 'Replacement text.' },
        },
        required: ['path', 'target', 'replacement'],
        additionalProperties: false,
      },
    },
    {
      name: 'write_file',
      description: 'Create or overwrite a Trader Studio file under studios/trader/ or renderer/studios/trader/ (e.g. a new .md skill or module). Automatically snapshots original file for rollback.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          content: { type: 'string' },
        },
        required: ['path', 'content'],
        additionalProperties: false,
      },
    },
    {
      name: 'rollback_edits',
      description: 'Instantly restore all files modified in this turn to their exact pre-edit state.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
    {
      name: 'validate_studio',
      description: 'Run fast (<40ms) pre-reload syntax check on all Trader Studio .cjs/.js files, .md skill frontmatter validation, and Golden Rules invariant check.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
    {
      name: 'trader_inspect',
      description: 'Inspect live Trader Desk status, open positions, realized/unrealized P&L, journal.jsonl trade stats, recent activity logs, errors, and past self-improvement experiments.',
      parameters: {
        type: 'object',
        properties: {
          journalLimit: { type: 'integer', minimum: 5, maximum: 100 },
          logLimit: { type: 'integer', minimum: 5, maximum: 100 },
        },
        additionalProperties: false,
      },
    },
    {
      name: 'trader_control',
      description: 'Full runtime control over the Trader Desk: start, automatic, stop, pause, resume, restart, clear_errors, or update goal / maxLoss / jevLoopSec / aggression.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['start', 'automatic', 'stop', 'pause', 'resume', 'restart', 'sell_now', 'clear_errors', 'set_goal', 'set_max_loss', 'set_loop_sec', 'set_aggression'] },
          mode: { type: 'string', enum: ['paper', 'observe'] },
          value: { description: 'Numeric value for set_goal/set_max_loss/set_loop_sec, or "low"|"medium"|"high" for set_aggression.' },
        },
        required: ['action'],
        additionalProperties: false,
      },
    },
    {
      name: 'studio_reload',
      description: 'Run pre-reload validation and cleanly reload the entire Trader Studio (backend services, agent harnesses, .md skills, and frontend UI) so code/skill edits take effect immediately.',
      parameters: {
        type: 'object',
        properties: {
          resumeIfRunning: { type: 'boolean', description: 'If true and desk was running, restart it after reload.' },
        },
        additionalProperties: false,
      },
    },
  ];

  async function call(name, args = {}) {
    try {
      if (name === 'repo_map') return buildRepoMap();

      if (name === 'read_file') {
        const abs = safeResolve(args.path);
        if (!abs || !fs.existsSync(abs)) return { ok: false, error: `File not found or outside app/: ${args.path}` };
        const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
        const start = Math.max(1, Number(args.startLine) || 1);
        const end = Math.min(lines.length, Number(args.endLine) || Math.min(lines.length, start + 240));
        const slice = lines.slice(start - 1, end).map((l, i) => `${start + i}: ${l}`).join('\n');
        return { ok: true, path: path.relative(APP_DIR, abs).replace(/\\/g, '/'), totalLines: lines.length, startLine: start, endLine: end, content: slice };
      }

      if (name === 'search_code') {
        const q = String(args.query || '').trim();
        if (!q) return { ok: false, error: 'Missing query.' };
        const map = buildRepoMap();
        const scope = args.scope || 'all';
        const files = scope === 'backend' ? map.backend : scope === 'frontend' ? map.frontend : scope === 'skills' ? map.skills : [...map.backend, ...map.frontend, ...map.skills];
        let re = null;
        try { re = new RegExp(q, 'i'); } catch { re = null; }
        const hits = [];
        for (const f of files) {
          const abs = path.join(APP_DIR, f.path);
          const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            const match = re ? re.test(lines[i]) : lines[i].toLowerCase().includes(q.toLowerCase());
            if (match) {
              hits.push({ file: f.path, line: i + 1, text: lines[i].trim().slice(0, 140) });
              if (hits.length >= 40) return { ok: true, truncated: true, matches: hits };
            }
          }
        }
        return { ok: true, truncated: false, matches: hits };
      }

      if (name === 'edit_file') {
        const abs = writableResolve(args.path);
        if (!abs) return { ok: false, error: `Only Trader Studio files can be edited (studios/trader/, renderer/studios/trader/): ${args.path}` };
        if (!fs.existsSync(abs)) return { ok: false, error: `File not found: ${args.path}` };
        const cur = fs.readFileSync(abs, 'utf8');
        const target = String(args.target || '');
        if (!target || !cur.includes(target)) return { ok: false, error: 'Target text not found in file.' };
        const hits = cur.split(target).length - 1;
        if (hits > 1) return { ok: false, error: `Target text occurs ${hits} times; include more surrounding text so it matches once.` };
        snapshotBeforeEdit(abs);
        const next = cur.replace(target, () => String(args.replacement ?? ''));
        fs.writeFileSync(abs, next, 'utf8');
        const rel = path.relative(APP_DIR, abs).replace(/\\/g, '/');
        if (!touched.includes(rel)) touched.push(rel);
        return { ok: true, path: rel, bytes: Buffer.byteLength(next, 'utf8') };
      }

      if (name === 'write_file') {
        const abs = writableResolve(args.path);
        if (!abs) return { ok: false, error: `Only Trader Studio files can be written (studios/trader/, renderer/studios/trader/): ${args.path}` };
        snapshotBeforeEdit(abs);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        const content = String(args.content ?? '');
        fs.writeFileSync(abs, content, 'utf8');
        const rel = path.relative(APP_DIR, abs).replace(/\\/g, '/');
        if (!touched.includes(rel)) touched.push(rel);
        return { ok: true, path: rel, bytes: Buffer.byteLength(content, 'utf8') };
      }

      if (name === 'rollback_edits') return rollbackAll();

      if (name === 'validate_studio') return reloader.validateStudio();

      if (name === 'trader_inspect') return inspectTrader(args);

      if (name === 'trader_control') {
        const ds = require('./desk-service.cjs');
        const act = String(args.action || '');
        if (act === 'start') return ds.start({ runMode: 'start', mode: args.mode || 'paper' });
        if (act === 'automatic') return ds.start({ runMode: 'automatic', mode: args.mode || 'paper' });
        if (act === 'stop') return ds.stop();
        if (act === 'pause') return ds.pause();
        if (act === 'resume') return ds.resume();
        if (act === 'restart') return ds.restart({ mode: args.mode });
        if (act === 'sell_now') return ds.sellNow(args.value || '');
        if (act === 'clear_errors') return ds.clearErrors();
        if (act === 'set_goal') return ds.setGoal(args.value);
        if (act === 'set_max_loss') return ds.setMaxLoss(args.value);
        if (act === 'set_loop_sec') return ds.setJevLoopSec(args.value);
        if (act === 'set_aggression') return ds.setAggression(args.value);
        return { ok: false, error: `Unknown control action: ${act}` };
      }

      if (name === 'studio_reload') {
        return reloader.reloadStudio({ webContents, resumeIfRunning: Boolean(args.resumeIfRunning) });
      }

      return { ok: false, error: `Unknown tool: ${name}` };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e).slice(0, 240) };
    }
  }

  return { tools: TOOLS, call, rollbackAll, touched: () => touched.slice() };
}

function buildSystemPrompt() {
  const map = buildRepoMap();
  return [
    'You are the Zenith Trader Studio Meta-Agent & Studio Builder living in the right-hand panel of Trader Studio.',
    'You have FULL read/write access to Trader Studio frontend & backend code, .md skills, live runtime controls (start/stop/pause/resume/restart/settings), and validated hot-reload.',
    '',
    'IMMUTABLE AXIOMS:',
    '1. Simplicity & determinism first. Never add bloat or redundant abstractions.',
    '2. Obey the 10 Golden Rules for Trading at all times. Hard risk rules live deterministically in `studios/trader/desk/risk.cjs` (max risk 0.5%-2%, no leverage, never add to losing positions, mandatory stop/target, anti-overtrading, trend-following). NEVER weaken `risk.cjs` HARD_CAPS.',
    '3. JEV (`studios/trader/desk/jev.cjs`) is a TypeSafe System-1 decision model (structured state + typed choice/noul questions returning calibrated probabilities), NOT a conversational LLM.',
    '4. All agent skills are lean Markdown (`.md`) files in `studios/trader/skills/` with `id` and `title` frontmatter.',
    '5. Workflow for ANY code or skill edit: `edit_file`/`write_file` -> `validate_studio` (if failed, fix or `rollback_edits`) -> `studio_reload` so changes take effect immediately.',
    '',
    'PRE-INDEXED TRADER STUDIO REPO MAP (paths relative to app/):',
    `- Backend: ${map.backend.map((f) => f.path).join(', ')}`,
    `- Frontend: ${map.frontend.map((f) => f.path).join(', ')}`,
    `- Skills: ${map.skills.map((f) => f.path).join(', ')}`,
    '',
    'Be concise, surgical, and action-oriented. Report exact files edited, validation result, and reload status.',
  ].join('\n');
}

// --- Autonomous Periodic Self-Improvement Loop ---
const autoState = {
  enabled: false,
  intervalMin: 15,
  running: false,
  timer: null,
  lastRunAt: null,
  lastSummary: '',
  cycles: 0,
  webContents: null,
};

function notifyMeta() {
  const wc = autoState.webContents;
  if (wc && !wc.isDestroyed()) {
    try { wc.send('trader:meta:changed', autoStatus()); } catch (e) {}
  }
}

function autoStatus() {
  const dir = userDataDir();
  const experiments = readJsonlTail(dir ? path.join(dir, 'meta-experiments.jsonl') : null, 10);
  return {
    enabled: autoState.enabled,
    intervalMin: autoState.intervalMin,
    running: autoState.running,
    lastRunAt: autoState.lastRunAt,
    lastSummary: autoState.lastSummary,
    cycles: autoState.cycles,
    experiments,
  };
}

function resolveMetaModel() {
  try {
    const providers = require('../../providers.cjs');
    const clis = require('../../clis.cjs');
    // Prefer the user's configured desk agent model first so Meta-Agent matches their active setup
    try {
      const harness = require('./harness.cjs');
      const st = harness.ctx.state().view();
      const am = st && st.agentModels;
      if (am && typeof am === 'object') {
        for (const id of ['lead', 'chart', 'journal']) {
          const m = am[id];
          if (m && m.id && m.provider) {
            const ok = (m.group === 'subs')
              ? clis.list().some((c) => c.id === m.provider && c.connected)
              : providers.hasKey(m.provider);
            if (ok) return { group: m.group || 'api', provider: m.provider, id: m.id, name: m.name || m.id };
          }
        }
      }
    } catch (e) {}
    const roster = require('./desk/roster.cjs');
    const M = roster.DESK_MODEL;
    if (providers.hasKey(M.provider)) return { group: M.group, provider: M.provider, id: M.id, name: M.name };
    const connCli = clis.list().find((c) => c.connected);
    if (connCli) return { group: 'subs', provider: connCli.id, id: connCli.defaultModel || connCli.id, name: connCli.name || connCli.id };
  } catch (e) {}
  return null;
}

async function runAutoCycle({ webContents = null, model = null } = {}) {
  if (autoState.running) return { ok: false, error: 'Autonomous self-improvement cycle already running.' };
  const wc = webContents || autoState.webContents;
  const m = model || resolveMetaModel();
  if (!m) return { ok: false, error: 'No connected LLM provider available for autonomous Meta-Agent cycle.' };

  autoState.running = true;
  autoState.lastRunAt = Date.now();
  notifyMeta();

  const session = createToolSession({ webContents: wc });
  const callerId = `trader-meta-auto-${Date.now()}`;
  const ac = new AbortController();
  const engine = require('../../engine.cjs');
  const dir = userDataDir();
  const expFile = dir ? path.join(dir, 'meta-experiments.jsonl') : null;

  try {
    const snap = inspectTrader({ journalLimit: 20, logLimit: 20 });
    engine.registerCaller(callerId, { list: () => session.tools, call: (n, a) => session.call(n, a), signal: ac.signal });

    const prompt = [
      'Autonomous Self-Improvement Audit Cycle:',
      JSON.stringify({ journalStats: snap.journalStats, recentJournal: snap.recentJournal.slice(-8), errors: snap.desk.errors, desk: { on: snap.desk.on, sessionPnl: snap.desk.sessionPnl, aggression: snap.desk.aggression, jevLoopSec: snap.desk.jevLoopSec } }),
      '',
      'Inspect the recent trade journal and errors above.',
      'If there is a clear recurring loss cause or bug, form ONE concrete hypothesis, make ONE surgical edit (to a .md skill or strategy parameter, NEVER weakening risk.cjs HARD_CAPS), run `validate_studio`, and if valid run `studio_reload`.',
      'If there are no trades yet or no clear issue to fix, do NOT make unnecessary edits — just summarize system health concisely in 2 sentences.',
    ].join('\n');

    const text = String(await engine.turn({
      model: m,
      effort: 'low',
      sys: buildSystemPrompt(),
      messages: [{ role: 'user', content: prompt }],
      caller: callerId,
      session: callerId,
      signal: ac.signal,
      tools: session.tools,
      onText: () => {},
      onThought: () => {},
      onTool: () => {},
      onToolEnd: () => {},
    }) || '').trim();

    // Safety net: if any file was edited, double-check validation; auto-rollback if invalid!
    const touched = session.touched();
    let rolledBack = false;
    if (touched.length) {
      const v = reloader.validateStudio();
      if (!v.ok) {
        session.rollbackAll();
        rolledBack = true;
      }
    }

    autoState.cycles += 1;
    autoState.lastSummary = text.slice(0, 300) || 'Cycle complete.';
    appendJsonl(expFile, {
      ts: new Date().toISOString(),
      cycle: autoState.cycles,
      journalCount: snap.journalStats.count,
      winRatePct: snap.journalStats.winRatePct,
      totalPnlUsd: snap.journalStats.totalPnlUsd,
      touched,
      rolledBack,
      summary: autoState.lastSummary,
    });
    return { ok: true, summary: autoState.lastSummary, touched, rolledBack };
  } catch (e) {
    session.rollbackAll();
    autoState.lastSummary = `Error: ${String((e && e.message) || e).slice(0, 180)}`;
    return { ok: false, error: autoState.lastSummary };
  } finally {
    engine.unregisterCaller(callerId);
    autoState.running = false;
    notifyMeta();
  }
}

function startAutoLoop({ intervalMin = 15, webContents = null } = {}) {
  const mins = Math.max(2, Math.min(180, Math.round(Number(intervalMin) || 15)));
  stopAutoLoop();
  autoState.enabled = true;
  autoState.intervalMin = mins;
  autoState.webContents = webContents || autoState.webContents;
  autoState.timer = setInterval(() => {
    runAutoCycle({ webContents: autoState.webContents }).catch(() => {});
  }, mins * 60_000);
  notifyMeta();
  return autoStatus();
}

function stopAutoLoop() {
  if (autoState.timer) clearInterval(autoState.timer);
  autoState.timer = null;
  autoState.enabled = false;
  notifyMeta();
  return autoStatus();
}

module.exports = {
  buildRepoMap,
  buildSystemPrompt,
  inspectTrader,
  createToolSession,
  resolveMetaModel,
  runAutoCycle,
  startAutoLoop,
  stopAutoLoop,
  autoStatus,
  REPO_ROOT,
  APP_DIR,
};
