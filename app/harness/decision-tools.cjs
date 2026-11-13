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
    name: { type: 'string', description: 'Short snake_case id for the question; the answer comes back under it.' },
    type: { type: 'string', enum: ['noul', 'choice', 'score'], description: 'noul = probability that a statement is true; choice = one option from a list; score = one level of an ordered rubric.' },
    instructions: { type: 'string', description: 'One judgement, worded concretely, that a person could make at a glance ("Is a SQL query built by string concatenation here?"). No preamble, no "and"/"or" between two conditions, no "what should I do".' },
    options: { type: 'array', items: { type: 'string' }, description: 'choice only: 2-255 descriptive option names (refund_request, shipping_delay, not A, option_1).' },
    descriptions: { type: 'object', description: 'choice only: optional map from option name to what that option covers, used where two options are easy to confuse.' },
    levels: { type: 'array', items: { type: 'string' }, description: 'score only: 2-10 levels, lowest first, each described as a situation that stands alone ("Broken feature, workaround exists"), not as a number or degree.' },
    criteria: { type: 'object', description: 'noul only: optional {"true": "what counts as yes", "false": "what counts as no"}, both concrete situations.' },
  },
  required: ['name', 'type', 'instructions'],
  additionalProperties: false,
};

const defs = [{
  name: 'decision_ask',
  description: 'Ask a fast decision model (TypeSafe Jev) typed questions about one piece of text and get answers with probabilities back in roughly 0.1-0.5 s. Use it for bounded judgements that repeat or come in a batch (classify, route, gate, score, yes/no) instead of reasoning each one out in a turn. Ask for judgements, not decisions: "Is a refund asked for?", not "Should I refund?". Put the rule in your own code, one question per judgement, and read a Noul above 0.7 as yes, below 0.3 as no, the band as unsettled. Not for answering a question about the system, testing that it works, or a single judgement you can make yourself. It writes no text, so it cannot summarize, explain or produce code.',
  parameters: {
    type: 'object',
    properties: {
      state: { type: 'string', description: 'The text, record or page content the questions are about, as a person deciding would see it. Named fields beat a wall of prose; leave out anything none of the questions need.' },
      questions: { type: 'array', items: Q, description: '1-32 questions, all evaluated in one call against the same state. Bundle every question the same state can answer, including ones you may ignore.' },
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
  description: 'Give one of your agents the decision model (decision_ask) or take it away. Give it to agents whose piece is many small bounded judgements: sorting, routing, classifying, triage, checking a list against rules, yes/no gates. Leave it out where every step is writing, building or exploring, and for agents that would only use it once. The grant applies from the agent\'s next step.',
  parameters: {
    type: 'object',
    properties: {
      agent: { type: 'string', description: 'The id (e.g. "m2" or "m1.w1") or exact name of one of your agents.' },
      use: { type: 'boolean', description: 'true gives it decision_ask, false takes it away.' },
    },
    required: ['agent', 'use'],
    additionalProperties: false,
  },
}];

module.exports = { defs, grant, call, enabled: () => decision.available() };
