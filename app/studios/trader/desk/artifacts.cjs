'use strict';
// What the agents ship to each other. One JSON Schema per artifact type: the same object is the `data` schema in the
// agent's desk_ship tool and what `check()` validates against, so the model sees exactly the rules code enforces.
// Small on purpose (Trading/plan/03 §6.1, §7a). Free text is short and capped.

const str = (max, extra) => ({ type: 'string', maxLength: max, ...extra });
const num = (min, max) => ({ type: 'number', minimum: min, maximum: max });
const int = (min, max) => ({ type: 'integer', minimum: min, maximum: max });
const list = (items, max) => ({ type: 'array', items, maxItems: max });
const obj = (properties, required) => ({ type: 'object', properties, required: required || Object.keys(properties), additionalProperties: false });
const oneOf = (...values) => ({ type: 'string', enum: values });
const ID = str(40);

const SCHEMAS = {
  ChartAnalysis: obj({
    instrument: str(16),
    zones: list(obj({ id: ID, quality: int(1, 5), keep: { type: 'boolean' }, note: str(160) }, ['id', 'quality', 'keep']), 20),
    scenarios: list(obj({ rank: int(1, 3), kind: oneOf('up', 'down', 'sideways'), prob: num(0, 1), trigger_zone: ID, invalidation: str(120) }, ['rank', 'kind', 'prob', 'invalidation']), 3),
    zone_suggestion: str(200),
    note: str(300),
  }, ['instrument', 'zones', 'scenarios']),
  NewsBrief: obj({
    events: list(obj({ time: str(20), tier: oneOf('1', '2', 'other'), note: str(160) }), 20),
    extra_blackouts: list(obj({ from: str(20), to: str(20), reason: str(120) }), 10),
    risk_level: oneOf('low', 'medium', 'high'),
  }),
  NewsFlag: obj({
    headline_id: ID,
    instruments: list(str(16), 6),
    action: oneOf('none', 'blackout', 'alarm'),
    reason: str(200),
  }),
  SessionPlan: obj({
    instruments: list(str(16), 6),
    scenarios: list(obj({ instrument: str(16), rank: int(1, 3) }), 9),
    watch_zones: list(obj({ instrument: str(16), id: ID }), 20),
    blackouts: list(obj({ from: str(20), to: str(20), reason: str(120) }), 10),
    notes: str(400),
  }, ['instruments', 'scenarios', 'notes']),
  ExitRequest: obj({
    position_id: ID,
    action: oneOf('hold', 'tighten', 'close'),
    reason: str(200),
  }),
  SignalReview: obj({
    candidate_id: ID,
    verdict: oneOf('take', 'skip'),
    confidence: num(0, 1),
    checklist: obj({
      zone_clean: { type: 'boolean' }, candle2_strong: { type: 'boolean' }, htf_agrees: { type: 'boolean' }, no_conflict: { type: 'boolean' },
      news_clear: { type: 'boolean' }, not_sideways: { type: 'boolean' }, rr_ok: { type: 'boolean' }, in_plan: { type: 'boolean' },
    }),
    bear_case: str(400),
    cross_check: str(200),
    cited_ids: list(ID, 12),
    why: str(300),
  }),
  JournalEntry: obj({
    window: str(40),
    taken: list(obj({ ref: ID, outcome: str(120) }), 10),
    skipped: list(obj({ ref: ID, why: str(160) }), 30),
    compliance: oneOf('ok', 'breach', 'unclear'),
    notes: str(800),
    questions: list(str(240), 5),
  }, ['window', 'taken', 'skipped', 'compliance', 'notes']),
  // Journal Reviewer, nightly, weekly and monthly: the words around the numbers code computed (PeriodEnd).
  PeriodDigest: obj({
    period: oneOf('day', 'week', 'month'),
    range: str(40),
    baselines: str(500),
    notes: str(1500),
    skipped: list(obj({ ref: ID, note: str(200) }), 30),
    questions: list(str(240), 5),
  }, ['period', 'range', 'baselines', 'notes']),
  // Agent to agent: a request and its answer. Every agent can use these within its `asks` list.
  Request: obj({ to: ID, question: str(400), about: ID }, ['to', 'question']),
  Reply: obj({ request_id: ID, answer: str(600) }),
};

// Validates `value` against the subset of JSON Schema used above. Returns a list of problems, empty when fine.
function validate(schema, value, at = 'data') {
  const out = [];
  const t = schema.type;
  if (t === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return [`${at} must be an object`];
    for (const k of schema.required || []) if (value[k] === undefined) out.push(`${at}.${k} is missing`);
    for (const [k, v] of Object.entries(value)) {
      const sub = schema.properties[k];
      if (!sub) { if (schema.additionalProperties === false) out.push(`${at}.${k} is not a known field`); continue; }
      out.push(...validate(sub, v, `${at}.${k}`));
    }
  } else if (t === 'array') {
    if (!Array.isArray(value)) return [`${at} must be a list`];
    if (schema.maxItems !== undefined && value.length > schema.maxItems) out.push(`${at} has more than ${schema.maxItems} items`);
    value.slice(0, 50).forEach((v, i) => out.push(...validate(schema.items, v, `${at}[${i}]`)));
  } else if (t === 'string') {
    if (typeof value !== 'string') return [`${at} must be text`];
    if (schema.enum && !schema.enum.includes(value)) out.push(`${at} must be one of ${schema.enum.join(', ')}`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) out.push(`${at} is longer than ${schema.maxLength} characters`);
  } else if (t === 'number' || t === 'integer') {
    if (typeof value !== 'number' || !Number.isFinite(value) || (t === 'integer' && !Number.isInteger(value))) return [`${at} must be ${t === 'integer' ? 'a whole number' : 'a number'}`];
    if (schema.minimum !== undefined && value < schema.minimum) out.push(`${at} must be at least ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) out.push(`${at} must be at most ${schema.maximum}`);
  } else if (t === 'boolean') {
    if (typeof value !== 'boolean') out.push(`${at} must be true or false`);
  }
  return out;
}

// Rules a schema cannot express. `bus` is the Desk Bus, so a check can look at what was shipped before.
// "Models judge, code enforces": these keep an artifact inside what the plan allows.
const RULES = {
  ChartAnalysis(d) {
    const sum = d.scenarios.reduce((s, x) => s + x.prob, 0);
    const ranks = d.scenarios.map((x) => x.rank);
    return [
      sum > 1.001 ? 'scenario probabilities add up to more than 1' : null,
      new Set(ranks).size !== ranks.length ? 'two scenarios share a rank' : null,
    ];
  },
  SessionPlan(d, bus) {
    const out = [];
    for (const s of d.scenarios) {
      const a = bus.latest('ChartAnalysis', (e) => e.data.instrument === s.instrument);
      if (!a) { out.push(`no ChartAnalysis for ${s.instrument} yet`); continue; }
      if (!a.data.scenarios.some((x) => x.rank === s.rank)) out.push(`${s.instrument} has no scenario ranked ${s.rank} in the ChartAnalysis`);
    }
    for (const z of d.watch_zones || []) {
      const a = bus.latest('ChartAnalysis', (e) => e.data.instrument === z.instrument);
      const zone = a && a.data.zones.find((x) => x.id === z.id);
      if (!zone) out.push(`zone ${z.id} is not in the ${z.instrument} ChartAnalysis`);
      else if (!zone.keep) out.push(`zone ${z.id} was dropped by the Chart Analyst`);
    }
    for (const s of d.scenarios) if (!d.instruments.includes(s.instrument)) out.push(`scenario for ${s.instrument}, which is not in instruments`);
    return out;
  },
  // Fewer than 20 sessions is not evidence (strategy §12): no claim that the strategy works.
  PeriodDigest(d, bus) {
    const p = bus.latest('PeriodEnd', (e) => e.data.period === d.period);
    const text = `${d.baselines} ${d.notes}`;
    const claim = /\b(strategy|system|desk)\b[^.]{0,40}\b(works|is profitable|is proven|has an edge|beats the market)\b/i.test(text);
    return [p && p.data.sessions < 20 && claim ? `only ${p.data.sessions} session(s): do not claim the strategy works` : null];
  },
  SignalReview(d, bus) {
    const cand = bus.find(d.candidate_id) || bus.latest('SetupCandidate', (e) => e.data && e.data.id === d.candidate_id);
    if (!cand || cand.type !== 'SetupCandidate') return [`candidate ${d.candidate_id} is not on the bus`];
    if (d.verdict !== 'take') return [];
    const failed = Object.entries(d.checklist).filter(([, v]) => !v).map(([k]) => k);
    return [
      failed.length ? `a take needs every checklist item true (false: ${failed.join(', ')})` : null,
      !/^agree\b/i.test(d.cross_check) ? 'a take needs cross_check "agree"; a difference is a skip reason' : null,
      !d.cited_ids.length ? 'a take must cite the brief ids it relied on' : null,
    ];
  },
};

// Full check of one artifact before it goes on the bus. Returns problems (empty when it may ship).
// Free text (a string field with no fixed choices) that runs over its limit is cut to the limit instead of refused: a
// note that is too long is no reason to lose an answer that is otherwise right, least of all under a deadline. Returns
// a copy and the fields it cut. Everything else stays strict.
function trimText(schema, value, at = 'data', cut = []) {
  if (!schema || value === null || value === undefined) return { value, cut };
  if (schema.type === 'string' && typeof value === 'string' && !schema.enum && schema.maxLength !== undefined && value.length > schema.maxLength) {
    cut.push(at);
    return { value: value.slice(0, Math.max(0, schema.maxLength - 1)) + '…', cut };
  }
  if (schema.type === 'object' && value && typeof value === 'object' && !Array.isArray(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = schema.properties && schema.properties[k] ? trimText(schema.properties[k], v, `${at}.${k}`, cut).value : v;
    return { value: out, cut };
  }
  if (schema.type === 'array' && Array.isArray(value)) return { value: value.map((v, i) => trimText(schema.items, v, `${at}[${i}]`, cut).value), cut };
  return { value, cut };
}

function check(type, data, bus) {
  const schema = SCHEMAS[type];
  if (!schema) return [`unknown artifact type ${type}`];
  const problems = validate(schema, data);
  if (problems.length || !RULES[type]) return problems;
  return RULES[type](data, bus).filter(Boolean);
}

module.exports = { SCHEMAS, validate, check, trimText };
