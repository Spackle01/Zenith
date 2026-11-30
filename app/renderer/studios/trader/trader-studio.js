(() => {
  'use strict';
  const q = (id) => document.getElementById(id);
  const appEl = document.querySelector('.app');
  const leftPane = q('traderLeftPane');
  const midPane = q('traderMidPane');
  if (!leftPane || !midPane) return;

  let activeStudio = appEl?.dataset.studio || 'base';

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
    }
  }

  // ---------- Left pane: balance, profit and loss, agents, trade history (frontend only) ----------
  // No labels and no outlines: each block is told apart by a slightly lighter background.

  const HISTORY_CAP = 50;
  const LIVE_ACCOUNT = 'alpaca-paper';
  const LIVE_EVERY_MS = 15000;
  const live = { on: false, timer: null, checked: false };
  const CSS = `
#traderLeftPane { --tr-up: #3fbf7f; --tr-down: #e5534b; --tl-block: color-mix(in srgb, var(--ink) 4.5%, transparent); --tl-hover: color-mix(in srgb, var(--ink) 4%, transparent);
  padding: 12px 10px; gap: 8px; font-family: var(--f-sans); color: var(--ink); }
@media (prefers-color-scheme: light) { :root:not([data-theme="dark"]) #traderLeftPane { --tr-up: #1f8a55; --tr-down: #c93c35; } }
:root[data-theme="light"] #traderLeftPane { --tr-up: #1f8a55; --tr-down: #c93c35; }
#traderLeftPane .tl-sec { display: flex; flex-direction: column; flex: none; border-radius: 20px; background: var(--tl-block); padding: 14px 16px; }
#traderLeftPane .tl-balance { font-family: var(--f-mono); font-size: 26px; font-weight: 500; letter-spacing: -.02em; font-variant-numeric: tabular-nums; line-height: 1.15; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#traderLeftPane .tl-pnl { transition: background 220ms var(--ease-out); }
#traderLeftPane .tl-pnl.up { background: color-mix(in srgb, var(--tr-up) 11%, transparent); }
#traderLeftPane .tl-pnl.down { background: color-mix(in srgb, var(--tr-down) 11%, transparent); }
#traderLeftPane .tl-pnl-val { font-family: var(--f-mono); font-size: 17px; font-weight: 500; font-variant-numeric: tabular-nums; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; transition: color 220ms var(--ease-out); }
#traderLeftPane .tl-pnl.up .tl-pnl-val { color: var(--tr-up); }
#traderLeftPane .tl-pnl.down .tl-pnl-val { color: var(--tr-down); }
#traderLeftPane .tl-agents { padding: 6px; }
#traderLeftPane .tl-agent { display: flex; align-items: center; gap: 10px; height: 30px; padding: 0 10px; border-radius: 14px; font-size: 12.5px; color: var(--ink); }
#traderLeftPane .tl-agent { cursor: pointer; transition: background 160ms var(--ease-out); }
#traderLeftPane .tl-agent:hover { background: var(--tl-hover); }
#traderLeftPane .tl-agent.sel { background: color-mix(in srgb, var(--ink) 9%, transparent); }
#traderLeftPane .tl-dot { width: 6px; height: 6px; border-radius: 50%; background: color-mix(in srgb, var(--ink) 22%, transparent); flex: none; transition: background 200ms var(--ease-out), box-shadow 200ms var(--ease-out); }
#traderLeftPane .tl-agent.on .tl-dot { background: var(--tr-up); box-shadow: 0 0 0 3px color-mix(in srgb, var(--tr-up) 18%, transparent); }
#traderLeftPane .tl-agent-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#traderLeftPane .tl-desk { display: flex; align-items: center; gap: 10px; height: 34px; padding: 0 4px 0 10px; margin-bottom: 2px; font-size: 12.5px; }
#traderLeftPane .tl-desk-name { flex: 1; min-width: 0; color: color-mix(in srgb, var(--ink) 70%, transparent); }
#traderLeftPane .tl-switch { display: inline-flex; gap: 2px; padding: 3px; border-radius: 999px; background: color-mix(in srgb, var(--ink) 6%, transparent); }
#traderLeftPane .tl-switch button { border: 0; background: transparent; color: color-mix(in srgb, var(--ink) 55%, transparent); font: inherit; font-size: 11.5px; padding: 3px 10px; border-radius: 999px; cursor: pointer; transition: background 160ms var(--ease-out), color 160ms var(--ease-out); }
#traderLeftPane .tl-switch button:hover { color: var(--ink); }
#traderLeftPane .tl-switch button[aria-pressed="true"] { background: color-mix(in srgb, var(--ink) 11%, transparent); color: var(--ink); }
#traderLeftPane .tl-switch button.obs[aria-pressed="true"] { background: color-mix(in srgb, var(--tr-up) 18%, transparent); color: var(--tr-up); }
#traderLeftPane .tl-switch[aria-busy="true"] button { cursor: progress; }
#traderLeftPane .tl-desk.err .tl-switch { animation: tlNo 320ms var(--ease-out); }
@keyframes tlNo { 25% { transform: translateX(-3px); } 75% { transform: translateX(3px); } }
#traderLeftPane .tl-history { flex: 1; min-height: 0; padding: 6px; }
#traderLeftPane .tl-list { flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: none; }
#traderLeftPane .tl-list::-webkit-scrollbar { display: none; width: 0; height: 0; }
#traderLeftPane .tl-trade { display: flex; align-items: center; gap: 10px; height: 32px; padding: 0 10px; border-radius: 14px; }
#traderLeftPane .tl-trade:hover { background: var(--tl-hover); }
#traderLeftPane .tl-trade.new { animation: tlIn 260ms var(--ease-out); }
@keyframes tlIn { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
#traderLeftPane .tl-sym { flex: 1; min-width: 0; font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#traderLeftPane .tl-tpnl { font-family: var(--f-mono); font-size: 12px; font-variant-numeric: tabular-nums; flex: none; }
#traderLeftPane .tl-tpnl.up { color: var(--tr-up); }
#traderLeftPane .tl-tpnl.down { color: var(--tr-down); }
`;

  const view = { agent: null, tab: 'instructions', seq: 0, skill: null, back: null };
  const state = {
    currency: 'USD',
    balance: 0,
    pnl: { today: 0, total: 0 },
    // The five desk agents (app/studios/trader/desk/roster.cjs), in the order work flows through them.
    agents: [['chart', 'Chart Analyst'], ['news', 'News Analyst'], ['lead', 'Desk Lead'], ['reviewer', 'Signal Reviewer'], ['journal', 'Journal Reviewer']]
      .map(([id, name]) => ({ id, name, active: false })),
    trades: [],
  };

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const money = (v, signed) => {
    const f = new Intl.NumberFormat('en-US', { style: 'currency', currency: state.currency, minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const n = num(v);
    return signed && n > 0 ? `+${f.format(n)}` : f.format(n);
  };
  // Profit (and flat) is green, loss is red.
  const tone = (v) => (num(v) < 0 ? 'down' : 'up');

  if (!q('traderLeftCss')) {
    const style = el('style');
    style.id = 'traderLeftCss';
    document.head.appendChild(style);
  }
  q('traderLeftCss').textContent = CSS;

  // Skeleton, built once. Blocks carry aria-labels instead of visible headings.
  const block = (label, cls) => {
    const sec = el('section', `tl-sec ${cls}`);
    sec.setAttribute('aria-label', label);
    return sec;
  };

  const balanceSec = block('Account balance', 'tl-bal');
  const balanceVal = el('div', 'tl-balance');
  balanceSec.append(balanceVal);

  const pnlSec = block('Profit and loss', 'tl-pnl');
  const pnlVal = el('div', 'tl-pnl-val');
  pnlSec.append(pnlVal);

  const agentsSec = block('Agents', 'tl-agents');

  const historySec = block('Trade history', 'tl-history');
  const historyList = el('div', 'tl-list');
  historyList.setAttribute('role', 'list');
  historySec.append(historyList);

  leftPane.replaceChildren(balanceSec, pnlSec, agentsSec, historySec);

  function renderBalance() {
    // Blank until the first account check, so the demo figure never flashes before the real one.
    balanceVal.textContent = live.checked ? money(state.balance) : ' ';
  }

  // Shows the total; hovering shows today. A live account without a known start shows today's figure instead.
  function renderPnl() {
    const { today, total } = state.pnl;
    const v = total ?? today ?? 0;
    pnlVal.textContent = live.checked ? money(v, true) : ' ';
    pnlSec.className = `tl-sec tl-pnl${live.checked ? ` ${tone(v)}` : ''}`;
    pnlSec.title = total != null ? (today != null ? `Today ${money(today, true)}` : '') : (today != null ? 'Today' : '');
  }

  // The desk switch: Off or Observing (Observe mode: the agents plan, review and journal; nothing reaches the broker).
  const desk = { on: false, busy: false, error: '', title: '' };
  function deskRow() {
    const row = el('div', `tl-desk${desk.error ? ' err' : ''}`);
    const sw = el('div', 'tl-switch');
    sw.setAttribute('role', 'group');
    sw.setAttribute('aria-label', 'Desk');
    sw.setAttribute('aria-busy', String(desk.busy));
    for (const [cls, label, on] of [['off', 'Off', false], ['obs', 'Observing', true]]) {
      const b = el('button', cls, label);
      b.type = 'button';
      b.dataset.desk = on ? 'on' : 'off';
      b.setAttribute('aria-pressed', String(desk.on === on));
      sw.append(b);
    }
    row.title = desk.error || desk.title;
    row.append(el('span', 'tl-desk-name', 'Desk'), sw);
    return row;
  }

  function renderAgents() {
    agentsSec.replaceChildren(deskRow(), ...state.agents.map((a) => {
      const row = el('div', `tl-agent${a.active ? ' on' : ''}${view.agent === a.id ? ' sel' : ''}`);
      row.dataset.agent = a.id;
      row.setAttribute('role', 'button');
      row.tabIndex = 0;
      row.setAttribute('aria-pressed', String(view.agent === a.id));
      row.title = a.active ? `${a.name} is active` : `${a.name} is idle`;
      row.append(el('span', 'tl-dot'), el('span', 'tl-agent-name', a.name));
      return row;
    }));
  }

  function tradeRow(t, fresh) {
    const side = String(t.side || '').toLowerCase() === 'sell' ? 'sell' : 'buy';
    const row = el('div', `tl-trade${fresh ? ' new' : ''}`);
    row.setAttribute('role', 'listitem');
    const when = new Date(t.time);
    row.title = [side === 'sell' ? 'Sell' : 'Buy', t.qty != null ? `${t.qty}` : '', t.price != null ? `@ ${t.price}` : '', Number.isNaN(when.getTime()) ? '' : when.toLocaleTimeString()].filter(Boolean).join(' ');
    row.append(el('span', 'tl-sym', t.symbol || '—'));
    if (t.pnl != null) row.append(el('span', `tl-tpnl ${tone(t.pnl)}`, money(t.pnl, true)));
    return row;
  }

  // `fresh` is one trade id or a Set of ids that slide in.
  function renderHistory(fresh) {
    const isFresh = (id) => (fresh instanceof Set ? fresh.has(id) : fresh != null && id === fresh);
    historyList.replaceChildren(...state.trades.map((t) => tradeRow(t, isFresh(t.id))));
  }

  const normTrade = (t, i) => ({
    id: t?.id ?? `t-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 7)}`,
    time: t?.time ?? Date.now(),
    symbol: String(t?.symbol ?? ''),
    side: t?.side,
    qty: t?.qty,
    price: t?.price,
    pnl: t?.pnl == null ? null : num(t.pnl),
  });

  // What the backend will feed later. Nothing calls it yet.
  const left = {
    HISTORY_CAP,
    setCurrency(code) { state.currency = String(code || 'USD').toUpperCase(); renderBalance(); renderPnl(); renderHistory(); },
    setBalance(v) { state.balance = num(v); renderBalance(); },
    setPnl(p) { state.pnl = { today: num(p?.today), total: num(p?.total) }; renderPnl(); },
    setAgents(list) {
      if (!Array.isArray(list)) return;
      state.agents = list.map((a, i) => ({ id: a?.id ?? `agent-${i + 1}`, name: String(a?.name || 'Agent'), active: a?.active === true }));
      renderAgents();
    },
    setAgentActive(id, on) {
      const a = state.agents.find((x) => x.id === id);
      if (a) { a.active = on === true; renderAgents(); }
    },
    // Newest first; the list keeps the last 50.
    addTrade(t) {
      const trade = normTrade(t, 0);
      state.trades.unshift(trade);
      state.trades.length = Math.min(state.trades.length, HISTORY_CAP);
      renderHistory(trade.id);
      return trade.id;
    },
    // With { animateNew: true }, trades that were not shown before slide in.
    setTrades(list, opts) {
      const before = new Set(state.trades.map((t) => t.id));
      state.trades = (Array.isArray(list) ? list : []).map(normTrade).sort((a, b) => num(b.time) - num(a.time)).slice(0, HISTORY_CAP);
      renderHistory(opts?.animateNew && before.size ? new Set(state.trades.filter((t) => !before.has(t.id)).map((t) => t.id)) : null);
    },
    clearTrades() { state.trades = []; renderHistory(); },
    state: () => JSON.parse(JSON.stringify(state)),
  };

  renderBalance();
  renderPnl();
  renderAgents();
  renderHistory();

  // ---------- Middle pane: one agent's instructions, skills and tools ----------
  // Clicking an agent on the left opens it here; clicking it again, the close button or Escape closes it.
  // The content comes from the harness in the main process (window.zenith.trader.agent), so it is always the live prompt.
  const MID_CSS = `
#traderMidPane .ta-view { flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: none; padding: 26px 28px 32px; font-family: var(--f-sans); color: var(--ink);
  --ta-block: color-mix(in srgb, var(--ink) 4.5%, transparent); --ta-chip: color-mix(in srgb, var(--ink) 7%, transparent); --ta-up: #3fbf7f; --ta-act: #d9a441;
  animation: taIn 220ms var(--ease-out); }
@media (prefers-color-scheme: light) { :root:not([data-theme="dark"]) #traderMidPane .ta-view { --ta-up: #1f8a55; --ta-act: #a8741a; } }
:root[data-theme="light"] #traderMidPane .ta-view { --ta-up: #1f8a55; --ta-act: #a8741a; }
#traderMidPane .ta-view::-webkit-scrollbar { display: none; }
@keyframes taIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
#traderMidPane .ta-inner { max-width: 880px; margin: 0 auto; display: flex; flex-direction: column; gap: 18px; }
#traderMidPane .ta-head { display: flex; align-items: center; gap: 12px; }
#traderMidPane .ta-name { font-size: 24px; font-weight: 600; letter-spacing: -.02em; margin: 0; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#traderMidPane .ta-close { flex: none; width: 34px; height: 34px; border: 0; border-radius: 50%; background: var(--ta-block); color: var(--ink); display: grid; place-items: center; cursor: pointer; transition: background 160ms var(--ease-out); }
#traderMidPane .ta-close:hover { background: var(--ta-chip); }
#traderMidPane .ta-chips { display: flex; flex-wrap: wrap; gap: 6px; }
#traderMidPane .ta-chip { display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 11px; border-radius: 13px; background: var(--ta-chip); font-size: 12px; white-space: nowrap; }
#traderMidPane .ta-chip.mono { font-family: var(--f-mono); font-size: 11.5px; }
#traderMidPane .ta-chip.built { background: color-mix(in srgb, var(--ta-up) 14%, transparent); color: var(--ta-up); }
#traderMidPane .ta-chip.act { background: color-mix(in srgb, var(--ta-act) 14%, transparent); color: var(--ta-act); }
#traderMidPane .ta-chip.sm { height: 22px; padding: 0 9px; border-radius: 11px; font-size: 11px; }
#traderMidPane .ta-tabs { display: inline-flex; align-self: flex-start; gap: 2px; padding: 4px; border-radius: 18px; background: var(--ta-block); }
#traderMidPane .ta-tab { border: 0; background: transparent; color: var(--ink); height: 32px; padding: 0 16px; border-radius: 14px; font: inherit; font-size: 13px; cursor: pointer; display: inline-flex; align-items: center; gap: 8px; transition: background 160ms var(--ease-out); }
#traderMidPane .ta-tab:hover { background: color-mix(in srgb, var(--ink) 5%, transparent); }
#traderMidPane .ta-tab[aria-selected="true"] { background: var(--ta-chip); font-weight: 500; }
#traderMidPane .ta-count { font-family: var(--f-mono); font-size: 11px; font-variant-numeric: tabular-nums; }
#traderMidPane .ta-block { border-radius: 22px; background: var(--ta-block); padding: 22px 24px; }
#traderMidPane .ta-prompt { display: flex; flex-direction: column; gap: 14px; font-size: 13.5px; line-height: 1.65; }
#traderMidPane .ta-prompt p { margin: 0; }
#traderMidPane .ta-prompt h3 { margin: 0; font-size: 13.5px; font-weight: 600; }
#traderMidPane .ta-prompt ul, #traderMidPane .ta-prompt ol { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 6px; }
#traderMidPane .ta-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 10px; }
#traderMidPane .ta-card { border-radius: 20px; background: var(--ta-block); padding: 16px 18px; display: flex; flex-direction: column; gap: 10px; min-width: 0; }
#traderMidPane .ta-card-top { display: flex; align-items: center; gap: 8px; }
#traderMidPane .ta-card-name { flex: 1; min-width: 0; font-family: var(--f-mono); font-size: 13px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#traderMidPane .ta-card-text { font-size: 12.5px; line-height: 1.55; }
#traderMidPane .ta-chip.req { background: color-mix(in srgb, var(--ta-act) 14%, transparent); color: var(--ta-act); }
#traderMidPane .ta-card.open { cursor: pointer; transition: background 160ms var(--ease-out), transform 160ms var(--ease-out); }
#traderMidPane .ta-card.open:hover { background: var(--ta-chip); }
#traderMidPane .ta-card.open:active { transform: scale(.99); }
#traderMidPane .ta-card.open:focus-visible { outline: none; background: var(--ta-chip); }
#traderMidPane .ta-card-foot { display: flex; flex-wrap: wrap; gap: 6px; margin-top: auto; }
#traderMidPane .ta-skillhead { display: flex; align-items: center; gap: 12px; }
#traderMidPane .ta-skilltitle { margin: 0; font-size: 17px; font-weight: 600; letter-spacing: -.01em; flex: 1; min-width: 0; }
#traderMidPane .ta-skill { display: flex; flex-direction: column; gap: 14px; }
#traderMidPane .ta-skill .md { font-size: 13.5px; line-height: 1.65; }
#traderMidPane .ta-skill .md-h2 { font-size: 14px; margin-top: 18px; }
#traderMidPane .ta-skill .md-table-wrap { border-radius: 14px; background: var(--ta-block); padding: 4px 6px; }
#traderMidPane .ta-skill .md-table th, #traderMidPane .ta-skill .md-table td { border-bottom: 0; padding: 6px 10px; }
#traderMidPane .ta-skill .md-table tr + tr td { border-top: 1px solid color-mix(in srgb, var(--ink) 6%, transparent); }
#traderMidPane .ta-skill pre { border-radius: 14px; }
#traderMidPane .ta-skill .md-table .md-ic { white-space: nowrap; overflow-wrap: normal; }
`;
  if (!q('traderMidCss')) { const st = el('style'); st.id = 'traderMidCss'; document.head.appendChild(st); }
  q('traderMidCss').textContent = MID_CSS;

  const MODEL_NAMES = { 'claude-opus-5-5': 'Opus 5.5', 'claude-sonnet-5-5': 'Sonnet 5.5', 'claude-haiku-5-5': 'Haiku 5.5' };
  const TABS = [['instructions', 'Instructions'], ['skills', 'Skills'], ['tools', 'Tools']];
  const chip = (text, cls) => el('span', `ta-chip${cls ? ` ${cls}` : ''}`, text);
  const closeIcon = () => {
    const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
    svg.setAttribute('viewBox', '0 0 16 16'); svg.setAttribute('width', '14'); svg.setAttribute('height', '14'); svg.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', 'M4 4l8 8M12 4l-8 8'); path.setAttribute('stroke', 'currentColor'); path.setAttribute('stroke-width', '1.6'); path.setAttribute('stroke-linecap', 'round');
    svg.append(path);
    return svg;
  };

  // The system prompt as readable blocks: a line ending in ":" is a heading, "- " and "1. " lines are lists.
  function promptBlocks(text) {
    const out = [];
    let list = null;
    for (const raw of String(text || '').split('\n')) {
      const line = raw.trim();
      const bullet = /^-\s+(.*)$/.exec(line), numbered = /^\d+\.\s+(.*)$/.exec(line);
      if (bullet || numbered) {
        const tag = bullet ? 'ul' : 'ol';
        if (!list || list.tagName.toLowerCase() !== tag) { list = el(tag); out.push(list); }
        list.append(el('li', null, (bullet || numbered)[1]));
        continue;
      }
      list = null;
      if (!line) continue;
      out.push(/:$/.test(line) && line.length < 60 ? el('h3', null, line.slice(0, -1)) : el('p', null, line));
    }
    return out;
  }

  function toolCard(t) {
    const card = el('div', 'ta-card');
    const top = el('div', 'ta-card-top');
    top.append(el('span', 'ta-card-name', t.name), chip(t.kind, `sm${t.kind === 'act' ? ' act' : ''}`), chip(t.status, `sm${t.status === 'built' ? ' built' : ''}`));
    card.append(top);
    if (t.does) card.append(el('div', 'ta-card-text', t.does));
    if (t.params && t.params.length) { const ps = el('div', 'ta-chips'); t.params.forEach((p) => ps.append(chip(p, 'sm mono'))); card.append(ps); }
    return card;
  }
  // Where a skill comes from, in two or three words: the open-source repo it adapts, or the user's own documents.
  const skillOrigin = (s) => {
    const repo = /^([\w.-]+\/[\w.-]+)\s·/.exec(s.sources || '');
    return repo ? repo[1] : 'Strategy docs';
  };
  function skillCard(s, onOpen) {
    const card = el('div', 'ta-card open');
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.dataset.skill = s.id;
    const top = el('div', 'ta-card-top');
    top.append(el('span', 'ta-card-name', s.id));
    if (s.required) top.append(chip('required', 'sm req'));
    if (s.status !== 'built') top.append(chip(s.status || 'missing', 'sm'));
    const foot = el('div', 'ta-card-foot');
    foot.append(chip(skillOrigin(s), 'sm mono'));
    card.append(top, el('div', 'ta-card-text', s.title || s.id), foot);
    card.addEventListener('click', () => onOpen(s));
    card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(s); } });
    return card;
  }
  // One skill's full text, as the agent reads it with skill_read.
  function skillReader(s, onBack) {
    const box = el('div', 'ta-skill');
    const head = el('div', 'ta-skillhead');
    const back = el('button', 'ta-close');
    back.type = 'button';
    back.setAttribute('aria-label', 'Back to skills');
    const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
    svg.setAttribute('viewBox', '0 0 16 16'); svg.setAttribute('width', '14'); svg.setAttribute('height', '14'); svg.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', 'M10 3L5 8l5 5'); path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'currentColor'); path.setAttribute('stroke-width', '1.6'); path.setAttribute('stroke-linecap', 'round'); path.setAttribute('stroke-linejoin', 'round');
    svg.append(path);
    back.append(svg);
    back.addEventListener('click', onBack);
    head.append(back, el('h3', 'ta-skilltitle', s.title || s.id));
    const chips = el('div', 'ta-chips');
    chips.append(chip(s.id, 'mono'));
    if (s.required) chips.append(chip(`required · ${(s.requiredFor || []).join(', ')}`, 'req'));
    chips.append(chip(skillOrigin(s), 'mono'));
    if (s.license) chips.append(chip(/^MIT/.test(s.license) ? 'MIT' : 'Own'));
    const text = el('div', 'ta-block');
    // The skill files ship with the app (app/studios/trader/skills/); the same renderer as chat messages draws them.
    let html = null;
    try { html = window.ZMD ? window.ZMD.render(s.text || '') : null; } catch (e) { html = null; }
    if (typeof html === 'string' && html) { text.innerHTML = html; try { window.ZMD.paint && window.ZMD.paint(text); } catch (e) {} }
    else { text.classList.add('ta-prompt'); text.append(...promptBlocks(s.text)); }
    box.append(head, chips, text);
    return box;
  }

  function renderAgentView(card) {
    const wrap = el('div', 'ta-view');
    const inner = el('div', 'ta-inner');
    const head = el('div', 'ta-head');
    const close = el('button', 'ta-close');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close');
    close.append(closeIcon());
    close.addEventListener('click', () => closeAgent());
    head.append(el('h2', 'ta-name', card.name), close);

    const chips = el('div', 'ta-chips');
    chips.append(chip(card.modelLabel || MODEL_NAMES[card.model] || card.model || 'Model'));
    (card.jobs || []).forEach((j) => chips.append(chip(`${j.name} · ${j.deadlineS} s`)));
    (card.ships || []).forEach((t) => chips.append(chip(t, 'mono')));

    const counts = { instructions: null, skills: (card.skills || []).length, tools: (card.tools || []).length };
    const tabs = el('div', 'ta-tabs');
    tabs.setAttribute('role', 'tablist');
    const body = el('div');
    const openSkill = (s) => {
      view.skill = s.id;
      body.replaceChildren(skillReader(s, () => show('skills')));
      body.querySelector('.ta-close')?.focus({ preventScroll: true });
      wrap.scrollTop = 0;
    };
    const show = (id) => {
      const from = view.skill;
      view.tab = id;
      view.skill = null;
      tabs.querySelectorAll('.ta-tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === id)));
      if (id === 'instructions') {
        const box = el('div', 'ta-block ta-prompt');
        box.append(...promptBlocks(card.prompt));
        body.replaceChildren(box);
      } else {
        const grid = el('div', 'ta-grid');
        grid.append(...(id === 'skills' ? (card.skills || []).map((s) => skillCard(s, openSkill)) : (card.tools || []).map(toolCard)));
        body.replaceChildren(grid);
        if (from) grid.querySelector(`[data-skill="${CSS.escape(from)}"]`)?.focus({ preventScroll: true });
      }
    };
    view.back = () => show('skills');
    TABS.forEach(([id, label]) => {
      const b = el('button', 'ta-tab');
      b.type = 'button';
      b.dataset.tab = id;
      b.setAttribute('role', 'tab');
      b.append(el('span', null, label));
      if (counts[id] != null) b.append(el('span', 'ta-count', String(counts[id])));
      b.addEventListener('click', () => show(id));
      tabs.append(b);
    });

    inner.append(head, chips, tabs, body);
    wrap.append(inner);
    midPane.replaceChildren(wrap);
    show(view.tab);
  }

  async function openAgent(id) {
    const a = state.agents.find((x) => x.id === id);
    if (!a) return;
    view.agent = id;
    renderAgents();
    const seq = ++view.seq;
    const api = window.zenith?.trader?.agent;
    const card = api ? await api(id).catch(() => null) : null;
    if (seq !== view.seq || view.agent !== id) return;
    renderAgentView(card || { id, name: a.name, prompt: '', skills: [], tools: [], jobs: [], ships: [] });
  }
  function closeAgent() {
    if (!view.agent) return;
    view.agent = null; view.skill = null; view.back = null;
    view.seq++;
    midPane.replaceChildren();
    renderAgents();
  }
  async function setDesk(want) {
    const api = window.zenith?.trader?.desk;
    if (!api || desk.busy || desk.on === want) return;
    desk.busy = true; desk.error = ''; renderAgents();
    let r = null;
    try {
      // The desk picks its own model (every agent: DeepSeek V4.1 Flash via OpenCode Go; max, the Signal Reviewer high).
      r = want ? await api.start() : await api.stop();
    } catch (e) { r = { ok: false, error: 'The desk did not answer.' }; }
    desk.busy = false;
    desk.error = r && r.ok === false ? String(r.error || 'The desk could not start.') : '';
    if (r && r.status) applyDesk(r.status); else renderAgents();
  }
  function applyDesk(s) {
    if (!s || typeof s !== 'object') return;
    desk.on = s.on === true;
    desk.title = desk.on ? ['Observe mode', s.models, s.lastError].filter(Boolean).join(' · ') : '';
    if (Array.isArray(s.agents)) for (const a of state.agents) { const x = s.agents.find((y) => y.id === a.id); if (desk.on || live.on) a.active = !!(x && x.busy); }
    renderAgents();
  }
  window.zenith?.trader?.desk?.onChange?.(applyDesk);
  window.zenith?.trader?.desk?.status?.().then(applyDesk).catch(() => {});

  agentsSec.addEventListener('click', (e) => {
    const sw = e.target.closest?.('.tl-switch button');
    if (sw) { setDesk(sw.dataset.desk === 'on'); return; }
    const row = e.target.closest?.('.tl-agent');
    if (!row) return;
    if (view.agent === row.dataset.agent) closeAgent(); else openAgent(row.dataset.agent);
  });
  agentsSec.addEventListener('keydown', (e) => {
    const row = e.target.closest?.('.tl-agent');
    if (!row || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    row.click();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !view.agent || activeStudio !== 'trader' || e.defaultPrevented) return;
    if (view.skill && view.back) view.back(); else closeAgent();
  });

  // ---------- Demo data (test UI) ----------
  // Fills the pane with made-up numbers and streams a trade in every few seconds, so the layout can be seen
  // before a backend exists. Set DEMO to false (or call left.stopDemo()) once real data feeds the pane.
  const DEMO = true;
  const demo = { timer: null, rng: 42, balance: 100000, pnl: { today: 0, total: 0 } };
  const rand = () => { demo.rng = (demo.rng * 1664525 + 1013904223) % 4294967296; return demo.rng / 4294967296; };
  const DEMO_SYMBOLS = ['NQ', 'ES', 'GC', 'CL', 'EURUSD', 'YM', 'RTY', 'GBPUSD'];
  const demoTrade = (time) => {
    const symbol = DEMO_SYMBOLS[Math.floor(rand() * DEMO_SYMBOLS.length)];
    const win = rand() < 0.56;
    const pnl = Math.round((win ? 1 : -1) * (40 + rand() * 860) * 100) / 100;
    return { symbol, side: rand() < 0.5 ? 'buy' : 'sell', qty: 1 + Math.floor(rand() * 3), price: (1000 + rand() * 20000).toFixed(2), pnl, time };
  };
  const demoBook = (trade) => {
    demo.pnl.total = Math.round((demo.pnl.total + trade.pnl) * 100) / 100;
    demo.pnl.today = Math.round((demo.pnl.today + trade.pnl) * 100) / 100;
    if (!live.on) state.pnl = { ...demo.pnl };
    demo.balance = Math.round((demo.balance + trade.pnl) * 100) / 100;
    if (!live.on) state.balance = demo.balance;
  };
  const demoTick = () => {
    if (activeStudio !== 'trader' || document.hidden) return;
    const t = demoTrade(Date.now());
    demoBook(t);
    left.addTrade(t);
    renderBalance();
    renderPnl();
    // Agents take turns being active (only while the real desk is off).
    if (!desk.on) { state.agents.forEach((a) => { a.active = rand() < 0.4; }); renderAgents(); }
  };
  left.startDemo = () => {
    if (demo.timer) return;
    demo.balance = 100000;
    if (!live.on) state.balance = demo.balance;
    demo.pnl = { today: 0, total: 0 };
    if (!live.on) state.pnl = { ...demo.pnl };
    const now = Date.now();
    const seed = Array.from({ length: 24 }, (_, i) => demoTrade(now - (24 - i) * 95000));
    seed.forEach(demoBook);
    left.setTrades(seed);
    state.agents.forEach((a, i) => { a.active = i === 1 || i === 3; });
    renderBalance();
    renderPnl();
    renderAgents();
    demo.timer = setInterval(demoTick, 3500);
  };
  left.stopDemo = () => {
    clearInterval(demo.timer);
    demo.timer = null;
  };
  // The demo starts only once the account check says no account is connected (see pullBalance), so made-up
  // numbers never flash before real ones.

  // ---------- Live balance from the connected paper account (Settings -> Trading accounts) ----------
  // Only the balance is live for now. It refreshes every 15 s while the Trader is open; without a connected
  // account the demo balance shows instead. The keys stay in the main process; this window only gets figures.
  function liveRefresh() {
    clearTimeout(live.timer);
    live.timer = null;
    if (activeStudio !== 'trader') return;
    pullBalance().then(() => (live.on ? pullHistory() : null)).finally(() => {
      if (activeStudio === 'trader') live.timer = setTimeout(liveRefresh, LIVE_EVERY_MS);
    });
  }
  async function pullBalance() {
    const api = window.zenith?.trading;
    const r = api?.account ? await api.account(LIVE_ACCOUNT).catch(() => null) : null;
    const offline = !api?.account || (r && (r.error === 'not-connected' || r.error === 'invalid'));
    // Wait for a definite answer before showing anything: a network hiccup on the first try shows nothing yet.
    if (!live.checked && (r?.ok || offline)) {
      live.checked = true;
      if (offline && DEMO) left.startDemo();
      renderBalance();
      renderPnl();
    }
    if (r?.ok && r.account) {
      if (!live.on) goLive();
      live.on = true;
      if (r.account.currency && r.account.currency !== state.currency) left.setCurrency(r.account.currency);
      state.balance = num(r.account.equity || r.account.cash);
      balanceSec.title = 'Alpaca paper account';
      renderBalance();
      state.pnl = { today: r.pnl?.today ?? null, total: r.pnl?.total ?? null };
      renderPnl();
    } else if (offline) {
      if (live.on) {
        live.on = false;
        state.balance = demo.balance;
        state.pnl = { ...demo.pnl };
        balanceSec.title = '';
        renderBalance();
        renderPnl();
        if (DEMO) { state.trades = []; left.startDemo(); }
      }
    }
    // A network hiccup keeps the last figures.
  }
  // Real account: no made-up trades, agents idle until they exist.
  function goLive() {
    left.stopDemo();
    state.agents.forEach((a) => { a.active = false; });
    renderAgents();
    state.trades = [];
    renderHistory();
  }
  async function pullHistory() {
    const api = window.zenith?.trading;
    if (!api?.fills) return;
    const r = await api.fills(LIVE_ACCOUNT).catch(() => null);
    if (r?.ok && Array.isArray(r.trades) && live.on) left.setTrades(r.trades, { animateNew: true });
  }
  window.zenith?.trading?.onChange?.(() => { if (activeStudio === 'trader') liveRefresh(); else live.on && pullBalance(); });

  document.addEventListener('zenith-studio-change', (e) => { sync(e?.detail?.id || 'base'); liveRefresh(); });
  sync(activeStudio);
  liveRefresh();
  window.ZTRADERSTUDIO = {
    active: () => activeStudio === 'trader',
    leftPane,
    midPane,
    left,
    openAgent,
    closeAgent,
  };
})();
