'use strict';

// Zenith's own requests (model providers, web search and fetch, news, updates) go through Electron's network stack, which
// follows the system proxy but not the HTTP_PROXY, HTTPS_PROXY, ALL_PROXY and NO_PROXY variables that git, npm and the CLIs read.
// A machine that is set up with the variables only (a company shell, a terminal that starts Zenith) would reach the plugins' git
// but not the models. This turns the variables into Chromium's proxy switches, once at start-up, before the app is ready.
// With none of the variables set nothing changes and the system's own proxy settings apply.

const pick = (env, ...names) => {
  for (const n of names) {
    const v = String(env[n] || env[n.toLowerCase()] || '').trim();
    if (v) return v;
  }
  return '';
};

// A proxy value as Chromium takes it: "http://host:port", "socks5://host:port" or a bare "host:port" (which it reads as http).
function clean(value) {
  const v = String(value || '').trim();
  if (!v) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) {
    try { const u = new URL(v); return u.protocol + '//' + u.host; } catch (e) { return ''; }      // credentials are not passed on the command line
  }
  return /^[\w.-]+(:\d+)?$/.test(v) ? v : '';
}

// NO_PROXY: "localhost,127.0.0.1,.corp.example,10.0.0.0/8,*" -> Chromium's list: ";"-separated, "*.corp.example" for a domain.
function bypass(list) {
  const out = [];
  for (const raw of String(list || '').split(/[,\s]+/)) {
    const e = raw.trim();
    if (!e) continue;
    if (e === '*') return ['*'];
    out.push(e.startsWith('.') ? '*' + e : e);
  }
  return out;
}

// -> { server, bypass } or null when the environment names no proxy.
function fromEnv(env = process.env) {
  // As in curl and git: each variable is for its own scheme, ALL_PROXY for the schemes that have none.
  const all = clean(pick(env, 'ALL_PROXY'));
  const http = clean(pick(env, 'HTTP_PROXY')) || all;
  const https = clean(pick(env, 'HTTPS_PROXY')) || all;
  if (!http && !https) return null;
  // One proxy for both is the common case and the simplest rule; otherwise each scheme that has one gets its own rule.
  const server = http === https ? https : [http && 'http=' + http, https && 'https=' + https].filter(Boolean).join(';');
  return { server, bypass: bypass(pick(env, 'NO_PROXY')).join(';') };
}

// Call before app.whenReady().
function apply(app, env = process.env) {
  const p = fromEnv(env);
  if (!p) return null;
  app.commandLine.appendSwitch('proxy-server', p.server);
  if (p.bypass) app.commandLine.appendSwitch('proxy-bypass-list', p.bypass);
  return p;
}

module.exports = { fromEnv, apply, clean, bypass };
