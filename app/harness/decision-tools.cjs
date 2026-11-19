'use strict';

// decision_ask: hand one bounded judgement to the decision model (TypeSafe Jev) instead of spending a
// whole model turn reasoning it out. Jev returns typed answers with probabilities — a Noul (P(true)), a
// Choice among options, a Score on levels — so there is nothing to parse and no generation to wait for.
// Working rules follow TypeSafe's own skill (app/harness/skills/typesafe-ai.md): one judgement per
// question, concrete observable wording, decisions in the caller's code, thresholds around 0.7 / 0.3.

const decision = require('../decision.cjs');

const Q = {
  type: 'object',
  properties: {
    name: { type: 'string', description: 'Short snake_case id for the answer key.' },
    type: { type: 'string', enum: ['noul', 'choice', 'score'], description: 'noul (P(true)), choice (one option), score (ordered level).' },
    instructions: { type: 'string', description: 'One concrete at-a-glance judgement (no preamble, no "and"/"or" conditions).' },
    options: { type: 'array', items: { type: 'string' }, description: 'choice only: 2-255 option names.' },
    descriptions: { type: 'object', description: 'choice only: optional option -> meaning map.' },
    levels: { type: 'array', items: { type: 'string' }, description: 'score only: 2-10 standalone level descriptions, lowest first.' },
    criteria: { type: 'object', description: 'noul only: optional {"true": "...", "false": "..."}.' },
  },
  required: ['name', 'type', 'instructions'],
  additionalProperties: false,
};

const defs = [{
  name: 'decision_ask',
  description: 'Ask TypeSafe Jev fast typed questions (~0.1-0.5s) for repeated/batched bounded judgements (classify, route, gate, score, yes/no). Ask judgements, not decisions; 1 judgement/question; noul >0.7 yes, <0.3 no. Not for system questions, health checks, or trivial single checks; writes no text.',
  parameters: {
    type: 'object',
    properties: {
      state: { type: 'string', description: 'Relevant text/record with named fields (omit unneeded prose).' },
      questions: { type: 'array', items: Q, description: '1-32 questions evaluated together against state.' },
    },
    required: ['state', 'questions'],
    additionalProperties: false,
  },
}];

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

const grant = [{
  name: 'decision_grant',
  description: 'Grant or revoke decision_ask for an agent (effective next step). Give for repeated bounded judgements; omit for pure building/writing/single checks.',
  parameters: {
    type: 'object',
    properties: {
      agent: { type: 'string', description: 'Agent id (e.g. "m2", "m1.w1") or exact name.' },
      use: { type: 'boolean', description: 'true grants decision_ask; false revokes.' },
    },
    required: ['agent', 'use'],
    additionalProperties: false,
  },
}];

module.exports = { defs, grant, call, enabled: () => decision.available() };
