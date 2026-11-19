'use strict';
// The asar helper of app/engine.cjs: a path handed to another program (a CLI, node running the MCP
// bridge) must point into app.asar.unpacked when the app runs from an asar, and be unchanged otherwise.

const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const { asarUnpacked } = require('../app/engine.cjs');

test('a path inside app.asar points into app.asar.unpacked', () => {
  assert.strictEqual(
    asarUnpacked('C:\\Program Files\\Zenith\\resources\\app.asar\\app\\harness\\mcp-bridge.cjs'),
    'C:\\Program Files\\Zenith\\resources\\app.asar.unpacked\\app\\harness\\mcp-bridge.cjs');
  assert.strictEqual(
    asarUnpacked('/opt/Zenith/resources/app.asar/app/harness/mcp-bridge.cjs'),
    '/opt/Zenith/resources/app.asar.unpacked/app/harness/mcp-bridge.cjs');
});

test('a path with no asar segment is unchanged', () => {
  const dev = path.join(__dirname, '..', 'app', 'harness', 'mcp-bridge.cjs');
  assert.strictEqual(asarUnpacked(dev), dev);
  assert.strictEqual(asarUnpacked('C:\\dev\\app\\harness\\mcp-bridge.cjs'), 'C:\\dev\\app\\harness\\mcp-bridge.cjs');
});

test('only a whole app.asar segment is replaced', () => {
  assert.strictEqual(
    asarUnpacked('C:\\x\\app.asar\\app\\asar\\app.asar\\mcp-bridge.cjs'),
    'C:\\x\\app.asar.unpacked\\app\\asar\\app.asar\\mcp-bridge.cjs');
});
