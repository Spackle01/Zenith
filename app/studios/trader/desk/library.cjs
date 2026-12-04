'use strict';
// Lean, Golden-Rules-aligned Markdown skill library for the 4-seat JEV-Native Trader Desk.
// All skills live as clean .md files in app/studios/trader/skills/.

const S = (id, need = null) => ({ id, need });

const LIBRARY = {
  jev: {
    skills: [
      S('golden-rules', 'all'),
      S('trend-execution', 'all'),
      S('exit-management', ['execute']),
      S('market-microstructure', ['triage']),
    ],
  },
  chart: {
    skills: [
      S('golden-rules', 'all'),
      S('derneff-volume-zones', 'all'),
      S('chart-reading', 'all'),
      S('market-regime'),
    ],
  },
  lead: {
    skills: [
      S('golden-rules', 'all'),
      S('steering-playbook', 'all'),
      S('exit-management', 'all'),
      S('market-microstructure'),
    ],
  },
  journal: {
    skills: [
      S('golden-rules', 'all'),
      S('trade-journaling', 'all'),
      S('reality-check', 'all'),
      S('postmortem', ['evaluation']),
    ],
  },
};

const libraryOf = (id) => ({ skills: [], planned: [], ...(LIBRARY[String(id || '')] || {}) });

function requiredFor(agentId, jobId) {
  return libraryOf(agentId).skills
    .filter((s) => s.need === 'all' || (Array.isArray(s.need) && (jobId ? s.need.includes(jobId) : true)))
    .map((s) => s.id);
}

module.exports = { LIBRARY, libraryOf, requiredFor };
