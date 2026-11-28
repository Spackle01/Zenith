'use strict';
const rust = require('../rust-bridge.cjs'), defs = rust.callSync('tools.defs.get', { group: 'browser' }), NAMES = new Set(defs.map((d) => d.name));
const openDef = defs.filter((d) => d.name === 'browser_open');
let host = null, opened = false;
const setHost = (h) => { host = h || null; };
const isOpen = () => {
  if (!host) return opened;
  try { const s = typeof host.state === 'function' ? host.state() : null; if (s && Array.isArray(s.tabs)) return s.tabs.length > 0; } catch {}
  return opened;
};
const isLocalTarget = (raw) => rust.callSync('tools.browser.is_local_target', { url: String(raw || '') });
const formatSnapshot = (snap) => rust.callSync('tools.browser.format_snapshot', { snap: snap || null });
async function call(agent, name, args, opts = {}) {
  if (!host) return { error: 'The built-in browser window is not attached.' };
  const a = args || {}, approve = typeof opts.approve === 'function' ? opts.approve : async () => true;
  const allow = async (url) => (!url || isLocalTarget(url) || Boolean(await approve(agent, { command: name + ' ' + String(url).slice(0, 140), description: 'Open website in Zenith built-in browser.' })));
  if (name === 'browser_open') {
    if (a.url && !(await allow(a.url))) return { error: 'Opening that website was not allowed.' };
    const r = await host.open({ url: a.url, path: a.path, tab: a.tab, newTab: a.new_tab === true });
    if (!(r && r.error)) opened = true;
    if ((r && r.error) || a.snapshot === false) return r && r.error ? r : JSON.stringify(r);
    const snap = await host.snapshot({ tab: r.tabId });
    return snap && !snap.error ? formatSnapshot(snap) : JSON.stringify(r);
  }
  if (name === 'browser_snapshot') {
    const snap = await host.snapshot({ tab: a.tab, wait_for: a.wait_for, timeout_ms: a.timeout_ms, offset: a.offset, max_chars: a.max_chars });
    return snap && snap.error ? snap : formatSnapshot(snap);
  }
  if (name === 'browser_click') return JSON.stringify(await host.click({ tab: a.tab, index: a.index, selector: a.selector, x: a.x, y: a.y, button: a.button, double: a.double === true }));
  if (name === 'browser_type') return JSON.stringify(await host.type({ tab: a.tab, index: a.index, selector: a.selector, text: a.text, clear: a.clear !== false, submit: a.submit === true }));
  if (name === 'browser_key') return JSON.stringify(await host.key({ tab: a.tab, key: a.key }));
  if (name === 'browser_scroll') return JSON.stringify(await host.scroll({ tab: a.tab, direction: a.direction, amount: a.amount, index: a.index }));
  if (name === 'browser_select') return JSON.stringify(await host.select({ tab: a.tab, index: a.index, selector: a.selector, value: a.value, label: a.label }));
  if (name === 'browser_eval') return JSON.stringify(await host.eval({ tab: a.tab, expression: a.expression }));
  if (name === 'browser_screenshot') return JSON.stringify(await host.screenshot({ tab: a.tab })); if (name === 'browser_close') { if (!a.tab) opened = false; return JSON.stringify(a.tab ? host.closeTab(a.tab) : host.closeAll()); }
  if (name === 'browser_tabs') {
    if (a.action === 'list') return JSON.stringify(host.state());
    if (a.action === 'new') return a.url && !(await allow(a.url)) ? { error: 'Opening that website was not allowed.' } : JSON.stringify(await host.open({ url: a.url, path: a.path, newTab: true }));
    if (a.action === 'switch') return JSON.stringify(host.switchTab(a.tab)); if (a.action === 'close') return JSON.stringify(host.closeTab(a.tab));
    if (a.action === 'back') return JSON.stringify(await host.back(a.tab)); if (a.action === 'forward') return JSON.stringify(await host.forward(a.tab));
    if (a.action === 'reload') return JSON.stringify(await host.reload(a.tab)); return { error: 'Unknown tab action: ' + a.action };
  }
  return { error: 'Unknown browser tool: ' + name };
}
module.exports = { defs, openDef, NAMES, setHost, isOpen, call, formatSnapshot };
