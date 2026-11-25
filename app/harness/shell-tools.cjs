'use strict';

// Agent shell runner backed by Rust `zenith-tools::shell_tools` with JS workspace approval & AbortSignal hooks.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const rust = require('../rust-bridge.cjs');

const DEFAULT_TIMEOUT = 120000;
const MAX_TIMEOUT = 600000;
const defs = rust.callSync('tools.defs.get', { group: 'shell' });

function integer(value, fallback, min, max) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
}

function resolveCwd(raw, root) {
  if (raw == null || raw === '') return root;
  if (typeof raw !== 'string') throw new Error('workdir must be a string.');
  const expanded = /^~(?:[\\/]|$)/.test(raw) ? path.join(os.homedir(), raw.slice(1)) : raw;
  const abs = path.resolve(root, expanded);
  let st = null;
  try { st = fs.statSync(abs); } catch {}
  if (!st || !st.isDirectory()) throw new Error('The workdir does not exist: ' + raw);
  return abs;
}

function createShellTools(options = {}) {
  const getRoot = typeof options.getRoot === 'function' ? options.getRoot : () => null;
  const approve = typeof options.approve === 'function' ? options.approve : async () => true;

  async function runShell(agentId, args, signal) {
    const command = typeof args.command === 'string' ? args.command.trim() : '';
    if (!command) return { error: 'Missing command.' };
    const description = typeof args.description === 'string' && args.description.trim() ? args.description.trim() : command.slice(0, 80);
    const root = getRoot();
    if (!root) return { error: 'No workspace folder is open. Ask the user to choose one with New Folder.' };
    let rootStat = null;
    try { rootStat = fs.statSync(root); } catch {}
    if (!rootStat || !rootStat.isDirectory()) return { error: 'The workspace folder no longer exists: ' + root };

    const cwd = resolveCwd(args.workdir, root);
    if (signal && signal.aborted) return { error: 'Stopped.' };
    let allowed = false;
    try { allowed = await approve(agentId, { command, description, cwd }); } catch (e) {
      return { error: 'Could not ask for approval: ' + (e && e.message ? e.message : String(e)) };
    }
    if (!allowed) return { error: 'The user denied this command.' };

    const onAbort = () => { rust.call('tools.shell.kill_agent', { agentId }).catch(() => {}); };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    try {
      const r = await rust.call('tools.shell.run', {
        agentId,
        command,
        cwd,
        timeoutMs: integer(args.timeout_ms, DEFAULT_TIMEOUT, 1, MAX_TIMEOUT),
        background: args.background === true,
      });
      if (signal && signal.aborted) return { error: 'Stopped.' };
      return r.output;
    } finally {
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  }

  async function call(agentId, name, args, signal) {
    const a = args && typeof args === 'object' ? args : {};
    try {
      if (name === 'shell') return await runShell(agentId, a, signal);
      if (name === 'job_output') return (await rust.call('tools.shell.job_output', { agentId, id: String(a.id || ''), waitMs: integer(a.wait_ms, 0, 0, MAX_TIMEOUT) })).output;
      if (name === 'job_input') return (await rust.call('tools.shell.job_input', { agentId, id: String(a.id || ''), chars: typeof a.chars === 'string' ? a.chars : '', waitMs: integer(a.wait_ms, 250, 0, 30000) })).output;
      if (name === 'job_kill') return (await rust.call('tools.shell.job_kill', { agentId, id: String(a.id || '') })).output;
      return { error: 'Unknown tool: ' + name };
    } catch (e) {
      return { error: e && e.message ? e.message : String(e) };
    }
  }

  return {
    defs,
    call,
    jobs: () => rust.callSync('tools.shell.jobs', {}),
    killAll: () => rust.callSync('tools.shell.kill_all', {}),
  };
}

module.exports = { createShellTools };
