(() => {
  'use strict';
  const q = (id) => document.getElementById(id);
  const appEl = document.querySelector('.app');
  const leftPane = q('traderLeftPane');
  const midPane = q('traderMidPane');
  if (!leftPane || !midPane) return;

  let activeStudio = appEl?.dataset.studio || 'base';
  let built = false;

  // ---------- engine calls (main process allowlists the ops) ----------
  async function call(op, params) {
    const api = window.zenith?.trader;
    if (!api || typeof api.call !== 'function') return { ok: false, error: 'Trader engine bridge is missing' };
    try {
      const out = await api.call(op, params || {});
      return out && typeof out === 'object' ? out : { ok: false, error: 'Empty answer from the engine' };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  // ---------- small DOM helpers (textContent only, nothing from the engine becomes HTML) ----------
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  }
  function table(head, rows) {
    const t = el('table', 'tr-table');
    const tr = el('tr');
    head.forEach((h) => tr.appendChild(el('th', null, h)));
    t.appendChild(el('thead')).appendChild(tr);
    const body = t.appendChild(el('tbody'));
    rows.forEach((r) => {
      const row = body.appendChild(el('tr'));
      r.forEach((c) => {
        const td = row.appendChild(el('td'));
        if (c instanceof Node) td.appendChild(c); else td.textContent = c == null ? '' : String(c);
      });
    });
    return t;
  }
  function stateTag(state) {
    const s = String(state || '');
    return el('span', `tr-tag ${s === 'ready' ? 'is-ok' : 'is-off'}`, s);
  }
  function section(title) {
    const box = el('section', 'tr-section');
    box.appendChild(el('h3', 'tr-h', title));
    return box;
  }
  function errorLine(text) { return el('p', 'tr-error', text); }

  const berlinDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date());
  const berlinTime = (ns) => {
    const ms = Number(ns) / 1e6;
    if (!Number.isFinite(ms) || ms <= 0) return '';
    return new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(new Date(ms));
  };
  const money = (cents) => {
    const n = Number(cents) || 0;
    return `${n < 0 ? '−' : ''}$${(Math.abs(n) / 100).toFixed(2)}`;
  };

  // ---------- styles (scoped to the trader panes) ----------
  function injectStyle() {
    if (q('traderStudioStyle')) return;
    const s = document.createElement('style');
    s.id = 'traderStudioStyle';
    s.textContent = `
      .tr-scroll { flex: 1; min-height: 0; overflow: auto; padding: 18px 20px 28px; color: var(--ink); font-family: var(--f-sans); font-size: 13px; }
      .trader-left-pane .tr-scroll { padding: 14px 12px 20px; font-size: 12px; }
      .tr-title { margin: 0 0 4px; font-size: 15px; font-weight: 600; }
      .tr-sub { margin: 0 0 16px; color: var(--fg-3); font-size: 12px; }
      .tr-section { margin: 0 0 20px; }
      .tr-h { margin: 0 0 8px; font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--fg-3); }
      .tr-table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
      .tr-table th, .tr-table td { text-align: left; padding: 5px 8px; border-bottom: 1px solid var(--line); vertical-align: top; }
      .tr-table th { color: var(--fg-3); font-weight: 500; }
      .tr-table td { color: var(--fg-2); }
      .tr-table td:first-child { color: var(--ink); white-space: nowrap; }
      .tr-tag { display: inline-block; padding: 1px 7px; border-radius: 999px; font-size: 11px; border: 1px solid var(--line-2); white-space: nowrap; }
      .tr-tag.is-ok { color: var(--ink); }
      .tr-tag.is-off { color: var(--fg-3); }
      .tr-note { margin: 6px 0 0; color: var(--fg-3); font-size: 11px; line-height: 1.45; }
      .tr-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 0 0 10px; }
      .tr-btn { font: inherit; font-size: 12px; padding: 6px 12px; border-radius: 8px; border: 1px solid var(--line-2); background: var(--surface); color: var(--ink); cursor: pointer; }
      .tr-btn:hover { border-color: var(--fg-3); }
      .tr-btn:disabled { opacity: .5; cursor: default; }
      .tr-input { font: inherit; font-size: 12px; width: 72px; padding: 5px 8px; border-radius: 8px; border: 1px solid var(--line-2); background: var(--surface); color: var(--ink); }
      .tr-label { color: var(--fg-3); font-size: 12px; }
      .tr-error { margin: 6px 0; color: var(--fg-2); font-size: 12px; }
      .tr-mono { font-family: var(--f-mono); font-size: 11px; word-break: break-all; }
    `;
    document.head.appendChild(s);
  }

  // ---------- left pane: desk status ----------
  async function renderStatus(box) {
    box.replaceChildren(el('p', 'tr-note', 'Loading…'));
    const res = await call('trader.status');
    box.replaceChildren();
    if (!res.ok) { box.appendChild(errorLine(`Engine not reachable: ${res.error}`)); return; }
    const st = res.result || {};
    const brokers = section('Brokers');
    brokers.appendChild(table(['Name', 'Env', 'State'], (st.brokers || []).map((b) => [b.name, b.env, stateTag(b.state)])));
    (st.brokers || []).filter((b) => b.detail).forEach((b) => brokers.appendChild(el('p', 'tr-note', `${b.name}: ${b.detail}`)));
    const feeds = section('Market data');
    feeds.appendChild(table(['Feed', 'State'], (st.feeds || []).map((f) => [f.name, stateTag(f.state)])));
    (st.feeds || []).filter((f) => f.detail).forEach((f) => feeds.appendChild(el('p', 'tr-note', `${f.name}: ${f.detail}`)));
    const meta = section('Engine');
    meta.appendChild(table(['Item', 'Value'], [
      ['Mode', st.env || ''],
      ['Version', st.codeVersion || ''],
      ['Open replays', st.replaySessions ?? 0],
    ]));
    box.append(brokers, feeds, meta);
  }

  // ---------- mid pane: today's windows ----------
  async function renderWindows(box) {
    const date = berlinDate();
    box.replaceChildren(el('h3', 'tr-h', `Windows · ${date} (Berlin)`));
    const res = await call('trader.calendar.windows', { date });
    if (!res.ok) { box.appendChild(errorLine(res.error)); return; }
    const r = res.result || {};
    const wins = r.windows || [];
    if (!wins.length) {
      box.appendChild(el('p', 'tr-note', 'No trading windows today (weekend).'));
    } else {
      box.appendChild(table(['Window', 'Prep', 'Open', 'Close', 'Hard close', 'Enabled'], wins.map((w) => [
        w.name, w.local?.[0], w.local?.[1], w.local?.[2], w.hard_close_ns ? berlinTime(w.hard_close_ns) : '—', w.enabled ? 'yes' : 'no',
      ])));
    }
    const gap = Number(r.nyBerlinGapMinutes) || 0;
    const notes = [];
    if (gap) notes.push(`US and EU clocks are ${Math.abs(gap)} min out of step this week, so New York times are shifted.`);
    if (r.cmeSession?.openBerlin) notes.push(`CME session for this date: ${r.cmeSession.openBerlin} → ${r.cmeSession.closeBerlin} (Berlin).`);
    else notes.push('CME is closed for this date.');
    notes.push('No new trades 23:00–05:00 Berlin (night lock).');
    notes.forEach((n) => box.appendChild(el('p', 'tr-note', n)));
  }

  // ---------- mid pane: demo replay ----------
  function renderDemo(box) {
    box.replaceChildren(el('h3', 'tr-h', 'Demo replay (synthetic day, Zenith Paper)'));
    box.appendChild(el('p', 'tr-note', 'Replays a made-up MES day. One hand-written bracket goes in after the first 5-minute close of the New York window; Zenith Paper fills it, the trade manager moves the stop, and every step is written to a hash-chained audit log. No broker, no real money.'));
    const row = el('div', 'tr-row');
    row.style.marginTop = '10px';
    const seed = el('input', 'tr-input');
    seed.type = 'number'; seed.min = '1'; seed.value = '42'; seed.setAttribute('aria-label', 'Seed');
    const dateIn = el('input', 'tr-input');
    dateIn.type = 'text'; dateIn.value = '2026-12-01'; dateIn.style.width = '100px'; dateIn.setAttribute('aria-label', 'Trade date');
    const btn = el('button', 'tr-btn', 'Run demo replay');
    btn.type = 'button';
    row.append(el('span', 'tr-label', 'Date'), dateIn, el('span', 'tr-label', 'Seed'), seed, btn);
    const out = el('div');
    box.append(row, out);
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      out.replaceChildren(el('p', 'tr-note', 'Running…'));
      const res = await call('trader.replay.demo', {
        source: { kind: 'synthetic', date: dateIn.value.trim(), seed: Math.max(1, Number(seed.value) || 1) },
      });
      btn.disabled = false;
      out.replaceChildren();
      if (!res.ok) { out.appendChild(errorLine(res.error)); return; }
      const sm = res.result?.summary || {};
      const plan = res.result?.plan || {};
      out.appendChild(table(['Item', 'Value'], [
        ['Day', sm.label],
        ['Entry planned', plan.entryAtBerlin ? `${plan.entryAtBerlin} · ${plan.side} · stop ${plan.stopTicks} / target ${plan.targetTicks} ticks` : '—'],
        ['Time exit', plan.timeExitAtBerlin || '—'],
        ['Trades replayed', `${sm.trades_processed ?? 0} of ${sm.trades_total ?? 0}`],
        ['Bars built', Object.entries(sm.bars || {}).map(([k, v]) => `${k}: ${v}`).join(' · ')],
        ['Orders / fills', `${sm.orders ?? 0} / ${sm.fills ?? 0}`],
        ['Position at end', sm.position ?? 0],
        ['Realized', `${sm.realized_ticks ?? 0} ticks · ${money(sm.realized_cents)}`],
        ['Fees (estimate)', money(sm.fees_cents)],
        ['Net', money(sm.net_cents)],
        ['Trading state', sm.state],
        ['Alarms', (sm.alarms || []).length ? sm.alarms.join('; ') : 'none'],
        ['Denials', (sm.denials || []).length ? sm.denials.join('; ') : 'none'],
        ['Audit lines', sm.audit_lines ?? 0],
        ['Audit last hash', el('span', 'tr-mono', sm.audit_last_hash || '')],
        ['Audit file', el('span', 'tr-mono', sm.audit_path || '(memory only)')],
      ]));
      if (sm.audit_path) {
        const v = await call('trader.audit.verify', { path: sm.audit_path });
        const ok = v.ok && v.result?.ok;
        out.appendChild(el('p', 'tr-note', ok
          ? `Audit chain checked: ${v.result.lines} lines, every hash matches.`
          : `Audit check failed: ${v.ok ? (v.result?.reason || `line ${v.result?.first_bad_line}`) : v.error}`));
      }
    });
  }

  function build() {
    if (built) return;
    built = true;
    injectStyle();
    const left = el('div', 'tr-scroll');
    left.appendChild(el('h2', 'tr-title', 'Desk'));
    left.appendChild(el('p', 'tr-sub', 'Paper only. Live trading is not built.'));
    const statusBox = el('div');
    const refresh = el('button', 'tr-btn', 'Refresh');
    refresh.type = 'button';
    refresh.addEventListener('click', () => renderStatus(statusBox));
    left.append(statusBox, refresh);
    leftPane.replaceChildren(left);

    const mid = el('div', 'tr-scroll');
    mid.appendChild(el('h2', 'tr-title', 'Trader'));
    mid.appendChild(el('p', 'tr-sub', 'Engine phase 1: market data files, bars, Zenith Paper broker, order management, replay.'));
    const winBox = el('section', 'tr-section');
    const demoBox = el('section', 'tr-section');
    mid.append(winBox, demoBox);
    midPane.replaceChildren(mid);

    renderStatus(statusBox);
    renderWindows(winBox);
    renderDemo(demoBox);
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
