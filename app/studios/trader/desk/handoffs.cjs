'use strict';
// Agent handoff Markdown (.md) store for the Trader desk.
// Every agent can write/read .md files directly (md_write / md_read) and code also renders
// every shipped artifact into a clean .md handoff so agents and the user always have fast,
// human-readable handoff documents in userData/trader-desk/handoffs/<YYYY-MM-DD>/.

const fs = require('node:fs');
const path = require('node:path');

const MAX_FILES = 120;
const MAX_CONTENT = 24000;

function sanitizeFilename(name) {
  let base = String(name || 'handoff').trim().toLowerCase();
  base = base.replace(/\\/g, '/').split('/').pop() || 'handoff';
  base = base.replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!base) base = 'handoff';
  if (!base.endsWith('.md')) base += '.md';
  return base.slice(0, 80);
}

function summarizeMd(md) {
  const lines = String(md || '').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && !l.startsWith('---') && !l.startsWith('>'));
  return (lines[0] || '').replace(/[*_`]/g, '').slice(0, 140);
}

function extractTitle(md, fallback) {
  const m = /^#\s+(.+)$/m.exec(String(md || ''));
  return (m ? m[1].trim() : fallback || 'Handoff').slice(0, 100);
}

function createHandoffs({ dir = null, now = Date.now, onChange = () => {} } = {}) {
  const items = new Map(); // id -> meta + content
  let loaded = false;

  const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
  const dayDir = (day) => (dir ? path.join(dir, day) : null);

  function loadRecent() {
    if (loaded || !dir) { loaded = true; return; }
    loaded = true;
    try {
      if (!fs.existsSync(dir)) return;
      const days = fs.readdirSync(dir).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().slice(-3);
      for (const day of days) {
        const sub = path.join(dir, day);
        let files = [];
        try { files = fs.readdirSync(sub).filter((f) => f.endsWith('.md')).sort(); } catch (e) { continue; }
        for (const f of files) {
          const full = path.join(sub, f);
          try {
            const stat = fs.statSync(full);
            const content = fs.readFileSync(full, 'utf8');
            const id = `${day}/${f}`;
            const meta = parseFrontmatter(content);
            items.set(id, {
              id,
              day,
              filename: f,
              title: meta.title || extractTitle(content, f.replace(/\.md$/, '')),
              agent: meta.agent || 'desk',
              agentName: meta.agentName || 'Desk',
              to: meta.to || '',
              kind: meta.kind || 'handoff',
              createdAt: meta.createdAt || stat.mtime.toISOString(),
              updatedAt: stat.mtime.toISOString(),
              size: Buffer.byteLength(content, 'utf8'),
              summary: summarizeMd(stripFrontmatter(content)),
              content,
            });
          } catch (e) {}
        }
      }
    } catch (e) {}
  }

  function parseFrontmatter(md) {
    const m = /^<!--\s*meta:(\{[^\n]+\})\s*-->\n?/.exec(String(md || ''));
    if (!m) return {};
    try { return JSON.parse(m[1]); } catch (e) { return {}; }
  }

  function stripFrontmatter(md) {
    return String(md || '').replace(/^<!--\s*meta:\{[^\n]+\}\s*-->\n?/, '');
  }

  function write({ filename, title, agent = 'desk', agentName = 'Desk', to = '', kind = 'handoff', content }) {
    loadRecent();
    const ts = new Date(now()).toISOString();
    const day = dayOf(now());
    const safeName = sanitizeFilename(filename || `${agent}-${kind}.md`);
    const id = `${day}/${safeName}`;
    const body = stripFrontmatter(String(content || '')).slice(0, MAX_CONTENT).trim();
    const resolvedTitle = String(title || extractTitle(body, safeName.replace(/\.md$/, ''))).slice(0, 100);
    const meta = { title: resolvedTitle, agent, agentName, to, kind, createdAt: items.get(id)?.createdAt || ts };
    const fullContent = `<!-- meta:${JSON.stringify(meta)} -->\n${body}\n`;

    if (dir) {
      try {
        const sub = dayDir(day);
        fs.mkdirSync(sub, { recursive: true });
        fs.writeFileSync(path.join(sub, safeName), fullContent, 'utf8');
      } catch (e) {}
    }

    const rec = {
      id,
      day,
      filename: safeName,
      title: resolvedTitle,
      agent,
      agentName,
      to,
      kind,
      createdAt: meta.createdAt,
      updatedAt: ts,
      size: Buffer.byteLength(body, 'utf8'),
      summary: summarizeMd(body),
      content: body,
    };
    items.set(id, rec);

    // Cap in-memory cache
    if (items.size > MAX_FILES) {
      const oldest = [...items.values()].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
      while (items.size > MAX_FILES && oldest.length) items.delete(oldest.shift().id);
    }

    try { onChange(metaView(rec)); } catch (e) {}
    return metaView(rec);
  }

  function metaView(rec) {
    return {
      id: rec.id,
      day: rec.day,
      filename: rec.filename,
      title: rec.title,
      agent: rec.agent,
      agentName: rec.agentName,
      to: rec.to,
      kind: rec.kind,
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
      size: rec.size,
      summary: rec.summary,
    };
  }

  function list(limit = 60) {
    loadRecent();
    return [...items.values()]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, Math.min(MAX_FILES, Math.max(1, Number(limit) || 60)))
      .map(metaView);
  }

  function read(idOrName) {
    loadRecent();
    const key = String(idOrName || '').trim();
    if (!key) return null;
    if (items.has(key)) {
      const r = items.get(key);
      return { ...metaView(r), content: stripFrontmatter(r.content) };
    }
    const safe = sanitizeFilename(key);
    const match = [...items.values()]
      .filter((x) => x.filename === safe || x.id.endsWith('/' + safe))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    if (!match) return null;
    return { ...metaView(match), content: stripFrontmatter(match.content) };
  }

  function clear() {
    items.clear();
  }

  return { write, list, read, clear };
}

// Render structured artifacts into clean, scannable Markdown handoffs.
function renderArtifactMd(type, authorName, data) {
  const d = data || {};
  const lines = [];
  if (type === 'NewsBrief') {
    lines.push(`# News Brief — Risk: ${String(d.risk_level || 'unknown').toUpperCase()}`);
    lines.push('');
    lines.push(`**Author:** ${authorName}`);
    if (Array.isArray(d.events) && d.events.length) {
      lines.push('', '## Key Events & Headlines');
      for (const ev of d.events) lines.push(`- **${ev.time || 'Now'}** (Tier ${ev.tier || 'other'}): ${ev.note || ''}`);
    } else {
      lines.push('', 'No high-impact calendar events or major risk headlines.');
    }
    if (Array.isArray(d.extra_blackouts) && d.extra_blackouts.length) {
      lines.push('', '## Blackouts');
      for (const b of d.extra_blackouts) lines.push(`- ${b.from} → ${b.to}: ${b.reason}`);
    }
    return { filename: '01-news-brief.md', title: `News Brief (${d.risk_level || 'low'})`, to: 'Desk Lead', content: lines.join('\n') };
  }
  if (type === 'ChartAnalysis') {
    const inst = d.instrument || 'Market';
    const slug = inst.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    lines.push(`# Chart Analysis — ${inst}`);
    lines.push('');
    lines.push(`**Author:** ${authorName}`);
    if (d.note) lines.push('', d.note);
    if (Array.isArray(d.scenarios) && d.scenarios.length) {
      lines.push('', '## Ranked Scenarios');
      for (const s of d.scenarios) {
        const pct = Math.round((Number(s.prob) || 0) * 100);
        lines.push(`- **#${s.rank} ${String(s.kind || '').toUpperCase()}** (${pct}%)${s.trigger_zone ? ` · Trigger \`${s.trigger_zone}\`` : ''} · Invalidation: ${s.invalidation || '—'}`);
      }
    }
    if (Array.isArray(d.zones) && d.zones.length) {
      const kept = d.zones.filter((z) => z.keep);
      lines.push('', `## Zones (${kept.length}/${d.zones.length} kept)`);
      for (const z of kept) lines.push(`- \`${z.id}\` (Q${z.quality}/5): ${z.note || 'Kept'}`);
    }
    return { filename: `02-chart-${slug}.md`, title: `Chart Analysis · ${inst}`, to: 'Desk Lead', content: lines.join('\n') };
  }
  if (type === 'SessionPlan') {
    const hasSteering = Array.isArray(d.steering) && d.steering.length > 0;
    lines.push(hasSteering ? '# Steering Playbook' : '# Trade Plan');
    lines.push('');
    lines.push(`**Author:** ${authorName}`);
    lines.push(`**Instruments:** ${(d.instruments || []).join(', ') || 'None'}`);
    if (d.notes) lines.push('', '## Steering Thesis', d.notes);
    if (hasSteering) {
      lines.push('', '## JEV Execution Parameters');
      for (const st of d.steering) {
        const parts = [`**${st.instrument}** (${String(st.dir || 'long').toUpperCase()} · ${st.posture})`];
        if (st.support) parts.push(`Support ${st.support}`);
        if (st.avoid_above) parts.push(`Wall ${st.avoid_above}`);
        if (st.stop_atr_mult) parts.push(`Stop ${st.stop_atr_mult}x ATR`);
        if (st.target_rr) parts.push(`Target ${st.target_rr}R`);
        lines.push(`- ${parts.join(' | ')}${st.note ? ` — ${st.note}` : ''}`);
      }
    }
    if (d.trade_proposal) {
      const tp = d.trade_proposal;
      lines.push('', '## Immediate Trade Proposal');
      lines.push(`- **Instrument:** ${tp.instrument} (${String(tp.dir || '').toUpperCase()})`);
      lines.push(`- **Entry:** ${tp.entry} | **Stop:** ${tp.stop} | **Target:** ${tp.target}`);
      if (tp.reason) lines.push(`- **Reason:** ${tp.reason}`);
    }
    if (Array.isArray(d.scenarios) && d.scenarios.length) {
      lines.push('', '## Active Scenarios');
      for (const s of d.scenarios) lines.push(`- ${s.instrument} · Scenario #${s.rank}`);
    }
    return {
      filename: hasSteering ? '03-steering-playbook.md' : '03-trade-plan.md',
      title: hasSteering ? `Steering Playbook · ${(d.instruments || []).join(', ')}` : (d.trade_proposal ? `Trade Plan · ${d.trade_proposal.instrument} ${d.trade_proposal.dir}` : 'Trade Plan'),
      to: 'JEV Decision Engine',
      content: lines.join('\n'),
    };
  }
  if (type === 'SignalReview') {
    const verdict = String(d.verdict || 'skip').toUpperCase();
    lines.push(`# Signal Review — ${verdict}`);
    lines.push('');
    lines.push(`**Author:** ${authorName} | **Confidence:** ${Math.round((Number(d.confidence) || 0) * 100)}%`);
    if (d.why) lines.push('', '## Decision', d.why);
    if (d.bear_case) lines.push('', '## Bear Case', d.bear_case);
    if (d.cross_check) lines.push('', '## Cross-Check', d.cross_check);
    if (d.checklist && typeof d.checklist === 'object') {
      lines.push('', '## Checklist');
      for (const [k, v] of Object.entries(d.checklist)) lines.push(`- [${v ? 'x' : ' '}] ${k}`);
    }
    return { filename: '04-signal-review.md', title: `Signal Review · ${verdict}`, to: 'Execution Engine', content: lines.join('\n') };
  }
  if (type === 'TradeUpdate') {
    const status = String(d.status || '').toUpperCase();
    lines.push(`# Trade ${status} — ${d.instrument || ''} ${String(d.dir || '').toUpperCase()}`);
    lines.push('');
    lines.push(`- **Entry:** ${d.entry} | **Stop:** ${d.stop} | **Target:** ${d.target}`);
    if (d.exit != null) lines.push(`- **Exit:** ${d.exit} (${d.exit_reason || 'closed'}) | **Result:** ${d.result_r != null ? `${d.result_r}R` : '—'}`);
    if (d.mode) lines.push(`- **Mode:** ${d.mode}`);
    if (d.reason) lines.push(`- **Thesis:** ${d.reason}`);
    return { filename: `05-trade-${String(d.instrument || 'order').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`, title: `Trade ${status} · ${d.instrument || ''}`, to: 'Journal Reviewer', content: lines.join('\n') };
  }
  if (type === 'JournalEntry') {
    lines.push(`# Journal Review — ${d.window || 'Session'}`);
    lines.push('');
    lines.push(`**Author:** ${authorName} | **Compliance:** ${d.compliance || 'ok'}`);
    if (d.notes) lines.push('', d.notes);
    if (Array.isArray(d.taken) && d.taken.length) {
      lines.push('', '## Taken');
      for (const t of d.taken) lines.push(`- \`${t.ref}\`: ${t.outcome}`);
    }
    if (Array.isArray(d.skipped) && d.skipped.length) {
      lines.push('', '## Skipped');
      for (const s of d.skipped) lines.push(`- \`${s.ref}\`: ${s.why}`);
    }
    return { filename: '06-journal.md', title: `Journal · ${d.window || 'Session'}`, to: 'User', content: lines.join('\n') };
  }
  return {
    filename: `${String(type || 'handoff').toLowerCase()}.md`,
    title: String(type || 'Handoff'),
    to: 'Desk',
    content: `# ${type}\n\n**Author:** ${authorName}\n\n\`\`\`json\n${JSON.stringify(d, null, 2).slice(0, 4000)}\n\`\`\``,
  };
}

module.exports = { createHandoffs, renderArtifactMd, sanitizeFilename };
