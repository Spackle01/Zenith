'use strict';

// Agent instructions served by Rust `zenith-harness::prompts`.

const rust = require('../rust-bridge.cjs');

let _bundle = null;
const B = () => (_bundle ||= rust.callSync('harness.prompts.bundle', {}));

const standing = (text) => rust.callSync('harness.prompts.standing', { text: String(text || '') });
const standingChanged = (text) => rust.callSync('harness.prompts.standing_changed', { text: String(text || '') });
const resumed = (reason, remembered, solo) => rust.callSync('harness.prompts.resumed', { reason: reason || '', remembered: Boolean(remembered), solo: Boolean(solo) });
const teamBack = (text) => rust.callSync('harness.prompts.team_back', { text: String(text || '') });
const teamLost = (text) => rust.callSync('harness.prompts.team_lost', { text: String(text || '') });
const hookStop = (reason) => rust.callSync('harness.prompts.hook_stop', { reason: String(reason || '') });
const goalRound = (objective, round, max) => rust.callSync('harness.prompts.goal_round', { objective: String(objective || ''), round: Number(round) || 1, max: Number(max) || 1 });
const talkWords = (text) => rust.callSync('harness.prompts.talk_words', { text: String(text == null ? '' : text) });
const brainTodo = (text) => rust.callSync('harness.prompts.brain_todo', { text: String(text || '') });
const rulesFor = (talk) => (talk ? B().rulesTalk : B().rules);

const brainOpen = (left) => 'Task list checkpoint: open items in the brain:\n' +
  left.slice(0, 12).map((i) => '- ' + i.id + ' ' + String(i.text).replace(/\s+/g, ' ').slice(0, 120) + ' (' + i.file + ')').join('\n') +
  '\nUse brain_task: done with result, block with reason, or drop if unnecessary. Do skipped work that remains necessary. Do not answer the user again.';

const talkOpen = (list) => 'Talk checkpoint: unanswered team questions in the brain:\n' +
  list.slice(0, 8).map((q) => '- [[' + q.name + ']] ' + q.from + ': ' + String(q.text).replace(/\s+/g, ' ').slice(0, 140)).join('\n') +
  '\nAnswer in each brain_talk thread (same topic; decide: true if others build on it), or say why you cannot. Do not answer the user again.';

const todoOpen = (left) => 'Zenith checklist checkpoint: your answer left these items open:\n' +
  left.slice(0, 12).map((t) => '- ' + t.content).join('\n') +
  '\nFinish and verify the work you can, then update todo_write. If an item needs the user or is blocked after diagnosis, leave it open and explain the specific blocker. Correct or supplement your previous answer with the actual outcome.';

const b = B();
module.exports = {
  HOOK_PROMPT: b.hookPrompt,
  HOOK_AGENT: b.hookAgent,
  REPORT_RUN: b.reportRun,
  teamBack,
  teamLost,
  hookStop,
  standing,
  standingChanged,
  resumed,
  SEE: b.see,
  BASE: b.base,
  WORK: b.work,
  PLAN: b.plan,
  GOAL: b.goal,
  PLUGINS: b.plugins,
  DECISION: b.decision,
  DECISION_GRANT: b.decisionGrant,
  TEAM: b.team,
  NEWS_MANAGER: b.newsManager,
  SOLO: b.solo,
  PARALLEL: b.parallel,
  REPORT: b.report,
  RULES: b.rules,
  RULES_TALK: b.rulesTalk,
  rulesFor,
  PORTION: b.portion,
  PLAN_JUDGE: b.planJudge,
  talkWords,
  COMPACT: b.compact,
  CHECKPOINT_PREFIX: b.checkpointPrefix,
  BRAIN_CHECKPOINT: b.brainCheckpoint,
  goalRound,
  brainTodo,
  brainOpen,
  talkOpen,
  todoOpen,
};
