'use strict';

// decision_ask: hand one bounded judgement to the decision model (TypeSafe Jev) instead of spending a
// whole model turn reasoning it out. Jev returns typed answers with probabilities — a Noul (P(true)), a
// Choice among options, a Score on levels — so there is nothing to parse and no generation to wait for.
// Working rules follow TypeSafe's own skill (app/harness/skills/typesafe-ai.md): one judgement per
// question, concrete observable wording, decisions in the caller's code, thresholds around 0.7 / 0.3.

const decision = require('../decision.cjs');
const rust = require('../rust-bridge.cjs');
const defs = rust.callSync('tools.defs.get', { group: 'decision' });
const grant = rust.callSync('tools.defs.get', { group: 'decision_grant' });

const pct = (p) => (Math.round(Number(p) * 1000) / 10) + '%';

function line(name, a) {
  if (!a || typeof a !== 'object') return name + ' = (no answer)';
  if (a.type === 'noul' || typeof a.noul === 'number') return name + ' = ' + pct(a.noul);
  if (a.type === 'choice' || typeof a.choice === 'string') {
    const p = a.probabilities && typeof a.probabilities[a.choice] === 'number' ? ' (p ' + pct(a.probabilities[a.choice]) + ')' : '';
    return name + ' = ' + a.choice + p;
  }
  if (a.type === 'score' || typeof a.score === 'number') {
    const top = a.legend && typeof a.legend === 'object' ? Object.keys(a.legend).length - 1 : null;
    return name + ' = ' + (Math.round(Number(a.score) * 100) / 100) + (top ? ' / ' + top : '');
  }
  return name + ' = ' + JSON.stringify(a).slice(0, 200);
}

async function call(name, args) {
  if (name !== 'decision_ask') return { error: 'Unknown tool.' };
  const r = await decision.ask({ state: args && args.state, questions: args && args.questions });
  if (!r.ok) return { error: r.error || 'The decision model failed.' };
  const lines = Object.entries(r.answers).map(([k, a]) => line(k, a));
  return lines.join('\n') + '\n[' + (r.model || 'decision model') + ', ' + r.ms + ' ms]';
}

module.exports = { defs, grant, call, enabled: () => decision.available() };
