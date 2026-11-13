'use strict';

// A shell inside the user's workspace for the agents: one-shot commands that can outlive their call as
// background jobs. Windows runs PowerShell (pwsh when it exists), everywhere else bash or sh.
// No dependencies. Every command is approved first; nothing runs outside the workspace root.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { TextDecoder } = require('util');

const MAX_MEM = 8 * 1024 * 1024; // characters kept per process
const MAX_OUT = 30000; // characters returned to the model
const DEFAULT_TIMEOUT = 120000;
const MAX_TIMEOUT = 600000;

// Force UTF-8 on both ends of a PowerShell pipe so umlauts and other non-ASCII survive.
const PS_PREFIX = '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $OutputEncoding=[System.Text.Encoding]::UTF8; $ProgressPreference=\'SilentlyContinue\'; ';

class ShellError extends Error {}

function fail(message) {
  throw new ShellError(message);
}

/* ---------- output capture ---------- */

// Interleaved stdout/stderr of one process, stream-decoded, capped in memory.
class Sink {
  constructor(max) {
    this.max = max;
    this.chunks = [];
    this.size = 0;
    this.total = 0; // characters ever produced
    this.dropped = 0; // characters no longer held
    this.decoders = { out: new TextDecoder('utf-8'), err: new TextDecoder('utf-8') };
  }

  push(stream, buffer) {
    this.add(this.decoders[stream].decode(buffer, { stream: true }));
  }

  add(text) {
    if (!text) return;
    this.chunks.push(text);
    this.size += text.length;
    this.total += text.length;
    while (this.size > this.max && this.chunks.length > 1) {
      const first = this.chunks.shift();
      this.size -= first.length;
      this.dropped += first.length;
    }
    if (this.size > this.max) {
      const extra = this.size - this.max;
      this.chunks[0] = this.chunks[0].slice(extra);
      this.size -= extra;
      this.dropped += extra;
    }
  }

  finish() {
    for (const stream of ['out', 'err']) {
      const rest = this.decoders[stream].decode();
      if (rest) this.add(rest);
    }
  }

  text() {
    return this.chunks.join('');
  }

  // Text from an absolute character position to now; pos may point into dropped output.
  since(pos) {
    const from = Math.max(pos, this.dropped);
    return { text: this.text().slice(from - this.dropped), from, cut: pos < this.dropped };
  }
}

/* ---------- shell discovery ---------- */

function hasOnPath(name) {
  const exts = process.platform === 'win32' ? (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';') : [''];
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      try {
        if (fs.statSync(path.join(dir, name + ext)).isFile()) return true;
      } catch (e) {
        // keep looking
      }
    }
  }
  return false;
}

let winShell = null;

// Checked once: PowerShell 7 if `where.exe pwsh` finds it, Windows PowerShell otherwise.
function windowsShell() {
  if (!winShell) {
    winShell = new Promise((resolve) => {
      let out = '';
      let child;
      try {
        child = spawn('where.exe', ['pwsh'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      } catch (e) {
        resolve('powershell.exe');
        return;
      }
      child.stdout.on('data', (b) => {
        out += b.toString('utf8');
      });
      child.on('error', () => resolve('powershell.exe'));
      child.on('close', (code) => resolve(code === 0 && out.trim() ? 'pwsh.exe' : 'powershell.exe'));
    });
  }
  return winShell;
}

async function launcher(command) {
  if (process.platform === 'win32') {
    const exe = await windowsShell();
    return {
      exe,
      args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS_PREFIX + command],
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      detached: false,
    };
  }
  const bash = hasOnPath('bash');
  return {
    exe: bash ? 'bash' : 'sh',
    args: bash ? ['-lc', command] : ['-c', command],
    env: { ...process.env },
    detached: true, // own process group, so the whole tree can be signalled
  };
}

/* ---------- helpers ---------- */

function inside(root, target) {
  const fold = process.platform === 'win32';
  const a = fold ? path.resolve(root).toLowerCase() : path.resolve(root);
  const b = fold ? path.resolve(target).toLowerCase() : path.resolve(target);
  if (a === b) return true;
  const rel = path.relative(a, b);
  // '..' and '../x' are outside; '..foo' is a sibling folder inside and stays allowed.
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

function secs(ms) {
  const s = ms / 1000;
  return (Number.isInteger(s) ? String(s) : String(Number(s.toFixed(1)))) + 's';
}

function integer(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function killTree(job) {
  const child = job.child;
  job.killedByUs = true;
  if (!job.settled) job.status = 'killed';
  if (!child || child.pid == null) return Promise.resolve();
  if (process.platform === 'win32') {
    return new Promise((resolve) => {
      let killer;
      try {
        killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      } catch (e) {
        try {
          child.kill();
        } catch (e2) {
          // gone already
        }
        resolve();
        return;
      }
      killer.on('error', () => {
        try {
          child.kill();
        } catch (e) {
          // gone already
        }
        resolve();
      });
      killer.on('close', () => resolve());
    });
  }
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch (e) {
    try {
      child.kill('SIGTERM');
    } catch (e2) {
      // gone already
    }
  }
  const hard = setTimeout(() => {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch (e) {
      // gone already
    }
  }, 3000);
  hard.unref();
  return Promise.resolve();
}

const shellLabel = process.platform === 'win32' ? 'PowerShell on Windows, bash elsewhere' : 'bash';

const defs = [
  {
    name: 'shell',
    description:
      'Run a command in the workspace (' + shellLabel + '). Each call is a fresh shell; use workdir instead of cd. ' +
      'Long-running commands continue as background jobs.',
    parameters: {
      type: 'object',
      properties: {
        description: { type: 'string', description: 'What the command does, in 5 to 10 words. Shown to the user.' },
        command: { type: 'string', description: 'The command line to run.' },
        workdir: { type: 'string', description: 'Folder for the command, relative to the workspace. Defaults to the workspace root.' },
        timeout_ms: { type: 'integer', description: 'Milliseconds before a still-running command becomes a background job. Default 120000, max 600000.', minimum: 1, maximum: MAX_TIMEOUT },
        background: { type: 'boolean', description: 'Start it and return at once as a background job.' },
      },
      required: ['description', 'command'],
      additionalProperties: false,
    },
  },
  {
    name: 'job_output',
    description: 'Read new output of a background job, optionally waiting for it to finish.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Job id, e.g. "j3".' },
        wait_ms: { type: 'integer', description: 'Milliseconds to wait for the job to finish. Default 0, max 600000.', minimum: 0, maximum: MAX_TIMEOUT },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'job_kill',
    description: 'Stop a background job and everything it started.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Job id, e.g. "j3".' },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
];

/* ---------- factory ---------- */

function createShellTools(options) {
  const o = options || {};
  const getRoot = typeof o.getRoot === 'function' ? o.getRoot : () => null;
  const spillDir = typeof o.spillDir === 'function' ? o.spillDir : () => path.join(os.tmpdir(), 'zen-shell');
  const approve = typeof o.approve === 'function' ? o.approve : async () => true;

  const registry = new Map();
  let seq = 0;

  function prune() {
    if (registry.size <= 200) return;
    for (const [id, job] of registry) {
      if (registry.size <= 200) break;
      if (job.settled) registry.delete(id);
    }
  }

  function clip(text, total, jobId) {
    if (!text) return '(no output)';
    if (text.length <= MAX_OUT) return text;
    let file = null;
    try {
      const dir = spillDir();
      fs.mkdirSync(dir, { recursive: true });
      file = path.join(dir, 'shell-' + Date.now() + '-' + jobId + '.txt');
      fs.writeFileSync(file, text, 'utf8');
    } catch (e) {
      file = null;
    }
    const where = file || 'could not write the spill file';
    return '[output cut: showing the last ' + MAX_OUT + ' of ' + Math.max(total, text.length) + ' characters; full output: ' + where + ']\n' + text.slice(-MAX_OUT);
  }

  function modelText(raw, jobId, total) {
    const text = String(raw || '').replace(/[ \t\r\n]+$/, '');
    if (!text) return '(no output)';
    return clip(text, typeof total === 'number' ? total : text.length, jobId);
  }

  function resolveCwd(workdir, root) {
    const base = path.resolve(root);
    const target = typeof workdir === 'string' && workdir.trim() ? path.resolve(base, workdir.trim()) : base;
    if (!inside(base, target)) fail('Workdir must be inside the workspace folder.');
    let st = null;
    try {
      st = fs.statSync(target);
    } catch (e) {
      st = null;
    }
    if (!st) fail('Workdir does not exist: ' + target);
    if (!st.isDirectory()) fail('Workdir is not a folder: ' + target);
    return target;
  }

  function finishJob(job, code, sig) {
    if (job.settled) return;
    job.settled = true;
    job.sink.finish();
    job.exitCode = typeof code === 'number' ? code : null;
    job.signal = sig || null;
    if (job.spawnError) job.status = 'failed';
    else if (job.killedByUs || (job.exitCode === null && job.signal)) job.status = 'killed';
    else job.status = 'done';
    job.endedAt = Date.now();
    if (job._resolve) job._resolve(job);
    prune();
  }

  async function startJob(agentId, command, cwd) {
    const job = {
      id: 'j' + ++seq,
      agentId,
      command,
      status: 'running',
      exitCode: null,
      startedAt: Date.now(),
      sink: new Sink(MAX_MEM),
      child: null,
      settled: false,
      killedByUs: false,
      spawnError: null,
      readPos: 0, // characters already shown to the model
      _resolve: null,
    };
    job.done = new Promise((resolve) => {
      job._resolve = resolve;
    });
    registry.set(job.id, job);

    const l = await launcher(command);
    let child;
    try {
      child = spawn(l.exe, l.args, {
        cwd,
        env: l.env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: l.detached,
      });
    } catch (e) {
      job.spawnError = e.message;
      finishJob(job, null, null);
      return job;
    }
    job.child = child;
    child.stdout.on('data', (b) => job.sink.push('out', b));
    child.stderr.on('data', (b) => job.sink.push('err', b));
    child.on('error', (e) => {
      if (!job.spawnError) job.spawnError = e.message;
      finishJob(job, null, null);
    });
    child.on('close', (code, sig) => finishJob(job, code, sig));
    return job;
  }

  function settled(job, ms) {
    if (job.settled) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, Math.max(0, ms));
      job.done.then(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  function awaitJob(job, timeoutMs, signal) {
    return new Promise((resolve) => {
      let timer = null;
      let onAbort = null;
      const done = (kind) => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        if (signal && onAbort) signal.removeEventListener('abort', onAbort);
        resolve(kind);
      };
      job.done.then(() => done('done'));
      if (timeoutMs > 0) timer = setTimeout(() => done('timeout'), timeoutMs);
      if (signal) {
        onAbort = () => done('abort');
        if (signal.aborted) onAbort();
        else signal.addEventListener('abort', onAbort, { once: true });
      }
    });
  }

  function ownedJob(agentId, id) {
    const key = typeof id === 'string' ? id.trim() : '';
    if (!key) fail('Missing job id.');
    const job = registry.get(key);
    if (!job) fail('Unknown job: ' + key);
    if (job.agentId !== agentId && agentId !== 'main') fail('Job ' + key + ' belongs to another agent.');
    return job;
  }

  function statusWord(job) {
    if (job.status === 'running') return 'running';
    if (job.status === 'killed') return 'killed';
    if (job.status === 'failed') return 'failed: ' + (job.spawnError || 'could not start');
    return 'exit code ' + job.exitCode;
  }

  function resultLine(job) {
    if (job.status === 'killed' || job.exitCode === null) return 'Killed';
    return 'Exit code ' + job.exitCode;
  }

  async function runShell(agentId, args, signal) {
    const command = typeof args.command === 'string' ? args.command.trim() : '';
    if (!command) fail('Missing command.');
    const description =
      typeof args.description === 'string' && args.description.trim() ? args.description.trim() : command.slice(0, 80);

    const root = getRoot();
    if (!root) fail('No workspace folder is open. Ask the user to choose one with New Folder.');
    let rootStat = null;
    try {
      rootStat = fs.statSync(root);
    } catch (e) {
      rootStat = null;
    }
    if (!rootStat || !rootStat.isDirectory()) fail('The workspace folder no longer exists: ' + root);

    const cwd = resolveCwd(args.workdir, root);
    if (signal && signal.aborted) return { error: 'Stopped.' };

    let allowed = false;
    try {
      allowed = await approve(agentId, { command, description, cwd });
    } catch (e) {
      fail('Could not ask for approval: ' + (e && e.message ? e.message : String(e)));
    }
    if (!allowed) return { error: 'The user denied this command.' };

    const timeout = integer(args.timeout_ms, DEFAULT_TIMEOUT, 1, MAX_TIMEOUT);
    const job = await startJob(agentId, command, cwd);

    if (args.background === true) return 'Started job ' + job.id + '.';

    const outcome = await awaitJob(job, timeout, signal);
    if (job.spawnError) return { error: 'Could not start the command: ' + job.spawnError };

    if (outcome === 'abort') {
      await killTree(job);
      await settled(job, 5000);
      return { error: 'Stopped.' };
    }

    if (outcome === 'timeout') {
      const shown = modelText(job.sink.text(), job.id, job.sink.total);
      return (
        'Still running after ' + secs(timeout) + '; it continues as job ' + job.id + '. ' +
        'Use job_output to collect it or job_kill to stop it.\n\n' + shown
      );
    }

    return resultLine(job) + '\n\n' + modelText(job.sink.text(), job.id, job.sink.total);
  }

  async function jobOutput(agentId, args) {
    const job = ownedJob(agentId, args.id);
    if (job.status === 'running') {
      const wait = integer(args.wait_ms, 0, 0, MAX_TIMEOUT);
      if (wait > 0) await settled(job, wait);
    }
    const delta = job.sink.since(job.readPos);
    job.readPos = job.sink.total;
    const body = delta.text ? modelText(delta.text, job.id, job.sink.total) : '(no new output)';
    return 'Job ' + job.id + ': ' + statusWord(job) + '\n\n' + (delta.cut ? '[earlier output was dropped]\n' : '') + body;
  }

  async function jobKill(agentId, args) {
    const job = ownedJob(agentId, args.id);
    if (job.status === 'killed') return 'Job ' + job.id + ' was already killed.';
    if (job.status === 'failed') return 'Job ' + job.id + ' had already failed.';
    if (job.settled) return 'Job ' + job.id + ' had already finished (exit code ' + job.exitCode + ').';
    await killTree(job);
    await settled(job, 5000);
    return 'Killed job ' + job.id + '.';
  }

  async function call(agentId, name, args, signal) {
    try {
      const a = args && typeof args === 'object' ? args : {};
      if (name === 'shell') return await runShell(agentId, a, signal);
      if (name === 'job_output') return await jobOutput(agentId, a);
      if (name === 'job_kill') return await jobKill(agentId, a);
      return { error: 'Unknown tool: ' + name };
    } catch (e) {
      if (e instanceof ShellError) return { error: e.message };
      return { error: 'The command could not run: ' + (e && e.message ? e.message : String(e)) };
    }
  }

  function jobs() {
    return [...registry.values()].map((j) => ({
      id: j.id,
      agentId: j.agentId,
      command: j.command,
      status: j.status,
      exitCode: j.exitCode,
      startedAt: j.startedAt,
    }));
  }

  function killAll() {
    let killed = 0;
    for (const job of registry.values()) {
      if (job.settled || !job.child) continue;
      killed += 1;
      killTree(job);
    }
    return killed;
  }

  return { defs, call, jobs, killAll };
}

module.exports = { createShellTools };
