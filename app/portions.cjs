'use strict';
const path = require('node:path'), rust = require('./rust-bridge.cjs'), MAX_ITEMS = 20000, MIN_PER = 1, MAX_PER = 40, DEFAULT_PER = 20;
const expand = async (root, patterns) => rust.callSync('tools.portions.expand', {
  root: path.resolve(String(root)),
  patterns: (Array.isArray(patterns) ? patterns : [patterns]).map((x) => String(x == null ? '' : x)),
});
const outputFor = (item, template) => rust.callSync('tools.portions.output_for', {
  item: String(item == null ? '' : item),
  template: String(template == null ? '' : template),
});
const checkTemplate = (template) => rust.callSync('tools.portions.check_template', { template: String(template == null ? '' : template), });
const status = (root, items, template) => rust.callSync('tools.portions.status', {
  root: path.resolve(String(root)),
  items: Array.isArray(items) ? items : [],
  template: String(template || ''),
});
const split = (list, per) => rust.callSync('tools.portions.split', {
  list: Array.isArray(list) ? list : [],
  per: Number(per) || DEFAULT_PER,
});
const clampPer = (v) => rust.callSync('tools.portions.clamp_per', { v: v == null || Number.isNaN(Number(v)) ? null : Number(v), });
const brief = ({ task, items, n, of, output, goal }) => rust.callSync('tools.portions.brief', {
  task: String(task == null ? '' : task),
  items: Array.isArray(items) ? items : [],
  n, of, output: String(output || ''), goal: String(goal || ''),
});
module.exports = { MAX_ITEMS, MIN_PER, MAX_PER, DEFAULT_PER, expand, outputFor, checkTemplate, status, split, clampPer, brief };
