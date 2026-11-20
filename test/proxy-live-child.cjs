'use strict';

// Run by test/proxy-live.test.cjs under Electron, once per mode: does a request go through the proxy that the environment names?
// A local "proxy" that only records what it is asked: a CONNECT for https, a plain request for http. The result is printed as one JSON line.
const { app, net } = require('electron');
const http = require('node:http');

const seen = [];
const proxy = http.createServer((req, res) => { seen.push('HTTP ' + req.method + ' ' + req.url); res.writeHead(502); res.end(); });
proxy.on('connect', (req, socket) => { seen.push('CONNECT ' + req.url); socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); });

proxy.listen(0, '127.0.0.1', () => {
  const url = 'http://127.0.0.1:' + proxy.address().port;
  const env = {
    https: { HTTPS_PROXY: url },
    all: { ALL_PROXY: url },
    bypass: { HTTPS_PROXY: url, NO_PROXY: 'zenith-proxy-test.invalid' },
    httponly: { HTTP_PROXY: url },
    none: {},
  }[process.env.PROXY_TEST_MODE || 'none'];
  const applied = require('../app/proxy.cjs').apply(app, env);
  app.whenReady().then(async () => {
    let error = '';
    // .invalid never resolves: without a proxy the request dies at the name lookup, with one it reaches the proxy first
    try { await net.fetch('https://zenith-proxy-test.invalid/x', { signal: AbortSignal.timeout(40000) }); } catch (e) { error = String(e.message).replace(/^.*net::/, ''); }
    console.log('RESULT ' + JSON.stringify({ applied, error, seen }));
    proxy.close();
    app.exit(0);
  });
});
