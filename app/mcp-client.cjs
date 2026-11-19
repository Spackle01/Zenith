'use strict';

// One MCP server over stdio: newline-delimited JSON-RPC 2.0, as the MCP spec defines it.
// Nothing here is specific to rea; any server that speaks the protocol can be driven.

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const PROTOCOL_VERSION = '2025-06-18';
const MAX_LINE = 4 * 1024 * 1024;
let _clientVersion = '';
const clientVersion = () => (_clientVersion ||= require('../package.json').version);

function killTree(child) {
  if (!child || child.killed) return;
  try {
    if (process.platform === 'win32' && child.pid) {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      killer.on('error', () => {});
      if (killer.unref) killer.unref();
    } else {
      child.kill('SIGTERM');
    }
  } catch (e) { /* best effort */ }
}

function cleanupStreams(child) {
  if (!child) return;
  for (const s of [child.stdout, child.stderr, child.stdin]) {
    if (!s) continue;
    try { s.removeAllListeners(); } catch (e) {}
    try { s.destroy(); } catch (e) {}
  }
}

// On Windows a command such as npx or a globally installed program is usually a .cmd shim, which cannot be
// spawned directly (Node refuses .cmd/.bat without a shell). It is run through cmd.exe with every argument
// quoted; an argument cmd.exe cannot carry safely is refused instead of being passed through.
function findOnPath(command, env) {
  const exts = String(env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  const dirs = /[\\/]/.test(command) ? [''] : String(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean);
  const names = path.extname(command) ? [command] : [...exts.map((e) => command + e), command];
  for (const dir of dirs) {
    for (const name of names) {
      const p = dir ? path.join(dir, name) : path.resolve(name);
      try { if (fs.statSync(p).isFile()) return p; } catch (e) { /* next */ }
    }
  }
  return null;
}
function resolveCommand(command, args, env) {
  if (process.platform !== 'win32') return { command, args, verbatim: false };
  const found = findOnPath(command, env);
  if (!found) return { command, args, verbatim: false };
  if (!/\.(?:cmd|bat)$/i.test(found)) return { command: found, args, verbatim: false };
  const bad = [found, ...args].find((a) => /["%\r\n]/.test(String(a)));
  if (bad !== undefined) throw new Error('"' + command + '" is a .cmd program and an argument has characters (quotes or %) that cannot be passed to it safely.');
  const quoted = [found, ...args].map((a) => '"' + String(a) + '"').join(' ');
  return { command: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', '"' + quoted + '"'], verbatim: true };
}

class McpClient {
  constructor(options) {
    this.name = options.name || 'mcp';
    this.command = options.command;
    this.args = Array.isArray(options.args) ? options.args : [];
    this.env = options.env || {};
    this.cwd = options.cwd;
    this.child = null;
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = '';
    this.stderr = '';
    this.closed = false;
    this.serverInfo = null;
    this.protocolVersion = '';
    this.instructions = '';
    this.capabilities = {};
  }

  start(timeoutMs = 30000) {
    if (this.child) return Promise.resolve(this);
    return new Promise((resolve, reject) => {
      // close() while the handshake is in flight must settle this promise, or a quitting app waits on it forever.
      this._startReject = reject;
      const env = { ...process.env, ...this.env };
      let run;
      try { run = resolveCommand(this.command, this.args, env); } catch (e) { reject(new Error('MCP server "' + this.name + '" could not start: ' + e.message)); return; }
      const child = spawn(run.command, run.args, {
        cwd: this.cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: false, windowsVerbatimArguments: run.verbatim,
      });
      this.child = child;
      const fail = (error) => {
        if (!this.closed) {
          this.closed = true;
          this._startReject = null;
          this.buffer = '';
          this.stderr = '';
          cleanupStreams(child);
          killTree(child);
          this.child = null;
          reject(error);
        }
      };
      child.on('error', (e) => fail(new Error('MCP server "' + this.name + '" could not start: ' + (e && e.code === 'ENOENT'
        ? 'the program "' + this.command + '" was not found on this computer. Install the program that provides it, then turn the plugin off and on again.'
        : e.message))));
      child.on('exit', (code, signal) => {
        const tail = this.stderr ? ': ' + this.stderr.slice(-300) : '';
        const reason = 'MCP server "' + this.name + '" stopped (' + (signal || 'exit ' + code) + ')' + tail;
        for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error(reason)); }
        this.pending.clear();
        this.buffer = '';
        this.stderr = '';
        cleanupStreams(child);
        if (this.child === child) this.child = null;
        if (!this.closed) { this.closed = true; reject(new Error(reason)); }
      });
      child.stdout.on('data', (chunk) => this._data(chunk));
      child.stderr.on('data', (chunk) => { this.stderr = (this.stderr + chunk.toString()).slice(-4000); });
      child.stdin.on('error', () => {});

      this.request('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'Zenith', version: clientVersion() },
      }, timeoutMs).then((result) => {
        this._startReject = null;
        this.serverInfo = result && result.serverInfo ? result.serverInfo : null;
        this.protocolVersion = (result && result.protocolVersion) || PROTOCOL_VERSION;
        this.instructions = result && typeof result.instructions === 'string' ? result.instructions : '';
        this.capabilities = (result && result.capabilities) || {};
        this._write({ jsonrpc: '2.0', method: 'notifications/initialized' });
        resolve(this);
      }).catch(fail);
    });
  }

  _data(chunk) {
    this.buffer += chunk.toString();
    if (this.buffer.length > MAX_LINE) {
      this.buffer = '';
      for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error('MCP server output exceeded line limit.')); }
      this.pending.clear();
      return;
    }
    let index;
    while ((index = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, index).trim();
      this.buffer = this.buffer.slice(index + 1);
      if (!line) continue;
      let message;
      try { message = JSON.parse(line); } catch (e) { continue; }
      if (message && message.id !== undefined && this.pending.has(message.id)) {
        const entry = this.pending.get(message.id);
        this.pending.delete(message.id);
        clearTimeout(entry.timer);
        if (message.error) entry.reject(new Error(message.error.message || ('MCP error ' + message.error.code)));
        else entry.resolve(message.result);
      }
    }
  }

  _write(message) {
    if (!this.child || this.closed) throw new Error('MCP server "' + this.name + '" is not running.');
    this.child.stdin.write(JSON.stringify(message) + '\n');
  }

  request(method, params, timeoutMs = 60000) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('MCP request "' + method + '" timed out.')); }, Math.max(1000, timeoutMs));
      if (timer.unref) timer.unref();
      this.pending.set(id, { resolve, reject, timer });
      try { this._write({ jsonrpc: '2.0', id, method, params: params || {} }); }
      catch (e) { clearTimeout(timer); this.pending.delete(id); reject(e); }
    });
  }

  async listTools(timeoutMs = 60000) {
    const tools = [];
    let cursor;
    for (let page = 0; page < 50; page++) {
      const result = await this.request('tools/list', cursor ? { cursor } : {}, timeoutMs);
      const batch = result && Array.isArray(result.tools) ? result.tools : [];
      for (const tool of batch) {
        if (tool && typeof tool.name === 'string' && tool.name) tools.push({
          name: tool.name,
          description: typeof tool.description === 'string' ? tool.description : '',
          inputSchema: tool.inputSchema && typeof tool.inputSchema === 'object' ? tool.inputSchema : { type: 'object', properties: {} },
        });
      }
      cursor = result && typeof result.nextCursor === 'string' ? result.nextCursor : '';
      if (!cursor) break;
    }
    return tools;
  }

  callTool(name, args, timeoutMs = 300000) {
    return this.request('tools/call', { name, arguments: args && typeof args === 'object' ? args : {} }, timeoutMs);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    if (this._startReject) { const reject = this._startReject; this._startReject = null; try { reject(new Error('MCP server "' + this.name + '" was closed.')); } catch (e) {} }
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error('MCP server closed.')); }
    this.pending.clear();
    this.buffer = '';
    this.stderr = '';
    const child = this.child;
    this.child = null;
    cleanupStreams(child);
    killTree(child);
  }
}

module.exports = { McpClient, PROTOCOL_VERSION, resolveCommand };
