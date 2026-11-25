'use strict';

// AI browser-use tools driving Zenith's built-in Chrome browser (WebContentsView).
// Exposes browser_open plus subtools: browser_snapshot, browser_click, browser_type,
// browser_key, browser_scroll, browser_select, browser_eval, browser_screenshot,
// browser_tabs, browser_close.

const rust = require('../rust-bridge.cjs');
const defs = rust.callSync('tools.defs.get', { group: 'browser' });
const NAMES = new Set(defs.map((d) => d.name));

let host = null;
function setHost(h) { host = h || null; }

const isLocalTarget = (raw) => rust.callSync('tools.browser.is_local_target', { url: String(raw || '') });
const formatSnapshot = (snap) => rust.callSync('tools.browser.format_snapshot', { snap: snap || null });

async function call(agent, name, args, opts = {}) {
  if (!host) return { error: 'The built-in browser window is not attached.' };
  const a = args || {};
  const approve = typeof opts.approve === 'function' ? opts.approve : async () => true;

  const checkPublicApproval = async (url) => {
    if (!url || isLocalTarget(url)) return true;
    return Boolean(await approve(agent, {
      command: name + ' ' + String(url).slice(0, 140),
      description: 'Open website in Zenith built-in browser.',
    }));
  };

  switch (name) {
    case 'browser_open': {
      if (a.url && !await checkPublicApproval(a.url)) return { error: 'Opening that website was not allowed.' };
      const r = await host.open({ url: a.url, path: a.path, tab: a.tab, newTab: a.new_tab === true });
      if (r && r.error) return r;
      if (a.snapshot === false) return JSON.stringify(r);
      const snap = await host.snapshot({ tab: r.tabId });
      if (snap && !snap.error) return formatSnapshot(snap);
      return JSON.stringify(r);
    }
    case 'browser_snapshot': {
      const snap = await host.snapshot({ tab: a.tab, wait_for: a.wait_for, timeout_ms: a.timeout_ms, offset: a.offset, max_chars: a.max_chars });
      return snap && snap.error ? snap : formatSnapshot(snap);
    }
    case 'browser_click':
      return JSON.stringify(await host.click({ tab: a.tab, index: a.index, selector: a.selector, x: a.x, y: a.y, button: a.button, double: a.double === true }));
    case 'browser_type':
      return JSON.stringify(await host.type({ tab: a.tab, index: a.index, selector: a.selector, text: a.text, clear: a.clear !== false, submit: a.submit === true }));
    case 'browser_key':
      return JSON.stringify(await host.key({ tab: a.tab, key: a.key }));
    case 'browser_scroll':
      return JSON.stringify(await host.scroll({ tab: a.tab, direction: a.direction, amount: a.amount, index: a.index }));
    case 'browser_select':
      return JSON.stringify(await host.select({ tab: a.tab, index: a.index, selector: a.selector, value: a.value, label: a.label }));
    case 'browser_eval':
      return JSON.stringify(await host.eval({ tab: a.tab, expression: a.expression }));
    case 'browser_screenshot':
      return JSON.stringify(await host.screenshot({ tab: a.tab }));
    case 'browser_tabs': {
      switch (a.action) {
        case 'list': return JSON.stringify(host.state());
        case 'new':
          if (a.url && !await checkPublicApproval(a.url)) return { error: 'Opening that website was not allowed.' };
          return JSON.stringify(await host.open({ url: a.url, path: a.path, newTab: true }));
        case 'switch': return JSON.stringify(host.switchTab(a.tab));
        case 'close': return JSON.stringify(host.closeTab(a.tab));
        case 'back': return JSON.stringify(await host.back(a.tab));
        case 'forward': return JSON.stringify(await host.forward(a.tab));
        case 'reload': return JSON.stringify(await host.reload(a.tab));
        default: return { error: 'Unknown tab action: ' + a.action };
      }
    }
    case 'browser_close':
      return JSON.stringify(a.tab ? host.closeTab(a.tab) : host.closeAll());
    default:
      return { error: 'Unknown browser tool: ' + name };
  }
}

module.exports = { defs, NAMES, setHost, call, formatSnapshot };
