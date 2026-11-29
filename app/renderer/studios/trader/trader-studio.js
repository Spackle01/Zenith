(() => {
  'use strict';
  // Trader Studio panes.
  //   left:   P&L in green/red, which agents are on (the admin agent switches them), the core parts, today's windows
  //   middle: top = the desk graph (agents and engine parts with the messages between them),
  //           bottom = the instrument the desk is trading (name, price, day change, position), its chart with the
  //           rules engine's zones, FVGs and levels, and one list with tabs for trades, setups, orders and events
  //   right:  the normal chat column; there the admin agent (studios/trader/harness.cjs) runs the desk
  // All state lives in the main process (studios/trader/desk.cjs); this file only shows it and sends requests.
  const q = (id) => document.getElementById(id);
  const appEl = document.querySelector('.app');
  const leftPane = q('traderLeftPane');
  const midPane = q('traderMidPane');
  if (!leftPane || !midPane) return;

  let activeStudio = appEl?.dataset.studio || 'base';
  let built = false;
  let snap = null;
  let tf = load('tf', '5m');
  let tab = load('tab', 'trades');
  let graph = null, chart = null;
  let catalog = [];
  const ui = {};

  // Small round marks for the instruments in trader/instruments.json (plain text, no brand logos).
  const MARKS = {
    MES: { t: 'S&P', bg: '#2a4fd6', fg: '#ffffff' },
    MGC: { t: 'Au', bg: '#c9a227', fg: '#1a1400' },
    MBT: { t: '₿', bg: '#f7931a', fg: '#ffffff' },
  };

  // ---------- small helpers ----------
  function load(key, fb) { try { return localStorage.getItem(`zenith-trader-${key}`) || fb; } catch { return fb; } }
  function save(key, v) { try { localStorage.setItem(`zenith-trader-${key}`, String(v)); } catch {} }
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  }
  const api = () => window.zenith?.trader;
  async function desk(action, arg) {
    const a = api();
    if (!a || typeof a.desk !== 'function') return { ok: false, error: 'Trader desk bridge is missing' };
    try { return (await a.desk(action, arg)) || { ok: false, error: 'No answer' }; } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
  }
  async function engine(op, params) {
    const a = api();
    if (!a || typeof a.call !== 'function') return { ok: false, error: 'Trader engine bridge is missing' };
    try { return (await a.call(op, params || {})) || { ok: false, error: 'No answer' }; } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
  }
  const num2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sign = (n) => (n > 0 ? '+' : n < 0 ? '−' : '');
  const usd = (cents) => { const n = Math.round(Number(cents) || 0); return `${sign(n)}${num2.format(Math.abs(n) / 100)}`; };
  const pct = (x) => `${sign(x)}${Math.abs(x).toFixed(2)}%`;
  const toneOf = (n) => (n > 0 ? 'is-up' : n < 0 ? 'is-down' : '');
  const timeFmt = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const clockText = (ns) => (ns ? timeFmt.format(new Date(Number(ns) / 1e6)) : '--:--:--');
  const hm = (ns) => clockText(ns).slice(0, 5);
  const dec = () => snap?.run?.decimals ?? 2;
  const priceFmt = () => new Intl.NumberFormat('en-US', { minimumFractionDigits: dec(), maximumFractionDigits: dec() });
  const px = (t) => (t == null ? '' : priceFmt().format(Number(t) * (snap?.run?.tickSize || 0.25)));
  const visible = () => activeStudio === 'trader' && !document.hidden;
  // a number with a small currency after it, like "6,026.75 USD"
  function money(text, cls) {
    const n = el('span', `tr-num ${cls || ''}`, text);
    n.appendChild(el('small', null, 'USD'));
    return n;
  }

  // ---------- styles (scoped to the trader panes) ----------
  function injectStyle() {
    if (q('traderStudioStyle')) return;
    const s = document.createElement('style');
    s.id = 'traderStudioStyle';
    s.textContent = `
      .trader-left-pane, .trader-mid-pane { --tr-up: #22ab94; --tr-down: #f23645; --tr-warn: #d29922; }
      :root[data-theme="light"] .trader-left-pane, :root[data-theme="light"] .trader-mid-pane { --tr-up: #089981; --tr-down: #f23645; --tr-warn: #9a6700; }
      @media (prefers-color-scheme: light) { :root:not([data-theme="dark"]) .trader-left-pane, :root:not([data-theme="dark"]) .trader-mid-pane { --tr-up: #089981; --tr-down: #f23645; --tr-warn: #9a6700; } }
      /* no scrollbars and no outlines in the trader panes: parts are told apart by fill, not by borders */
      #traderLeftPane, #traderLeftPane *, #traderMidPane, #traderMidPane * { scrollbar-width: none; }
      #traderLeftPane::-webkit-scrollbar, #traderLeftPane ::-webkit-scrollbar, #traderMidPane::-webkit-scrollbar, #traderMidPane ::-webkit-scrollbar { display: none; width: 0; height: 0; }
      .tr-left :is(button, input, select, summary), .tr-mid :is(button, input, select) { border: 0; outline: none; }
      .tr-left :focus-visible, .tr-mid :focus-visible { outline: none; background: var(--bg-sel) !important; }
      .tr-left, .tr-mid { color: var(--ink); font-family: var(--f-sans); font-variant-numeric: tabular-nums; }
      .tr-left [hidden], .tr-mid [hidden] { display: none !important; }
      .is-up { color: var(--tr-up) !important; } .is-down { color: var(--tr-down) !important; }
      .tr-num { white-space: nowrap; }
      .tr-num small { font-size: .72em; font-weight: 500; color: var(--fg-3); margin-left: 4px; letter-spacing: .02em; }
      .tr-tag { display: inline-block; font-size: 10.5px; font-weight: 600; letter-spacing: .03em; padding: 2px 7px; border-radius: 5px; background: var(--surface); color: var(--fg-2); white-space: nowrap; }

      /* left */
      .tr-left { flex: 1; min-height: 0; overflow: auto; padding: 16px 14px 20px; font-size: 12px; }
      .tr-left-head { display: flex; align-items: center; gap: 8px; margin: 0 0 18px; }
      .tr-left-head h2 { margin: 0; font-size: 15px; font-weight: 600; }
      .tr-sec { margin: 0 0 22px; }
      .tr-sec-h { display: flex; align-items: center; justify-content: space-between; margin: 0 0 6px; font-size: 10.5px; font-weight: 600; letter-spacing: .05em; text-transform: uppercase; color: var(--fg-3); }
      .tr-sec-h .tr-mini { text-transform: none; letter-spacing: 0; font-weight: 500; }
      .tr-row { display: grid; grid-template-columns: 10px minmax(0, 1fr) auto; align-items: center; gap: 9px; min-height: 28px; padding: 2px 6px; border-radius: 8px; }
      .tr-row:hover { background: var(--bg-hover); }
      .tr-row .tr-nm { font-size: 12.5px; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .tr-row.is-dim .tr-nm { color: var(--fg-2); }
      .tr-row .tr-st { font-size: 11px; color: var(--fg-3); white-space: nowrap; }
      .tr-row .tr-st.is-armed { color: var(--tr-warn); } .tr-row .tr-st.is-running { color: var(--tr-up); }
      .tr-led { width: 8px; height: 8px; border-radius: 50%; background: var(--fg-4); }
      .tr-led.is-running { background: var(--tr-up); box-shadow: 0 0 0 3px color-mix(in srgb, var(--tr-up) 22%, transparent); animation: tr-breathe 1.6s ease-in-out infinite; }
      .tr-led.is-armed { background: var(--tr-warn); box-shadow: 0 0 6px color-mix(in srgb, var(--tr-warn) 60%, transparent); }
      .tr-led.is-ready { background: var(--fg-3); }
      .tr-led.is-unbuilt { background: color-mix(in srgb, var(--fg-3) 28%, transparent); }
      @keyframes tr-breathe { 50% { box-shadow: 0 0 0 5px color-mix(in srgb, var(--tr-up) 8%, transparent); } }
      .tr-pnl-big { font-size: 28px; font-weight: 600; line-height: 1.1; letter-spacing: -.01em; margin: 4px 0 6px; }
      .tr-pnl-big small { font-size: 12px; }
      .tr-pnl-sub { color: var(--fg-3); font-size: 11.5px; line-height: 1.55; }
      .tr-left details summary { cursor: pointer; list-style: none; border-radius: 6px; }
      .tr-left details summary::-webkit-details-marker { display: none; }

      /* middle */
      .tr-mid { flex: 1; min-height: 0; display: flex; flex-direction: column; }
      .tr-graph-sec { flex: 0 0 var(--tr-split, 36%); min-height: 150px; display: flex; flex-direction: column; padding: 12px 18px 0; }
      .tr-split { flex: 0 0 14px; cursor: row-resize; position: relative; }
      .tr-split::after { content: ""; position: absolute; left: 50%; top: 5px; width: 44px; height: 4px; margin-left: -22px; border-radius: 4px; background: var(--fg-4); opacity: .45; transition: opacity 150ms; }
      .tr-split:hover::after { opacity: 1; }
      .tr-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; }
      .tr-bar h3 { margin: 0 8px 0 0; font-size: 11px; font-weight: 600; letter-spacing: .05em; text-transform: uppercase; color: var(--fg-3); }
      .tr-spacer { flex: 1; }
      .tr-legend { display: flex; gap: 14px; color: var(--fg-3); font-size: 11px; }
      .tr-legend span { display: inline-flex; align-items: center; gap: 6px; }
      .tr-chip { font: 11px var(--f-mono); padding: 3px 9px; border-radius: 999px; background: var(--surface); color: var(--fg-2); white-space: nowrap; }
      .tr-chip.is-running { background: color-mix(in srgb, var(--tr-up) 15%, transparent); color: var(--tr-up); }
      .tr-chip.is-paused { background: color-mix(in srgb, var(--tr-warn) 15%, transparent); color: var(--tr-warn); }
      .tr-graph-box { flex: 1; min-height: 0; display: flex; margin-top: 8px; }
      .trg { width: 100%; height: 100%; overflow: visible; }
      .trg-row { font: 600 10.5px var(--f-sans); letter-spacing: .1em; fill: var(--fg-3); opacity: .7; }
      .trg-edge { fill: none; stroke: color-mix(in srgb, var(--fg-3) 55%, transparent); stroke-width: 1.6; stroke-linecap: round; transition: stroke 250ms, opacity 250ms; }
      .trg-edge.is-idle { stroke: var(--fg-4); opacity: .6; stroke-dasharray: 1 6; }
      .trg-edge.is-hot { stroke: color-mix(in srgb, var(--cmd) 55%, var(--fg-4)); opacity: 1; }
      .trg-streak { fill: none; stroke: var(--cmd); stroke-width: 3.2; stroke-linecap: round; stroke-dasharray: 16 120; stroke-dashoffset: 18; pointer-events: none; }
      .trg-streak.is-fill { stroke: var(--tr-up); } .trg-streak.is-bad { stroke: var(--tr-down); }
      .trg-node { transition: opacity 300ms; }
      .trg-box { fill: var(--surface); transition: fill 400ms; }
      .trg-node.is-running .trg-box { fill: color-mix(in srgb, var(--tr-up) 10%, var(--surface)); }
      .trg-node.is-armed .trg-box { fill: color-mix(in srgb, var(--tr-warn) 15%, var(--surface)); }
      .trg-node.is-off, .trg-node.is-unbuilt { opacity: .5; }
      .trg-node.is-hot { opacity: 1; }
      .trg-node.is-hot .trg-box { fill: color-mix(in srgb, var(--cmd) 28%, var(--surface)); filter: drop-shadow(0 0 10px color-mix(in srgb, var(--cmd) 45%, transparent)); transition: fill 80ms; }
      .trg-dot { fill: var(--fg-4); }
      .trg-node.is-ready .trg-dot { fill: var(--fg-3); }
      .trg-node.is-running .trg-dot { fill: var(--tr-up); filter: drop-shadow(0 0 3px var(--tr-up)); }
      .trg-node.is-armed .trg-dot { fill: var(--tr-warn); filter: drop-shadow(0 0 3px var(--tr-warn)); }
      .trg-name { font: 600 15px var(--f-sans); fill: var(--ink); }
      .trg-sub { font: 12.5px var(--f-sans); fill: var(--fg-3); }
      .trg-node.is-running .trg-sub { fill: var(--tr-up); } .trg-node.is-armed .trg-sub { fill: var(--tr-warn); }

      /* the instrument the desk trades */
      .tr-info-sec { flex: 1; min-height: 200px; display: flex; flex-direction: column; padding: 8px 18px 12px; gap: 6px; }
      .tr-inst { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
      .tr-mark { width: 30px; height: 30px; border-radius: 50%; display: grid; place-items: center; flex: none; font-size: 11px; font-weight: 700; letter-spacing: -.02em; background: var(--surface); color: var(--fg-2); }
      .tr-inst-name { font-size: 16px; font-weight: 600; color: var(--ink); white-space: nowrap; }
      .tr-ctrl { display: flex; align-items: center; gap: 6px; }
      .tr-input, .tr-select { font: inherit; font-size: 12px; padding: 6px 9px; border-radius: 8px; background: var(--surface); color: var(--ink); }
      .tr-input { width: 54px; } .tr-input.is-date { width: 96px; }
      .tr-go { font: inherit; font-size: 12.5px; font-weight: 600; padding: 7px 14px; border-radius: 999px; cursor: pointer; background: color-mix(in srgb, var(--tr-up) 18%, transparent); color: var(--tr-up); transition: background 120ms; white-space: nowrap; }
      .tr-go:hover:not(:disabled) { background: color-mix(in srgb, var(--tr-up) 28%, transparent); }
      .tr-ib { width: 30px; height: 30px; border-radius: 50%; display: grid; place-items: center; padding: 0; cursor: pointer; background: var(--surface); color: var(--ink); font-size: 11px; transition: background 120ms; }
      .tr-ib:hover:not(:disabled) { background: var(--bg-hover); }
      .tr-go:disabled, .tr-ib:disabled { opacity: .35; cursor: default; }
      .tr-quote-row { display: flex; align-items: flex-end; gap: 12px; margin-top: 6px; }
      .tr-px { font-size: 32px; font-weight: 600; line-height: 1; letter-spacing: -.015em; }
      .tr-px small { font-size: 12px; }
      .tr-chg-line { display: flex; align-items: center; gap: 10px; margin-top: 8px; font-size: 13.5px; flex-wrap: wrap; }
      .tr-chg { font-weight: 600; }
      .tr-when { color: var(--fg-3); font-size: 12px; }
      .tr-pos { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 500; }
      .tr-pos.is-long { background: color-mix(in srgb, var(--tr-up) 15%, transparent); color: var(--tr-up); }
      .tr-pos.is-short { background: color-mix(in srgb, var(--tr-down) 15%, transparent); color: var(--tr-down); }
      .tr-pos.is-flat { background: var(--surface); color: var(--fg-3); }
      .tr-pos b { font-weight: 600; color: var(--ink); }
      .tr-seg { display: inline-flex; gap: 2px; }
      .tr-seg button { font: inherit; font-size: 12px; font-weight: 500; padding: 4px 9px; border-radius: 7px; background: none; color: var(--fg-3); cursor: pointer; }
      .tr-seg button:hover { color: var(--ink); }
      .tr-seg button.is-on { background: var(--surface); color: var(--ink); }
      .tr-chart-box { flex: 1 1 auto; min-height: 150px; position: relative; margin: 2px -6px 0; }
      .trc-host { position: absolute; inset: 0; z-index: 1; }
      .trc-band { position: absolute; top: 0; z-index: 0; background: color-mix(in srgb, var(--fg-3) 7%, transparent); pointer-events: none; }
      .trc-band-label { position: absolute; top: 8px; z-index: 2; font-size: 10.5px; color: var(--fg-3); pointer-events: none; }
      .trc-empty { position: absolute; inset: 0; z-index: 3; display: grid; place-items: center; color: var(--fg-3); font-size: 12px; pointer-events: none; }
      .trc-empty[hidden], .trc-band[hidden], .trc-band-label[hidden] { display: none; }

      /* trades, orders, events: one list with tabs */
      .tr-tabs { display: flex; gap: 4px; margin-top: 4px; }
      .tr-tabs button { font: inherit; font-size: 13px; font-weight: 500; padding: 5px 11px; border-radius: 8px; background: none; color: var(--fg-3); cursor: pointer; }
      .tr-tabs button:hover { color: var(--ink); }
      .tr-tabs button.is-on { background: var(--surface); color: var(--ink); }
      .tr-tabs button span { margin-left: 6px; font-size: 11.5px; color: var(--fg-3); }
      .tr-lists { flex: 0 0 auto; height: 168px; min-height: 0; overflow: auto; margin: 0 -8px; }
      .tr-item { display: grid; grid-template-columns: 32px minmax(0, 1fr) minmax(96px, auto) minmax(104px, auto); align-items: center; gap: 14px; padding: 7px 8px; border-radius: 10px; }
      .tr-item:hover { background: var(--bg-hover); }
      .tr-ico { width: 30px; height: 30px; border-radius: 50%; display: grid; place-items: center; font-size: 14px; font-weight: 700; }
      .tr-ico.is-long, .tr-ico.is-target { background: color-mix(in srgb, var(--tr-up) 16%, transparent); color: var(--tr-up); }
      .tr-ico.is-short, .tr-ico.is-stop { background: color-mix(in srgb, var(--tr-down) 16%, transparent); color: var(--tr-down); }
      .tr-ico.is-entry { background: color-mix(in srgb, var(--cmd) 16%, transparent); color: var(--cmd); }
      .tr-item-name { font-size: 14px; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-bottom: 3px; }
      .tr-col { text-align: right; }
      .tr-col .tr-num { font-size: 14px; color: var(--ink); }
      .tr-col .tr-sub { font-size: 12.5px; color: var(--fg-3); margin-top: 3px; white-space: nowrap; }
      .tr-verdict { font-size: 12px; font-weight: 600; letter-spacing: .03em; }
      .tr-verdict.is-pass { color: var(--cmd); } .tr-verdict.is-block { color: var(--tr-down); } .tr-verdict.is-skip { color: var(--fg-3); font-weight: 500; }
      .tr-ico.is-setup { background: var(--surface); color: var(--fg-3); }
      .tr-col .tr-sub.is-reason { max-width: 260px; overflow: hidden; text-overflow: ellipsis; margin-left: auto; }
      .tr-ev { display: grid; grid-template-columns: 66px 1fr; gap: 10px; padding: 5px 8px; font-size: 12.5px; border-radius: 8px; }
      .tr-ev:hover { background: var(--bg-hover); }
      .tr-ev time { color: var(--fg-3); font-family: var(--f-mono); font-size: 11px; padding-top: 1px; }
      .tr-ev span { color: var(--fg-2); }
      .tr-ev.is-fill span { color: var(--ink); } .tr-ev.is-bad span { color: var(--tr-down); } .tr-ev.is-good span { color: var(--tr-up); }
      .tr-empty { color: var(--fg-3); font-size: 12.5px; padding: 14px 8px; }
      .tr-error { color: var(--tr-down); font-size: 12px; }
    `;
    document.head.appendChild(s);
  }

  // ---------- left pane ----------
  function buildLeft() {
    const root = el('div', 'tr-left');
    const head = el('div', 'tr-left-head');
    head.append(el('h2', null, 'Desk'), el('span', 'tr-tag', 'PAPER'));
    root.appendChild(head);

    const pnl = el('section', 'tr-sec');
    ui.pnlHead = el('div', 'tr-sec-h', 'P&L');
    ui.pnlBig = el('div', 'tr-pnl-big');
    ui.pnlSub = el('div', 'tr-pnl-sub', 'No replay yet');
    pnl.append(ui.pnlHead, ui.pnlBig, ui.pnlSub);

    const agents = el('section', 'tr-sec');
    const ah = el('div', 'tr-sec-h');
    ui.agentCount = el('span', 'tr-mini', '');
    ah.append(el('span', null, 'Agents'), ui.agentCount);
    ui.agentList = el('div');
    agents.append(ah, ui.agentList);

    const core = el('section', 'tr-sec');
    core.appendChild(el('div', 'tr-sec-h', 'Engine'));
    ui.coreList = el('div');
    core.appendChild(ui.coreList);

    const today = el('section', 'tr-sec');
    today.appendChild(el('div', 'tr-sec-h', 'Today (Berlin)'));
    ui.today = el('div');
    today.appendChild(ui.today);

    const conn = el('details', 'tr-sec');
    const sum = el('summary', 'tr-sec-h');
    sum.append(el('span', null, 'Connections'), el('span', 'tr-mini', '+'));
    ui.conn = el('div');
    conn.append(sum, ui.conn);
    conn.addEventListener('toggle', () => { sum.lastChild.textContent = conn.open ? '−' : '+'; if (conn.open) renderConnections(); });

    root.append(pnl, agents, core, today, conn);
    leftPane.replaceChildren(root);
  }

  function row(ledCls, name, sub) {
    const dim = ledCls.includes('is-unbuilt');
    const r = el('div', `tr-row${dim ? ' is-dim' : ''}`);
    const st = ledCls.includes('is-armed') ? 'is-armed' : ledCls.includes('is-running') ? 'is-running' : '';
    r.append(el('span', `tr-led ${ledCls}`), el('span', 'tr-nm', name), el('span', `tr-st ${st}`, sub));
    return r;
  }

  function renderAgents() {
    const list = snap?.agents || [];
    ui.agentCount.textContent = `${list.filter((a) => a.on).length} of ${list.length} on`;
    ui.agentList.replaceChildren(...list.map((a) => {
      const r = a.fixed ? row('is-running', a.name, 'always on') : row(a.on ? 'is-armed' : 'is-unbuilt', a.name, a.on ? 'on' : 'off');
      r.title = a.does || '';
      return r;
    }));
    const core = snap?.core || [];
    const rows = core.map((c) => {
      const st = !c.built ? 'not built' : c.running ? 'running' : 'ready';
      const r = row(!c.built ? 'is-unbuilt' : c.running ? 'is-running' : 'is-ready', c.name, st);
      r.title = c.does || '';
      return r;
    });
    // the rulebook the rules engine and the gate run on, and how many of its values wait for the strategist
    const f = snap?.run?.features;
    if (f && f.rulebook) {
      const n = (f.proposed || []).length;
      const r = row('is-ready', `Rulebook ${String(f.rulebook).split('#')[0]}`, n ? `${n} proposed` : 'confirmed');
      r.title = `${f.rulebook}${n ? `\nWaiting for the strategist: ${f.proposed.join(', ')}` : ''}`;
      rows.push(r);
    }
    ui.coreList.replaceChildren(...rows);
  }

  function openPnl() {
    const run = snap?.run || {};
    const open = run.open;
    if (!open || !open.qty || lastClose == null) return null;
    return (lastClose - open.price) * (open.side === 'buy' ? 1 : -1) * open.qty * (run.tickValueCents || 125);
  }

  function renderPnl() {
    const run = snap?.run || {};
    const sm = run.summary;
    if (!sm) {
      ui.pnlHead.textContent = 'P&L';
      ui.pnlBig.replaceChildren(money('0.00'));
      ui.pnlSub.textContent = 'No replay yet';
      return;
    }
    ui.pnlHead.textContent = `P&L · replay ${run.date || ''}`;
    ui.pnlBig.replaceChildren(money(usd(sm.net_cents), toneOf(sm.net_cents)));
    const trades = run.trades || [];
    const won = trades.filter((t) => t.cents > 0).length;
    const lines = [`Realized ${usd(sm.realized_cents)} · fees ${usd(-Math.abs(sm.fees_cents))}`];
    const up = openPnl();
    lines.push(up != null ? `Open ${usd(up)}` : `${trades.length} ${trades.length === 1 ? 'trade' : 'trades'}${trades.length ? ` · ${won} won` : ''}`);
    ui.pnlSub.replaceChildren(...lines.map((l) => el('div', null, l)));
    ui.pnlSub.title = `${sm.realized_ticks > 0 ? '+' : ''}${sm.realized_ticks} ticks realized; fees are an estimate`;
  }

  async function renderToday() {
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date());
    const res = await engine('trader.calendar.windows', { date });
    if (!res.ok) { ui.today.textContent = res.error; return; }
    const r = res.result || {};
    const wins = r.windows || [];
    const lines = [];
    if (!wins.length) lines.push(['No windows', '', 'is-unbuilt']);
    for (const w of wins) lines.push([w.name === 'newyork' ? 'New York' : w.name[0].toUpperCase() + w.name.slice(1), `${w.local?.[1]}–${w.local?.[2]}${w.enabled ? '' : ' off'}`, w.enabled ? 'is-ready' : 'is-unbuilt']);
    lines.push(['CME', r.cmeSession ? 'open' : 'closed', r.cmeSession ? 'is-running' : 'is-unbuilt']);
    lines.push(['Night lock', '23:00–05:00', 'is-ready']);
    ui.today.replaceChildren(...lines.map(([k, v, led]) => row(led, k, v)));
    ui.today.title = r.nyBerlinGapMinutes ? `US and EU clocks are ${Math.abs(r.nyBerlinGapMinutes)} min apart this week` : '';
  }

  async function renderConnections() {
    const res = await engine('trader.status');
    if (!res.ok) { ui.conn.replaceChildren(el('div', 'tr-error', res.error)); return; }
    const st = res.result || {};
    const rows = [...(st.brokers || []).map((b) => ({ ...b, what: 'broker' })), ...(st.feeds || []).map((f) => ({ ...f, what: 'feed' }))];
    ui.conn.replaceChildren(...rows.map((c) => {
      const r = row(c.state === 'ready' ? 'is-running' : 'is-unbuilt', c.name, `${c.what} · ${c.state}`);
      r.title = c.detail || '';
      return r;
    }));
    ui.conn.title = `Engine ${st.codeVersion || ''}`;
  }

  // ---------- middle pane ----------
  function buildMid() {
    const root = el('div', 'tr-mid');
    const savedSplit = Number(load('split', '')) || 0;
    if (savedSplit) root.style.setProperty('--tr-split', `${savedSplit}%`);

    // top: the desk graph
    const gs = el('section', 'tr-graph-sec');
    const gh = el('div', 'tr-bar');
    gh.append(el('h3', null, 'Desk graph'));
    const legend = el('div', 'tr-legend');
    const leg = (cls, text) => { const s = el('span'); s.append(el('span', `tr-led ${cls}`), document.createTextNode(text)); return s; };
    legend.append(leg('is-running', 'running'), leg('is-armed', 'on'), leg('is-unbuilt', 'off / not built'));
    ui.runChip = el('span', 'tr-chip', 'idle');
    ui.clockChip = el('span', 'tr-chip', '--:--:--');
    gh.append(legend, el('span', 'tr-spacer'), ui.runChip, ui.clockChip);
    const gbox = el('div', 'tr-graph-box');
    gs.append(gh, gbox);

    const split = el('div', 'tr-split');
    split.setAttribute('role', 'separator');
    split.setAttribute('aria-label', 'Resize graph and chart');
    split.title = 'Drag to resize; double-click to fit the graph';
    split.addEventListener('dblclick', () => { try { localStorage.removeItem('zenith-trader-split'); } catch {} fitGraph(); });
    split.addEventListener('pointerdown', (e) => {
      split.setPointerCapture(e.pointerId);
      const box = root.getBoundingClientRect();
      const move = (ev) => {
        const p = Math.max(22, Math.min(70, ((ev.clientY - box.top) / box.height) * 100));
        root.style.setProperty('--tr-split', `${p.toFixed(1)}%`);
        save('split', p.toFixed(1));
      };
      const up = () => { split.removeEventListener('pointermove', move); split.removeEventListener('pointerup', up); };
      split.addEventListener('pointermove', move);
      split.addEventListener('pointerup', up);
    });

    // bottom: the instrument, its chart, and the lists
    const info = el('section', 'tr-info-sec');
    const inst = el('div', 'tr-inst');
    ui.mark = el('span', 'tr-mark');
    ui.instName = el('span', 'tr-inst-name', '');
    ui.instTag = el('span', 'tr-tag', '');
    const ctrl = el('div', 'tr-ctrl');
    ui.mode = el('select', 'tr-select'); ui.mode.title = 'What sends the orders'; ui.mode.setAttribute('aria-label', 'Replay mode');
    for (const [v, t] of [['rules', 'Rules'], ['demo', 'Test order']]) { const o = el('option', null, t); o.value = v; ui.mode.appendChild(o); }
    ui.mode.value = load('mode', 'rules') === 'demo' ? 'demo' : 'rules';
    ui.date = el('input', 'tr-input is-date'); ui.date.value = load('date', '2026-12-01'); ui.date.title = 'Replay day'; ui.date.setAttribute('aria-label', 'Replay day');
    ui.seed = el('input', 'tr-input'); ui.seed.type = 'number'; ui.seed.min = '1'; ui.seed.value = load('seed', '67'); ui.seed.title = 'Seed'; ui.seed.setAttribute('aria-label', 'Seed');
    ui.speed = el('select', 'tr-select'); ui.speed.title = 'Speed'; ui.speed.setAttribute('aria-label', 'Speed');
    for (const sp of [1, 10, 60, 300, 1200]) { const o = el('option', null, `${sp}×`); o.value = String(sp); ui.speed.appendChild(o); }
    ui.speed.value = '60';
    ui.start = el('button', 'tr-go', '▶  Replay'); ui.start.type = 'button'; ui.start.title = 'Start a replay of this day';
    ui.pause = el('button', 'tr-ib', '❚❚'); ui.pause.type = 'button'; ui.pause.title = 'Pause';
    ui.stop = el('button', 'tr-ib', '■'); ui.stop.type = 'button'; ui.stop.title = 'Stop';
    ctrl.append(ui.mode, ui.date, ui.seed, ui.speed, ui.start, ui.pause, ui.stop);
    inst.append(ui.mark, ui.instName, ui.instTag, el('span', 'tr-spacer'), ctrl);

    const quoteRow = el('div', 'tr-quote-row');
    const quote = el('div');
    ui.px = el('div', 'tr-px');
    const chgLine = el('div', 'tr-chg-line');
    ui.chg = el('span', 'tr-chg');
    ui.when = el('span', 'tr-when');
    ui.pos = el('span', 'tr-pos');
    chgLine.append(ui.chg, ui.when, ui.pos);
    quote.append(ui.px, chgLine);
    const seg = el('div', 'tr-seg');
    ui.tfBtns = ['1m', '5m', '15m'].map((t) => { const b = el('button', t === tf ? 'is-on' : '', t); b.type = 'button'; b.addEventListener('click', () => setTf(t)); seg.appendChild(b); return b; });
    quoteRow.append(quote, el('span', 'tr-spacer'), seg);
    ui.err = el('div', 'tr-error');
    ui.err.hidden = true;

    const chartBox = el('div', 'tr-chart-box');

    const tabs = el('div', 'tr-tabs');
    ui.tabBtns = {};
    ui.lists = el('div', 'tr-lists');
    ui.tradesList = el('div'); ui.setups = el('div'); ui.orders = el('div'); ui.events = el('div');
    for (const [id, label, box] of [['trades', 'Trades', ui.tradesList], ['setups', 'Setups', ui.setups], ['orders', 'Orders', ui.orders], ['events', 'Events', ui.events]]) {
      const b = el('button', id === tab ? 'is-on' : '', label);
      b.type = 'button';
      b.appendChild(el('span', null, ''));
      b.addEventListener('click', () => setTab(id));
      tabs.appendChild(b);
      ui.tabBtns[id] = b;
      box.hidden = id !== tab;
      ui.lists.appendChild(box);
    }
    info.append(inst, quoteRow, ui.err, chartBox, tabs, ui.lists);

    root.append(gs, split, info);
    midPane.replaceChildren(root);

    graph = window.ZTraderGraph ? window.ZTraderGraph.create(gbox) : null;
    // Until the user drags the divider, the graph area is as tall as the graph needs at the pane's width.
    function fitGraph() {
      if (Number(load('split', '')) || !window.ZTraderGraph) return;
      const w = gbox.clientWidth, h = root.clientHeight;
      if (!w || !h) return;
      const want = gh.offsetHeight + 12 + w * window.ZTraderGraph.aspect + 4;
      root.style.setProperty('--tr-split', `${Math.round(Math.min(h * 0.38, want))}px`);
    }
    new ResizeObserver(fitGraph).observe(root);
    chart = window.ZTraderChart ? window.ZTraderChart.create(chartBox, { onQuote: renderQuote }) : null;

    ui.start.addEventListener('click', async () => {
      save('date', ui.date.value.trim()); save('seed', ui.seed.value); save('mode', ui.mode.value);
      ui.start.disabled = true;
      const r = await desk('start', { mode: ui.mode.value, date: ui.date.value.trim(), seed: Number(ui.seed.value) || 67, speed: Number(ui.speed.value) || 60 });
      ui.start.disabled = false;
      showError(r.ok ? '' : r.error);
    });
    ui.pause.addEventListener('click', async () => {
      const r = await desk(snap?.run?.status === 'paused' ? 'resume' : 'pause');
      showError(r.ok ? '' : r.error);
    });
    ui.stop.addEventListener('click', async () => { const r = await desk('stop'); showError(r.ok ? '' : r.error); });
    ui.speed.addEventListener('change', () => desk('speed', Number(ui.speed.value)));
  }

  function showError(text) {
    ui.err.textContent = text || '';
    ui.err.hidden = !text;
  }

  function setTab(id) {
    tab = id; save('tab', id);
    for (const [k, b] of Object.entries(ui.tabBtns)) b.classList.toggle('is-on', k === id);
    ui.tradesList.hidden = id !== 'trades';
    ui.setups.hidden = id !== 'setups';
    ui.orders.hidden = id !== 'orders';
    ui.events.hidden = id !== 'events';
  }

  function tabCount(id, n) { const s = ui.tabBtns[id]?.lastChild; if (s) s.textContent = n ? String(n) : ''; }

  // The instrument the run trades; before the first run, the first instrument of the desk's list.
  function instrument() {
    const run = snap?.run || {};
    if (run.root) return { root: run.root, name: run.name || run.root, code: run.contract || run.root };
    const first = catalog[0];
    return first ? { root: first.root, name: first.name, code: first.root } : { root: '', name: 'No instrument', code: '' };
  }

  function renderInstrument() {
    const i = instrument();
    const m = MARKS[i.root] || { t: (i.root || '?').slice(0, 2), bg: '', fg: '' };
    ui.mark.textContent = m.t;
    ui.mark.style.background = m.bg || '';
    ui.mark.style.color = m.fg || '';
    ui.instName.textContent = i.name;
    ui.instTag.textContent = i.code;
    ui.instTag.hidden = !i.code;
  }

  // Big price and the day's change; while the pointer is over the chart, the values under it.
  let lastQuote = null;
  function renderQuote(qt) {
    if (qt) lastQuote = qt;
    const { first, last, hover } = lastQuote || {};
    if (last) lastClose = last.close;
    const b = hover || last;
    if (!b || !first) {
      ui.px.replaceChildren(money('—'));
      ui.chg.textContent = ''; ui.chg.className = 'tr-chg';
      ui.when.textContent = snap?.run?.id ? 'waiting for the first bar' : 'no replay yet';
    } else {
      ui.px.replaceChildren(money(px(b.close)));
      const move = b.close - first.open;
      ui.chg.textContent = `${sign(move)}${px(Math.abs(move))} ${pct((move / first.open) * 100)}`;
      ui.chg.className = `tr-chg ${move >= 0 ? 'is-up' : 'is-down'}`;
      ui.when.textContent = hover ? `at ${hm(b.start)}` : `since ${hm(first.start)}`;
    }
    renderPosition();
  }

  function renderPosition() {
    const run = snap?.run || {};
    const open = run.open;
    if (!run.id) { ui.pos.hidden = true; return; }
    ui.pos.hidden = false;
    if (open && open.qty) {
      const long = open.side === 'buy';
      const up = openPnl();
      ui.pos.className = `tr-pos ${long ? 'is-long' : 'is-short'}`;
      ui.pos.replaceChildren(document.createTextNode(`${long ? 'Long' : 'Short'} ${open.qty} @ ${px(open.price)}`));
      if (up != null) ui.pos.append(el('b', toneOf(up), usd(up)));
    } else {
      ui.pos.className = 'tr-pos is-flat';
      ui.pos.replaceChildren(document.createTextNode('Flat'));
    }
  }

  function renderRunBar() {
    const run = snap?.run || {};
    const st = run.status || 'idle';
    ui.runChip.textContent = st === 'running' ? `running ${run.speed}×` : st;
    ui.runChip.className = `tr-chip ${st === 'running' ? 'is-running' : st === 'paused' ? 'is-paused' : ''}`;
    ui.clockChip.textContent = run.clock ? `${clockText(run.clock)} Berlin` : '--:--:--';
    ui.pause.textContent = st === 'paused' ? '▶' : '❚❚';
    ui.pause.title = st === 'paused' ? 'Resume' : 'Pause';
    ui.pause.disabled = !(st === 'running' || st === 'paused');
    ui.stop.disabled = !(st === 'running' || st === 'paused' || st === 'done');
    ui.speed.value = String(run.speed || 60);
    if (run.date && document.activeElement !== ui.date) ui.date.value = run.date;
    if (run.seed && document.activeElement !== ui.seed) ui.seed.value = String(run.seed);
    if (run.mode && document.activeElement !== ui.mode) ui.mode.value = run.mode;
    if (st === 'error') showError(run.error);
  }

  function workingLines(orders) {
    return (orders || []).filter((o) => o.active && ['accepted', 'pending_update', 'partially_filled', 'submitted'].includes(o.status)).map((o) => ({
      leg: o.leg, price: o.leg === 'stop' ? o.trigger : (o.limit != null ? o.limit : o.trigger),
    }));
  }

  // one row: round icon, name with a tag under it, then two right-aligned number columns
  function item(icoCls, icoText, name, tag, mid, midSub, end, endSub) {
    const r = el('div', 'tr-item');
    const main = el('div');
    main.append(el('div', 'tr-item-name', name));
    if (tag) main.append(el('span', 'tr-tag', tag));
    const c1 = el('div', 'tr-col'); c1.append(mid || el('span'), midSub || el('div'));
    const c2 = el('div', 'tr-col'); c2.append(end || el('span'), endSub || el('div'));
    r.append(el('span', `tr-ico ${icoCls}`, icoText), main, c1, c2);
    return r;
  }
  const sub = (text, cls) => el('div', `tr-sub ${cls || ''}`, text);

  function renderTrades() {
    const run = snap?.run || {};
    const list = (run.trades || []).slice().reverse();
    const root = run.root || '';
    tabCount('trades', list.length);
    if (!list.length) { ui.tradesList.replaceChildren(el('div', 'tr-empty', run.id ? 'No closed trades yet.' : 'Trades show here once a replay runs.')); return; }
    ui.tradesList.replaceChildren(...list.map((t) => {
      const long = t.side === 'buy';
      const move = (t.exit - t.entry) * (long ? 1 : -1);
      const r = item(long ? 'is-long' : 'is-short', long ? '↑' : '↓', `${long ? 'Long' : 'Short'} ${t.qty} ${root}`.trim(), t.by,
        money(px(t.exit)), sub(pct((move / t.entry) * 100), toneOf(move)),
        money(usd(t.cents), toneOf(t.cents)), sub(`${hm(t.opened)} → ${hm(t.ts)}`));
      r.title = `${px(t.entry)} → ${px(t.exit)}, ${t.ticks > 0 ? '+' : ''}${t.ticks} ticks, before fees`;
      return r;
    }));
  }

  // The rules engine's setups, newest first, each with what became of it: skipped by the rules, or the gate's verdict.
  function renderSetups() {
    const run = snap?.run || {};
    const f = run.features;
    const list = ((f && f.candidates) || []).slice().reverse();
    tabCount('setups', list.length);
    if (!list.length) {
      const text = run.mode === 'demo' && run.id ? 'This replay runs the test order; setups come from a rules replay.'
        : run.id ? 'No setup yet. The rules engine checks every 5-minute close.' : 'Setups show here once a rules replay runs.';
      ui.setups.replaceChildren(el('div', 'tr-empty', text));
      return;
    }
    const verdicts = new Map((f.verdicts || []).map((v) => [v.candidate_id, v]));
    ui.setups.replaceChildren(...list.map((c) => {
      const long = c.side === 'buy';
      const v = verdicts.get(c.id);
      const pass = v && v.verdict === 'PASS';
      const label = c.skip ? 'skipped' : v ? v.verdict : 'not ranked';
      const why = c.skip ? c.skip : pass ? `${v.ticket.qty} lots · $${(v.ticket.money_at_risk_cents / 100).toFixed(2)} at risk` : v ? (v.reasons || []).map((r) => r.code).join(', ') : 'another setup this bar ranked higher';
      const r = item(c.skip ? 'is-setup' : long ? 'is-long' : 'is-short', long ? '↑' : '↓', `${long ? 'Long' : 'Short'} at ${c.zone_id}`, `S${c.id} · ${hm(c.ts)}`,
        money(px(c.entry_ref)), sub(`R:R ${Number(c.rr).toFixed(2)}`),
        el('span', `tr-verdict ${pass ? 'is-pass' : c.skip ? 'is-skip' : 'is-block'}`, label), sub(why, 'is-reason'));
      const reasons = v ? (v.reasons || []).map((x) => `${x.code}: ${x.detail}`) : [];
      r.title = [`Zone ${c.zone_id} ${px(c.zone_low)}–${px(c.zone_high)}`, `Entry ${px(c.entry_ref)} · stop ${px(c.stop)} (${c.tick_range} ticks) · target ${px(c.target)} (${c.target_kind})`,
        ...(c.cautions || []), ...(c.htf_agrees ? ['1h trend agrees'] : []), ...reasons, c.rulebook].filter(Boolean).join('\n');
      return r;
    }));
  }

  function renderOrders() {
    const run = snap?.run || {};
    const list = run.orders || [];
    tabCount('orders', list.filter((o) => o.active).length || list.length);
    if (!list.length) { ui.orders.replaceChildren(el('div', 'tr-empty', 'No orders yet.')); return; }
    ui.orders.replaceChildren(...list.map((o) => {
      const leg = String(o.leg || '');
      const p = o.avgFill != null ? o.avgFill : leg === 'stop' ? o.trigger : o.limit != null ? o.limit : null;
      const status = String(o.status).replace(/_/g, ' ');
      const tone = o.status === 'filled' ? (leg === 'stop' ? 'is-down' : leg === 'target' ? 'is-up' : '') : '';
      return item(`is-${leg}`, leg ? leg[0].toUpperCase() : '·', `${leg[0] ? leg[0].toUpperCase() + leg.slice(1) : 'Order'} · ${o.side} ${o.qty}`, status,
        p != null ? money(px(p)) : el('span', 'tr-num', 'market'), sub(o.avgFill != null ? 'filled at' : leg === 'stop' ? 'stop' : o.limit != null ? 'limit' : ''),
        el('span', `tr-num ${tone}`, `${o.filled}/${o.qty}`), sub('filled'));
    }));
  }

  function renderEvents(list, prepend) {
    const rows = (list || []).slice().reverse().map((e) => {
      const r = el('div', `tr-ev ${e.tone ? `is-${e.tone}` : ''}`);
      r.append(el('time', null, clockText(e.ts)), el('span', null, e.text));
      return r;
    });
    if (!prepend) { ui.events.replaceChildren(...(rows.length ? rows : [el('div', 'tr-empty', 'Nothing yet.')])); }
    else if (rows.length) {
      const empty = ui.events.querySelector('.tr-empty');
      if (empty) empty.remove();
      ui.events.prepend(...rows);
      while (ui.events.childElementCount > 300) ui.events.lastChild.remove();
    }
    tabCount('events', ui.events.querySelectorAll('.tr-ev').length);
  }

  let lastClose = null;

  async function loadBars() {
    if (!chart) return;
    const run = snap?.run || {};
    chart.setMeta({ tickSize: run.tickSize, decimals: run.decimals });
    const w = run.plan?.window;
    chart.setWindow(w ? { open: w.open_ns, close: w.close_ns } : null);
    chart.setFills(run.fills || []);
    chart.setOrders(workingLines(run.orders));
    chart.setFeatures(run.features || null);
    if (!run.id) { chart.setBars([]); chart.setEmpty('Start a replay to see the chart.'); return; }
    const r = await desk('bars', tf);
    if (r.ok) {
      chart.setBars(r.bars);
      chart.setEmpty('Waiting for the first bar…');
    }
  }

  function setTf(t) {
    tf = t; save('tf', t);
    ui.tfBtns.forEach((b) => b.classList.toggle('is-on', b.textContent === t));
    loadBars();
  }

  // ---------- updates from the desk ----------
  function applyState(state, reset) {
    snap = state;
    renderAgents();
    renderInstrument();
    renderPnl();
    renderRunBar();
    renderTrades();
    renderSetups();
    renderOrders();
    if (graph) graph.setState(snap);
    if (reset || !ui.events.childElementCount) renderEvents(snap.events || [], false);
    if (reset) { lastClose = null; lastQuote = null; showError(snap.run?.status === 'error' ? snap.run.error : ''); }
    renderQuote();
    loadBars();
  }

  function applyTick(t) {
    if (!snap) return;
    const closed = (snap.run.trades || []).length;
    Object.assign(snap.run, { clock: t.clock, clockBerlin: t.clockBerlin, summary: t.summary, orders: t.orders, tradingState: t.tradingState, status: t.status, trades: t.trades || snap.run.trades, open: t.open });
    const mine = (t.bars || []).filter((b) => b.tf === tf);
    if (chart && mine.length) chart.addBars(mine);
    const fills = (t.events || []).filter((e) => e.fill).map((e) => e.fill);
    if (fills.length) { snap.run.fills = [...(snap.run.fills || []), ...fills]; if (chart) chart.setFills(snap.run.fills); }
    if (chart) chart.setOrders(workingLines(t.orders));
    if (t.features) {
      const had = Boolean(snap.run.features);
      snap.run.features = t.features;
      if (chart) chart.setFeatures(t.features);
      renderSetups();
      if (!had) renderAgents();
    }
    renderEvents(t.events || [], true);
    renderOrders();
    if ((snap.run.trades || []).length !== closed) renderTrades();
    renderPnl();
    renderPosition();
    renderRunBar();
    if (graph && visible()) {
      let n = 0;
      if ((t.bars || []).some((b) => b.tf === '1m')) { graph.flow('data>bars'); n++; }
      if ((t.bars || []).some((b) => b.tf === '5m')) graph.hot('bars');
      if (t.summary && t.summary.position) graph.flow('data>manager');
      for (const e of t.events || []) {
        if (n++ > 8) break;
        if (e.edge) graph.flow(e.edge, e.tone === 'fill' ? 'fill' : e.tone === 'bad' ? 'bad' : '');
        else if (e.node) graph.hot(e.node);
      }
      if ((t.events || []).length) graph.flow('oms>audit');
    }
  }

  function build() {
    if (built) return;
    built = true;
    injectStyle();
    buildLeft();
    buildMid();
    renderInstrument();
    renderQuote();
    const a = api();
    if (a && typeof a.onDesk === 'function') {
      a.onDesk((msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'state' && msg.state) applyState(msg.state, Boolean(msg.reset));
        else if (msg.type === 'tick') applyTick(msg);
      });
    }
    engine('trader.instruments').then((r) => { catalog = (r.ok && r.result && r.result.instruments) || []; renderInstrument(); });
    desk('state').then((r) => { if (r.ok && r.state) applyState(r.state, true); else showError(r.error); });
    renderToday();
  }

  function sync(id) {
    activeStudio = id || 'base';
    const on = activeStudio === 'trader';
    leftPane.setAttribute('aria-hidden', String(!on));
    leftPane.inert = !on;
    midPane.setAttribute('aria-hidden', String(!on));
    midPane.inert = !on;
    if (on) {
      appEl?.removeAttribute('data-managers');
      appEl?.removeAttribute('data-managers-studio');
      appEl?.removeAttribute('data-browser');
      document.dispatchEvent(new CustomEvent('zenith-pane', { detail: 'trader' }));
      build();
      if (chart) chart.redraw();
    }
  }

  document.addEventListener('zenith-studio-change', (e) => sync(e?.detail?.id || 'base'));
  sync(activeStudio);
  window.ZTRADERSTUDIO = {
    active: () => activeStudio === 'trader',
    leftPane,
    midPane,
  };
})();
