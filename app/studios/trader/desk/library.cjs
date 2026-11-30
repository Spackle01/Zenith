'use strict';
// Each desk agent's skills, as planned in Trading/agents/<n>-<agent>.md. Its tools are in roster.cjs (`tools`) and
// desk/tools.cjs; every tool the plan named is built, so `planned` is empty.
// The skill texts live in ../skills/<id>.md (desk/skills.cjs reads them).
//   skills  { id, need }   need: 'all' = required for every job; [jobId, …] = required for those jobs; null = open when needed
//                          A required skill must be read (skill_read) during the order before desk_ship takes
//                          work that adds risk; the safe answer always ships.
//   planned { name, kind, does }   kind: look | act; tools that are designed but not built yet (none now)

const S = (id, need = null) => ({ id, need });

const LIBRARY = {
  chart: {
    skills: [
      S('derneff-zones', 'all'),
      S('derneff-indicators', 'all'),
      S('chart-reading', 'all'),
      S('scenario-ranking', 'all'),
      S('market-regime'),
      S('smc-structure'),
    ],
  },
  news: {
    skills: [
      S('news-effects', 'all'),
      S('event-tiers', ['prep']),
      S('calendar-normalise', ['prep']),
      S('headline-triage', ['watch']),
      S('market-news'),
    ],
  },
  lead: {
    skills: [
      S('derneff-rules', 'all'),
      S('plan-merge', ['plan']),
      S('circuit-breaker-awareness', ['plan']),
      S('exit-discipline', ['exit']),
      S('market-posture'),
    ],
  },
  reviewer: {
    skills: [
      S('derneff-entry', 'all'),
      S('review-checklist', 'all'),
      S('bear-case', 'all'),
      S('pass-block-format', 'all'),
      S('derneff-indicators'),
      S('entry-timing'),
      S('market-regime'),
    ],
  },
  journal: {
    skills: [
      S('derneff-review', 'all'),
      S('trade-lifecycle', 'all'),
      S('reality-check', 'all'),
      S('postmortem', ['evaluation']),
      S('process-coach'),
      S('weekly-digest', ['evaluation']),
      S('backtest-honesty', ['evaluation']),
      S('replay-odds'),
    ],
  },
};

const libraryOf = (id) => ({ skills: [], planned: [], ...(LIBRARY[String(id || '')] || {}) });

// The skills an agent must read before shipping work for one job. Without a job: every job's required skills.
function requiredFor(agentId, jobId) {
  return libraryOf(agentId).skills
    .filter((s) => s.need === 'all' || (Array.isArray(s.need) && (jobId ? s.need.includes(jobId) : true)))
    .map((s) => s.id);
}

module.exports = { LIBRARY, libraryOf, requiredFor };
