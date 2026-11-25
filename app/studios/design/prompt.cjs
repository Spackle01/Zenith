'use strict';

// Design Studio System Prompt builder backed by Rust `zenith-studios::prompt`.

const shared = require('../shared.cjs');
const rust = require('../../rust-bridge.cjs');
const P = shared.prompts;

let _charter = null;
const DESIGNER_CHARTER = ''; // Kept exported cleanly via bundle if needed; see systemPrompt().

function systemPrompt(opts = {}, _team, ctx) {
  return rust.callSync('studios.prompt.build', {
    plan: Boolean(opts.plan),
    report: Boolean(opts.report),
    format: String(opts.format || ''),
    soloModel: String(opts.soloModel || ''),
    goal: Boolean(opts.goal),
    standing: P.standing(shared.userInstructions.get()),
    skillList: ctx && typeof ctx.skillList === 'function' ? ctx.skillList(opts.skillQuery) : '',
    soloText: P.SOLO,
    workText: P.WORK,
    baseText: P.BASE,
    planText: P.PLAN,
    reportText: P.REPORT_RUN,
    goalText: P.GOAL,
    environment: ctx && typeof ctx.environment === 'function' ? ctx.environment() : '',
    projectNotes: ctx && typeof ctx.projectNotes === 'function' ? ctx.projectNotes() : '',
  });
}

module.exports = { DESIGNER_CHARTER, systemPrompt };
