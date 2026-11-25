'use strict';

// Minimal MCP server (stdio, newline-delimited JSON-RPC) that the subscription CLIs start to reach
// Zenith's tools. Runs under Electron as plain Node (ELECTRON_RUN_AS_NODE=1). argv[2] is a per-run
// file with { url, token, agent }; every request is forwarded to the main process.

const fs = require('node:fs');
const http = require('node:http');
const agent = new http.Agent({ keepAlive: true, maxSockets: 16 });

let run;
try { run = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')); } catch (e) { process.exit(1); }

function post(route, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify({ token: run.token, agent: run.agent, ...body });
    const u = new URL(route, run.url);
    const req = http.request(u, { agent, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } }, (res) => {
      let s = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { s += d; });
      res.on('end', () => { try { resolve(JSON.parse(s)); } catch (e) { reject(new Error('Bad reply from Zenith.')); } });
    });
    req.on('error', reject);
    req.end(data);
  });
}

const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');

async function handle(m) {
  const { id, method, params } = m;
  if (id === undefined || id === null) return; // notifications
  try {
    if (method === 'initialize') {
      return send({ id, result: { protocolVersion: (params && params.protocolVersion) || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'zenith', version: '1' } } });
    }
    if (method === 'ping') return send({ id, result: {} });
    if (method === 'tools/list') {
      const r = await post('/tools', {});
      return send({ id, result: { tools: (r.tools || []).map((t) => ({ name: t.name, description: t.description, inputSchema: t.parameters })) } });
    }
    if (method === 'tools/call') {
      const r = await post('/call', { name: params && params.name, args: (params && params.arguments) || {} });
      const result = r.result === undefined ? { error: 'No result.' } : r.result;
      // A picture the tool showed travels as an image block, so the CLI's model sees it.
      const content = [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result) }];
      for (const img of Array.isArray(r.images) ? r.images : []) if (img && img.data) content.push({ type: 'image', data: img.data, mimeType: img.mediaType || 'image/png' });
      return send({ id, result: { content, isError: Boolean(result && result.error) } });
    }
    send({ id, error: { code: -32601, message: 'Method not found' } });
  } catch (e) {
    send({ id, error: { code: -32000, message: String((e && e.message) || e) } });
  }
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (!line) continue;
    let m; try { m = JSON.parse(line); } catch (e) { continue; }
    handle(m);
  }
});
process.stdin.on('end', () => process.exit(0));
