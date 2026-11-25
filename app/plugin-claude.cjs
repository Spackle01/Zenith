'use strict';

// Claude Code plugin/marketplace/skill loader & env expander backed by Rust `zenith-plugins::claude`.

const rust = require('./rust-bridge.cjs');

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const readPlugin = (root, extra) => rust.callSync('plugins.claude.read_plugin', { root, extra: extra || null });
const readMarketplace = (root) => rust.callSync('plugins.claude.read_marketplace', { root });
const looksLikePlugin = (root) => rust.callSync('plugins.claude.looks_like_plugin', { root });
const expandVars = (text, vars, env) => rust.callSync('plugins.claude.expand_vars', {
  text: String(text == null ? '' : text),
  vars: vars || {},
  env: Object.fromEntries(Object.entries(env || {}).filter(([, v]) => typeof v === 'string')),
});
const launch = (server, root, env) => rust.callSync('plugins.claude.launch', {
  server,
  root: String(root || ''),
  env: Object.fromEntries(Object.entries(env || process.env).filter(([, v]) => typeof v === 'string')),
});

module.exports = { readPlugin, readMarketplace, looksLikePlugin, launch, expandVars, NAME_RE };
