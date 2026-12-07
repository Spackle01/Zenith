'use strict';
const rust = require('../rust-bridge.cjs');
let _bundle = null;
const B = () => (_bundle ||= rust.callSync('harness.prompts.bundle', {})), b = B();
const standing = (text) => rust.callSync('harness.prompts.standing', { text: String(text || '') });
const standingChanged = (text) => rust.callSync('harness.prompts.standing_changed', { text: String(text || '') });
const resumed = (reason, remembered, solo) => rust.callSync('harness.prompts.resumed', { reason: reason || '', remembered: Boolean(remembered), solo: Boolean(solo) });
const teamBack = (text) => rust.callSync('harness.prompts.team_back', { text: String(text || '') }), teamLost = (text) => rust.callSync('harness.prompts.team_lost', { text: String(text || '') });
const hookStop = (reason) => rust.callSync('harness.prompts.hook_stop', { reason: String(reason || '') });
const goalRound = (objective, round, max) => rust.callSync('harness.prompts.goal_round', { objective: String(objective || ''), round: Number(round) || 1, max: Number(max) || 1 });
const talkWords = (text) => rust.callSync('harness.prompts.talk_words', { text: String(text == null ? '' : text) });
const brainTodo = (text) => rust.callSync('harness.prompts.brain_todo', { text: String(text || '') }), rulesFor = (talk) => (talk ? B().rulesTalk : B().rules);
const brainOpen = (left) => rust.callSync('harness.prompts.brain_open', { left: Array.isArray(left) ? left : [] });
const talkOpen = (list) => rust.callSync('harness.prompts.talk_open', { list: Array.isArray(list) ? list : [] });
const todoOpen = (left) => rust.callSync('harness.prompts.todo_open', { left: Array.isArray(left) ? left : [] });
module.exports = {
  HOOK_PROMPT: b.hookPrompt, HOOK_AGENT: b.hookAgent, REPORT_RUN: b.reportRun, SEE: b.see, BASE: b.base, WORK: b.work, PLAN: b.plan, GOAL: b.goal,
  PLUGINS: b.plugins, DECISION: b.decision, DECISION_GRANT: b.decisionGrant, SMART_CALL: b.smartCall, TEAM: b.team, SOLO: b.solo, PARALLEL: b.parallel,
  REPORT: b.report, RULES: b.rules, RULES_TALK: b.rulesTalk, PORTION: b.portion, PLAN_JUDGE: b.planJudge, COMPACT: b.compact,
  CHECKPOINT_PREFIX: b.checkpointPrefix, BRAIN_CHECKPOINT: b.brainCheckpoint,
  teamBack, teamLost, hookStop, standing, standingChanged, resumed, rulesFor, talkWords, goalRound, brainTodo, brainOpen, talkOpen, todoOpen,
};
