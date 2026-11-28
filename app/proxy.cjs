'use strict';
const pick = (env, ...names) => {
  for (const n of names) {
    const v = String(env[n] || env[n.toLowerCase()] || '').trim();
    if (v) return v;
  }
  return '';
};
function clean(value) {
  const v = String(value || '').trim();
  if (!v) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) {
    try { const u = new URL(v); return u.protocol + '//' + u.host; } catch (e) { return ''; }      // credentials are not passed on the command line
  }
  return /^[\w.-]+(:\d+)?$/.test(v) ? v : '';
}
function bypass(list) {
  const out = [];
  for (const raw of String(list || '').split(/[,\s]+/)) {
    const e = raw.trim();
    if (!e) continue; if (e === '*') return ['*']; out.push(e.startsWith('.') ? '*' + e : e);
  }
  return out;
}
function fromEnv(env = process.env) {
  const all = clean(pick(env, 'ALL_PROXY')), http = clean(pick(env, 'HTTP_PROXY')) || all, https = clean(pick(env, 'HTTPS_PROXY')) || all;
  if (!http && !https) return null;
  const server = http === https ? https : [http && 'http=' + http, https && 'https=' + https].filter(Boolean).join(';');
  return { server, bypass: bypass(pick(env, 'NO_PROXY')).join(';') };
}
function apply(app, env = process.env) {
  const p = fromEnv(env);
  if (!p) return null; app.commandLine.appendSwitch('proxy-server', p.server); if (p.bypass) app.commandLine.appendSwitch('proxy-bypass-list', p.bypass); return p;
}
module.exports = { fromEnv, apply, clean, bypass };
