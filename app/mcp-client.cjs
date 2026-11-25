'use strict';

const { spawn } = require('node:child_process');
const { killTree } = require('./proctree.cjs');
const rust = require('./rust-bridge.cjs');

const PROTOCOL_VERSION = '2025-06-18';
const MAX_LINE = 4 * 1024 * 1024;
let _clientVersion = '';
const clientVersion = () => (_clientVersion ||= require('../package.json').version);

function cleanupStreams(child) {
  if (!child) return;
  for (const s of [child.stdout, child.stderr, child.stdin]) {
    if (!s) continue;
    try { s.removeAllListeners(); } catch (e) {}
    try { s.destroy(); } catch (e) {}
  }
}

const resolveCommand = (command, args, env) => rust.callSync('tools.mcp.resolve_command', {
  command: String(command || ''), args: (args || []).map(String), pathEnv: String((env && (env.PATH || env.Path)) || ''),
  pathextEnv: String((env && env.PATHEXT) || ''), isWindows: process.platform === 'win32', comspec: process.env.ComSpec || 'cmd.exe',
});
const checkEndpoint = (value) => rust.callSync('tools.mcp.check_endpoint', { url: String(value || '') });
const checkHeaders = (input) => rust.callSync('tools.mcp.check_headers', { headers: input == null ? null : input });

class McpClient {
  constructor(options) {
    this.name = options.name || 'mcp'; this.command = options.command;
    this.args = Array.isArray(options.args) ? options.args : []; this.env = options.env || {}; this.cwd = options.cwd;
    this.child = null; this.nextId = 1; this.pending = new Map(); this.buffer = ''; this.stderr = ''; this.closed = false;
    this.serverInfo = null; this.protocolVersion = ''; this.instructions = ''; this.capabilities = {};
  }

  _applyInit(res) {
    this.serverInfo = res && res.serverInfo ? res.serverInfo : null;
    this.protocolVersion = (res && res.protocolVersion) || PROTOCOL_VERSION;
    this.instructions = res && typeof res.instructions === 'string' ? res.instructions : '';
    this.capabilities = (res && res.capabilities) || {};
  }

  _rejectAll(reason) {
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error(reason)); }
    this.pending.clear();
  }

  _resolvePending(m) {
    if (!m || m.id === undefined || !this.pending.has(m.id)) return false;
    const p = this.pending.get(m.id);
    this.pending.delete(m.id);
    clearTimeout(p.timer);
    if (m.error) p.reject(new Error(m.error.message || ('MCP error ' + m.error.code))); else p.resolve(m.result);
    return true;
  }

  start(timeoutMs = 30000) {
    if (this.child) return Promise.resolve(this);
    return new Promise((resolve, reject) => {
      this._startReject = reject;
      const env = { ...process.env, ...this.env };
      let run;
      try { run = resolveCommand(this.command, this.args, env); } catch (e) { return reject(new Error('MCP server "' + this.name + '" could not start: ' + e.message)); }
      const child = spawn(run.command, run.args, { cwd: this.cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: false, windowsVerbatimArguments: run.verbatim });
      this.child = child;
      const fail = (error) => {
        if (this.closed) return;
        this.closed = true; this._startReject = null; this.buffer = ''; this.stderr = '';
        cleanupStreams(child); killTree(child); this.child = null; reject(error);
      };
      child.on('error', (e) => fail(new Error('MCP server "' + this.name + '" could not start: ' + (e && e.code === 'ENOENT' ? 'the program "' + this.command + '" was not found on this computer. Install the program that provides it, then turn the plugin off and on again.' : e.message))));
      child.on('exit', (code, signal) => {
        this._rejectAll('MCP server "' + this.name + '" stopped (' + (signal || 'exit ' + code) + ')' + (this.stderr ? ': ' + this.stderr.slice(-300) : ''));
        this.buffer = ''; this.stderr = ''; cleanupStreams(child);
        if (this.child === child) this.child = null;
        if (!this.closed) { this.closed = true; reject(new Error('MCP server "' + this.name + '" stopped (' + (signal || 'exit ' + code) + ')')); }
      });
      child.stdout.on('data', (chunk) => this._data(chunk));
      child.stderr.on('data', (chunk) => { this.stderr = (this.stderr + chunk.toString()).slice(-4000); });
      child.stdin.on('error', () => {});
      this.request('initialize', { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'Zenith', version: clientVersion() } }, timeoutMs)
        .then((res) => { this._startReject = null; this._applyInit(res); this._write({ jsonrpc: '2.0', method: 'notifications/initialized' }); resolve(this); })
        .catch(fail);
    });
  }

  _data(chunk) {
    this.buffer += chunk.toString();
    if (this.buffer.length > MAX_LINE) { this.buffer = ''; return this._rejectAll('MCP server output exceeded line limit.'); }
    for (let idx; (idx = this.buffer.indexOf('\n')) >= 0;) {
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (!line) continue;
      try { this._resolvePending(JSON.parse(line)); } catch (e) {}
    }
  }

  _write(message) {
    if (!this.child || this.closed) throw new Error('MCP server "' + this.name + '" is not running.');
    this.child.stdin.write(JSON.stringify(message) + '\n');
  }

  _pendingReq(method, timeoutMs, sendFn) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('MCP request "' + method + '" timed out.')); }, Math.max(1000, timeoutMs));
      if (timer.unref) timer.unref();
      this.pending.set(id, { resolve, reject, timer });
      try { sendFn(id, timer); } catch (e) { clearTimeout(timer); this.pending.delete(id); reject(e); }
    });
  }

  request(method, params, timeoutMs = 60000) {
    return this._pendingReq(method, timeoutMs, (id) => this._write({ jsonrpc: '2.0', id, method, params: params || {} }));
  }

  async _paged(method, field, op, maxPages, timeoutMs) {
    const out = [];
    for (let page = 0, cursor = ''; page < maxPages; page++) {
      const res = await this.request(method, cursor ? { cursor } : {}, timeoutMs);
      out.push(...rust.callSync(op, { batch: res && Array.isArray(res[field]) ? res[field] : [] }));
      cursor = res && typeof res.nextCursor === 'string' ? res.nextCursor : '';
      if (!cursor) break;
    }
    return out;
  }

  listTools(timeoutMs = 60000) { return this._paged('tools/list', 'tools', 'tools.mcp.normalize_tools', 50, timeoutMs); }
  callTool(name, args, timeoutMs = 300000) { return this.request('tools/call', { name, arguments: args && typeof args === 'object' ? args : {} }, timeoutMs); }
  listResources(timeoutMs = 60000) { return this._paged('resources/list', 'resources', 'tools.mcp.normalize_resources', 20, timeoutMs); }
  async listResourceTemplates(timeoutMs = 60000) {
    const res = await this.request('resources/templates/list', {}, timeoutMs);
    return rust.callSync('tools.mcp.normalize_templates', { batch: res && Array.isArray(res.resourceTemplates) ? res.resourceTemplates : [] });
  }
  async readResource(uri, timeoutMs = 120000) {
    const res = await this.request('resources/read', { uri: String(uri) }, timeoutMs);
    return rust.callSync('tools.mcp.normalize_resource_contents', { contents: res && Array.isArray(res.contents) ? res.contents : [], uri: String(uri) });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    if (this._startReject) { const r = this._startReject; this._startReject = null; try { r(new Error('MCP server "' + this.name + '" was closed.')); } catch (e) {} }
    this._rejectAll('MCP server closed.');
    this.buffer = ''; this.stderr = '';
    const child = this.child; this.child = null;
    cleanupStreams(child); killTree(child);
  }
}

function netFetch() {
  try { const e = require('electron'); if (e && e.net && typeof e.net.fetch === 'function') return e.net.fetch.bind(e.net); } catch (e) {}
  return globalThis.fetch;
}

async function readSse(res, onEvent) {
  if (!res.body) return;
  const reader = res.body.getReader(), decoder = new TextDecoder();
  let buf = '', name = 'message', data = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      if (buf.length > MAX_LINE * 2) throw new Error('MCP server output exceeded line limit.');
      const parsed = rust.callSync('tools.mcp.parse_sse_lines', { buf, name, data });
      buf = parsed.rest; name = parsed.name; data = parsed.data;
      for (const ev of parsed.events) if (onEvent(ev.name, ev.data) === false) return;
    }
    if (data.length) onEvent(name, data.join('\n'));
  } finally { try { await reader.cancel(); } catch (e) {} }
}

class HttpMcpClient extends McpClient {
  constructor(options) {
    super({ name: options.name, command: '' });
    this.url = checkEndpoint(options.url); this.headers = checkHeaders(options.headers);
    this.fetchImpl = typeof options.fetch === 'function' ? options.fetch : null;
    this.sessionId = ''; this.postUrl = this.url; this.legacy = false; this.life = new AbortController();
    this.oauth = options.oauth || null; this.started = false;
  }

  _out(url, init) { return (this.fetchImpl || netFetch())(url, init); }
  _headers(token) {
    return rust.callSync('tools.mcp.build_http_headers', { base: this.headers, protocolVersion: this.protocolVersion || PROTOCOL_VERSION, sessionId: this.sessionId || '', token: token || '' });
  }

  async start(timeoutMs = 30000) {
    if (this.started) return this;
    this.started = true;
    const init = { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'Zenith', version: clientVersion() } };
    try {
      let res;
      try { res = await this._initialize(init, timeoutMs); }
      catch (e) {
        if (this.closed || ![400, 404, 405].includes(e && e.status)) throw e;
        await this._startStream(timeoutMs);
        res = await this.request('initialize', init, timeoutMs);
      }
      this._applyInit(res);
      await this._notify({ jsonrpc: '2.0', method: 'notifications/initialized' });
    } catch (e) {
      this.close();
      throw new Error('MCP server "' + this.name + '" could not be reached: ' + ((e && e.message) || String(e)));
    }
    return this;
  }

  async _initialize(params, timeoutMs) {
    const m = await this._post({ jsonrpc: '2.0', id: this.nextId++, method: 'initialize', params }, timeoutMs);
    if (m.error) throw new Error(m.error.message || 'MCP error ' + m.error.code);
    return m.result;
  }

  async _post(message, timeoutMs) {
    if (this.closed) throw new Error('MCP server "' + this.name + '" is not running.');
    const ctl = new AbortController(), abort = () => ctl.abort();
    this.life.signal.addEventListener('abort', abort, { once: true });
    const arm = () => setTimeout(() => { ctl.timedOut = true; ctl.abort(); }, Math.max(1000, timeoutMs));
    let timer = arm();
    try {
      const send = (token) => this._out(this.postUrl, { method: 'POST', headers: this._headers(token), body: JSON.stringify(message), signal: ctl.signal });
      const own = Object.keys(this.headers).some((k) => k.toLowerCase() === 'authorization'), oauth = this.oauth && !own ? this.oauth : null;
      let res = await send(oauth ? await oauth.token() : null);
      if (res.status === 401 && oauth) {
        const header = res.headers.get('www-authenticate');
        await res.text().catch(() => ''); clearTimeout(timer);
        const token = await oauth.signIn(header); timer = arm(); res = await send(token);
      }
      const sid = res.headers.get('mcp-session-id');
      if (sid) this.sessionId = sid;
      if (!res.ok) { const text = await res.text().catch(() => ''); throw Object.assign(new Error(rust.callSync('tools.mcp.parse_http_status_err', { status: res.status, text })), { status: res.status }); }
      if (message.id === undefined) { await res.text().catch(() => ''); return null; }
      let found = null;
      if (/text\/event-stream/i.test(String(res.headers.get('content-type') || ''))) {
        await readSse(res, (_name, data) => {
          let m; try { m = JSON.parse(data); } catch (e) { return true; }
          const hit = rust.callSync('tools.mcp.extract_jsonrpc_reply', { parsed: m, id: message.id, method: message.method || '' });
          if (hit.ok) { found = hit.message; return false; }
          return true;
        });
      } else {
        let m; try { m = await res.json(); } catch (e) { throw new Error('The server answered with something that is not JSON.'); }
        const hit = rust.callSync('tools.mcp.extract_jsonrpc_reply', { parsed: m, id: message.id, method: message.method || '' });
        if (!hit.ok) throw new Error(hit.error);
        found = hit.message;
      }
      if (!found) throw new Error('The server did not answer "' + (message.method || 'the request') + '".');
      return found;
    } catch (e) {
      if (ctl.timedOut && !this.closed) throw new Error('MCP request "' + (message.method || '') + '" timed out.');
      throw e;
    } finally { clearTimeout(timer); this.life.signal.removeEventListener('abort', abort); }
  }

  _notify(message) { return this.legacy ? this._postLegacy(message, 30000) : this._post(message, 30000); }

  request(method, params, timeoutMs = 60000) {
    if (this.legacy) return this._legacyRequest(method, params, timeoutMs);
    const send = () => this._post({ jsonrpc: '2.0', id: this.nextId++, method, params: params || {} }, timeoutMs);
    return send().catch(async (e) => {
      if (!(e && e.status === 404 && this.sessionId && method !== 'initialize' && !this.closed)) throw e;
      this.sessionId = '';
      await this._initialize({ protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'Zenith', version: clientVersion() } }, timeoutMs);
      await this._post({ jsonrpc: '2.0', method: 'notifications/initialized' }, timeoutMs);
      return send();
    }).then((m) => { if (m.error) throw new Error(m.error.message || 'MCP error ' + m.error.code); return m.result; });
  }

  async _startStream(timeoutMs) {
    this.legacy = true;
    const res = await this._out(this.url, { method: 'GET', headers: { ...this.headers, Accept: 'text/event-stream' }, signal: this.life.signal });
    if (!res.ok) throw Object.assign(new Error('HTTP ' + res.status), { status: res.status });
    let got, bad;
    const endpoint = new Promise((resolve, reject) => { got = resolve; bad = reject; });
    readSse(res, (name, data) => {
      if (name === 'endpoint') {
        const chk = rust.callSync('tools.mcp.check_stream_endpoint', { data, baseUrl: this.url });
        if (!chk.ok) { bad(new Error(chk.error)); return false; }
        got(chk.url); return true;
      }
      try { this._resolvePending(JSON.parse(data)); } catch (e) {}
      return true;
    }).catch(bad).then(() => { bad(new Error('The server closed its stream.')); this._rejectAll('MCP server "' + this.name + '" closed its stream.'); });
    const timer = setTimeout(() => bad(new Error('The server did not name an address to send to.')), Math.max(1000, timeoutMs));
    try { this.postUrl = await endpoint; } finally { clearTimeout(timer); }
  }

  async _postLegacy(message, timeoutMs) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), Math.max(1000, timeoutMs));
    try {
      const res = await this._out(this.postUrl, { method: 'POST', headers: this._headers(), body: JSON.stringify(message), signal: AbortSignal.any([ctl.signal, this.life.signal]) });
      if (!res.ok) throw Object.assign(new Error('HTTP ' + res.status), { status: res.status });
      await res.text().catch(() => '');
    } finally { clearTimeout(timer); }
  }

  _legacyRequest(method, params, timeoutMs) {
    return this._pendingReq(method, timeoutMs, (id, timer) => this._postLegacy({ jsonrpc: '2.0', id, method, params: params || {} }, timeoutMs).catch((e) => { clearTimeout(timer); this.pending.delete(id); throw e; }).catch((e) => { const p = this.pending.get(id); if (p) { this.pending.delete(id); p.reject(e); } }));
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this._rejectAll('MCP server closed.');
    if (this.sessionId && !this.legacy) {
      try { this._out(this.postUrl, { method: 'DELETE', headers: { ...this.headers, 'Mcp-Session-Id': this.sessionId, 'MCP-Protocol-Version': this.protocolVersion || PROTOCOL_VERSION }, signal: AbortSignal.timeout(3000) }).catch(() => {}); } catch (e) {}
    }
    this.life.abort();
  }
}

module.exports = { McpClient, HttpMcpClient, resolveCommand, checkEndpoint, checkHeaders };
