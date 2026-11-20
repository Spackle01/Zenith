'use strict';
require('./tmpclean.cjs');                       // removes the temp folders this test makes when it ends

// How an MCP server's command is started. A plugin names a program ("od", "npx", "uvx"); on Windows that is
// usually a .cmd shim, which Node cannot spawn directly. A tiny stdio MCP server stands in for the program.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { McpClient, resolveCommand } = require('../app/mcp-client.cjs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-mcp-command-'));
test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* best effort */ } });

// Answers initialize and tools/list, and has one tool that reports how it was started.
const SERVER = `
let buf = '';
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (!line) continue;
    const m = JSON.parse(line);
    const reply = (result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\\n');
    if (m.method === 'initialize') reply({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake-od', version: '1' } });
    else if (m.method === 'tools/list') reply({ tools: [{ name: 'argv', description: 'How I was started', inputSchema: { type: 'object', properties: {} } }] });
    else if (m.method === 'tools/call') reply({ content: [{ type: 'text', text: JSON.stringify(process.argv.slice(2)) }] });
  }
});`;
const server = path.join(tmp, 'server.js');
fs.writeFileSync(server, SERVER);

const win = process.platform === 'win32';

test('a program that is a .cmd shim on PATH is started through cmd.exe with its arguments intact', { skip: !win }, async () => {
  const bin = path.join(tmp, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'fakeod.cmd'), '@echo off\r\n"' + process.execPath + '" "' + server + '" %*\r\n');
  const env = { PATH: bin + path.delimiter + process.env.PATH };
  const args = ['mcp', '--daemon-url', 'http://127.0.0.1:7456', 'two words', 'a&b'];
  const run = resolveCommand('fakeod', args, { ...process.env, ...env });
  assert.match(run.command, /cmd\.exe$/i);
  assert.equal(run.verbatim, true);

  const client = new McpClient({ name: 'fakeod', command: 'fakeod', args, env });
  await client.start(15000);
  try {
    const tools = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name), ['argv']);
    const result = await client.callTool('argv', {});
    assert.deepEqual(JSON.parse(result.content[0].text), args);
  } finally { client.close(); }
});

test('a real executable is started directly, by its bare name', { skip: !win }, () => {
  const run = resolveCommand('node', ['x.js'], process.env);
  assert.match(run.command, /node\.exe$/i);
  assert.equal(run.verbatim, false);
  assert.deepEqual(run.args, ['x.js']);
});

test('an argument cmd.exe cannot carry safely is refused, not mangled', { skip: !win }, () => {
  const bin = path.join(tmp, 'bin2');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'fakeod.cmd'), '@echo off\r\n');
  const env = { ...process.env, PATH: bin + path.delimiter + process.env.PATH };
  assert.throws(() => resolveCommand('fakeod', ['%PATH%'], env), /cannot be passed to it safely/);
  assert.throws(() => resolveCommand('fakeod', ['a"b'], env), /cannot be passed to it safely/);
});

test('a program that is not installed says which one and what to do', async () => {
  const client = new McpClient({ name: 'missing', command: 'zenith-test-no-such-program', args: ['mcp'] });
  await assert.rejects(client.start(5000), (e) => {
    assert.match(e.message, /"zenith-test-no-such-program" was not found on this computer/);
    assert.match(e.message, /Install the program that provides it/);
    return true;
  });
});

test('a plain command with arguments works on every system', async () => {
  const client = new McpClient({ name: 'plain', command: process.execPath, args: [server, 'one', 'two words'] });
  await client.start(15000);
  try {
    const result = await client.callTool('argv', {});
    assert.deepEqual(JSON.parse(result.content[0].text), ['one', 'two words']);
  } finally { client.close(); }
});
