'use strict';
const rust = require('./rust-bridge.cjs'), PROTOCOL_VERSION = '2025-06-18', MAX_LINE = 4 * 1024 * 1024;
let _clientVersion = '';
const initParams = () => ({ protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'Zenith', version: clientVersion() } });
const clientVersion = () => (_clientVersion ||= require('../package.json').version);
const commandOptions = (command, args, env) => ({
  command: String(command || ''), args: (args || []).map(String), pathEnv: String((env && (env.PATH || env.Path)) || ''),
  pathextEnv: String((env && env.PATHEXT) || ''), isWindows: process.platform === 'win32', comspec: process.env.ComSpec || 'cmd.exe',
});
const resolveCommand = (command, args, env) => rust.callSync('tools.mcp.resolve_command', commandOptions(command, args, env));
const checkEndpoint = (value) => rust.callSync('tools.mcp.check_endpoint', { url: String(value || '') });
const checkHeaders = (input) => rust.callSync('tools.mcp.check_headers', { headers: input == null ? null : input });
class McpProtocolClient {
  constructor(options) {
    this.name = options.name || 'mcp'; this.nextId = 1; this.pending = new Map(); this.closed = false;
    this.serverInfo = null; this.protocolVersion = ''; this.instructions = ''; this.capabilities = {};
  }
  _applyInit(res) { Object.assign(this, rust.callSync('tools.mcp.normalize_init', { res: res || null, protocolVersion: PROTOCOL_VERSION })); }
  _rejectAll(reason) {
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error(reason)); }
    this.pending.clear();
  }
  _resolvePending(m) {
    if (!m || m.id === undefined || !this.pending.has(m.id)) return false;
    const p = this.pending.get(m.id), r = rust.callSync('tools.mcp.classify_jsonrpc', { msg: m });
    this.pending.delete(m.id); clearTimeout(p.timer); if (!r.ok) p.reject(new Error(r.error)); else p.resolve(r.result); return true;
  }
  _pendingReq(method, timeoutMs, sendFn) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('MCP request "' + method + '" timed out.')); }, Math.max(1000, timeoutMs));
      if (timer.unref) timer.unref(); this.pending.set(id, { resolve, reject, timer });
      const failed = (e) => { if (this.pending.delete(id)) { clearTimeout(timer); reject(e); } };
      try { Promise.resolve(sendFn(id)).catch(failed); } catch (e) { failed(e); }
    });
  }
  async _paged(method, maxPages, timeoutMs) {
    const out = [];
    for (let page = 0, cursor = ''; page < maxPages; page++) {
      const pageResult = await this.request(method, cursor ? { cursor } : {}, timeoutMs), next = rust.callSync('tools.mcp.normalize_page', { method, page: pageResult });
      out.push(...next.items); cursor = next.cursor; if (!cursor) break;
    }
    return out;
  }
  listTools(timeoutMs = 60000) { return this._paged('tools/list', 50, timeoutMs); }
  callTool(name, args, timeoutMs = 300000) { return this.request('tools/call', { name, arguments: args && typeof args === 'object' ? args : {} }, timeoutMs); }
  listResources(timeoutMs = 60000) { return this._paged('resources/list', 20, timeoutMs); }
  listResourceTemplates(timeoutMs = 60000) { return this._paged('resources/templates/list', 1, timeoutMs); }
  async readResource(uri, timeoutMs = 120000) {
    const res = await this.request('resources/read', { uri: String(uri) }, timeoutMs);
    return rust.callSync('tools.mcp.normalize_resource_contents', { contents: res && Array.isArray(res.contents) ? res.contents : [], uri: String(uri) });
  }
}
let stdioSeq = 0;
const stdio = (op, params) => rust.call('tools.mcp.stdio.' + op, params);
class McpClient extends McpProtocolClient {
  constructor(options) { super(options); this.launch = options; this.id = ++stdioSeq; this.child = null; this.buffer = ''; this.stderr = ''; }
  async start(timeoutMs = 30000) {
    if (this.child) return this; if (this.closed) throw new Error('MCP server closed.');
    const { command, cwd, args } = this.launch;
    const env = Object.fromEntries(Object.entries({ ...process.env, ...this.launch.env })
      .filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]));
    try {
      this.child = rust.callSync('tools.mcp.stdio.start', { ...commandOptions(command, Array.isArray(args) ? args : [], env), id: this.id, name: this.name, cwd, env, });
      this._applyInit(await this.request('initialize', initParams(), timeoutMs)); await stdio('ready', { id: this.id }); return this;
    } catch (error) { this.close(); throw error; }
  }
  request(method, params, timeoutMs = 60000) {
    if (this.closed || !this.child) return Promise.reject(new Error('MCP server "' + this.name + '" is not running.'));
    return stdio('request', { id: this.id, method, params: params || {}, timeoutMs: Math.max(1000, timeoutMs) });
  }
  close() {
    if (this.closed) return; this.closed = true; this.buffer = ''; this.stderr = '';
    if (this.child) {
      this.child = null;
      try { rust.callSync('tools.mcp.stdio.stop', { id: this.id }); } catch {}
    }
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
      if (done) break; buf += decoder.decode(value, { stream: true }); if (buf.length > MAX_LINE * 2) throw new Error('MCP server output exceeded line limit.');
      const parsed = rust.callSync('tools.mcp.parse_sse_lines', { buf, name, data });
      buf = parsed.rest; name = parsed.name; data = parsed.data; for (const ev of parsed.events) if (onEvent(ev.name, ev.data) === false) return;
    }
    if (data.length) onEvent(name, data.join('\n'));
  } finally { try { await reader.cancel(); } catch (e) {} }
}
class HttpMcpClient extends McpProtocolClient {
  constructor(options) {
    super(options); this.url = checkEndpoint(options.url); this.headers = checkHeaders(options.headers);
    this.fetchImpl = typeof options.fetch === 'function' ? options.fetch : null; this.sessionId = ''; this.postUrl = this.url; this.legacy = false; this.life = new AbortController();
    this.oauth = options.oauth || null; this.started = false;
  }
  _out(url, init) { return (this.fetchImpl || netFetch())(url, init); }
  _headers(token) {
    return rust.callSync('tools.mcp.build_http_headers', { base: this.headers, protocolVersion: this.protocolVersion || PROTOCOL_VERSION, sessionId: this.sessionId || '', token: token || '' });
  }
  async start(timeoutMs = 30000) {
    if (this.started) return this; this.started = true;
    const init = initParams();
    try {
      let res;
      try { res = await this._initialize(init, timeoutMs); }
      catch (e) { if (this.closed || ![400, 404, 405].includes(e && e.status)) throw e; await this._startStream(timeoutMs); res = await this.request('initialize', init, timeoutMs); }
      this._applyInit(res); await this._notify({ jsonrpc: '2.0', method: 'notifications/initialized' });
    } catch (e) { this.close(); throw new Error('MCP server "' + this.name + '" could not be reached: ' + ((e && e.message) || String(e))); }
    return this;
  }
  async _initialize(params, timeoutMs) {
    const m = await this._post({ jsonrpc: '2.0', id: this.nextId++, method: 'initialize', params }, timeoutMs);
    if (m.error) throw new Error(m.error.message || 'MCP error ' + m.error.code); return m.result;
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
        if (!hit.ok) throw new Error(hit.error); found = hit.message;
      }
      if (!found) throw new Error('The server did not answer "' + (message.method || 'the request') + '".'); return found;
    } catch (e) {
      if (ctl.timedOut && !this.closed) throw new Error('MCP request "' + (message.method || '') + '" timed out.'); throw e;
    } finally { clearTimeout(timer); this.life.signal.removeEventListener('abort', abort); }
  }
  _notify(message) { return this.legacy ? this._postLegacy(message, 30000) : this._post(message, 30000); }
  request(method, params, timeoutMs = 60000) {
    if (this.legacy) return this._legacyRequest(method, params, timeoutMs);
    const send = () => this._post({ jsonrpc: '2.0', id: this.nextId++, method, params: params || {} }, timeoutMs);
    return send().catch(async (e) => {
      if (!(e && e.status === 404 && this.sessionId && method !== 'initialize' && !this.closed)) throw e; this.sessionId = '';
      await this._initialize(initParams(), timeoutMs); await this._post({ jsonrpc: '2.0', method: 'notifications/initialized' }, timeoutMs); return send();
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
      if (!res.ok) throw Object.assign(new Error('HTTP ' + res.status), { status: res.status }); await res.text().catch(() => '');
    } finally { clearTimeout(timer); }
  }
  _legacyRequest(method, params, timeoutMs) { return this._pendingReq(method, timeoutMs, (id) => this._postLegacy({ jsonrpc: '2.0', id, method, params: params || {} }, timeoutMs)); }
  close() {
    if (this.closed) return; this.closed = true; this._rejectAll('MCP server closed.');
    if (this.sessionId && !this.legacy) {
      try { this._out(this.postUrl, { method: 'DELETE', headers: { ...this.headers, 'Mcp-Session-Id': this.sessionId, 'MCP-Protocol-Version': this.protocolVersion || PROTOCOL_VERSION }, signal: AbortSignal.timeout(3000) }).catch(() => {}); } catch (e) {}
    }
    this.life.abort();
  }
}
module.exports = { McpClient, HttpMcpClient, resolveCommand, checkEndpoint, checkHeaders };
