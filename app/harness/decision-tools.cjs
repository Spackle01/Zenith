'use strict';
const decision = require('../decision.cjs'), rust = require('../rust-bridge.cjs');
const defs = rust.callSync('tools.defs.get', { group: 'decision' }), grant = rust.callSync('tools.defs.get', { group: 'decision_grant' }), pct = (p) => (Math.round(Number(p) * 1000) / 10) + '%';
function line(name, a) {
  if (!a || typeof a !== 'object') return name + ' = (no answer)'; if (a.type === 'noul' || typeof a.noul === 'number') return name + ' = ' + pct(a.noul);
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
