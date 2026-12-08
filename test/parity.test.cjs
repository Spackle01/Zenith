'use strict';
require('./tmpclean.cjs');                       // removes the temp folders this test makes when it ends

// Tests of what Zenith took from DeepSeek Harness 0.2 (docs/deepseek-harness.md), the parts that need the engine and so Electron:
//   A. a round of tool calls that only look runs together
//   B. a history that stays too large after trimming is summed up in a checkpoint
// Same set-up as harness.test.cjs: a scripted model on localhost, a temporary userData folder, nothing of the user's.

const { app } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-parity-'));
app.setPath('userData', path.join(tmp, 'userData'));
fs.mkdirSync(path.join(tmp, 'agents-home'), { recursive: true });
fs.writeFileSync(path.join(tmp, 'agents-home', 'AGENTS.md'), 'GLOBAL-RULE: answer briefly.\n');
process.env.ZENITH_AGENTS_HOME = path.join(tmp, 'agents-home');
process.env.ZENITH_PLAN_CHECK = '0';
process.env.ZENITH_GOAL_GATE = '0';         // these scripted leads write without a goal; the gate is tested in harness.test.cjs section A9
process.env.ZENITH_IDLE_MS = '2500';
process.env.ZENITH_RETRIES = '100,200,300';
app.on('window-all-closed', () => {});

let passed = 0, failed = 0;
const check = (name, ok, detail) => {
  if (ok) { passed++; console.log('  ok    ' + name); }
  else { failed++; console.log('  FAIL  ' + name + (detail ? '\n        ' + String(detail).replace(/\s+/g, ' ').slice(0, 800) : '')); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const c = (name, args) => ({ name, args });

app.whenReady().then(async () => {
  const { start } = require('./mock-provider.cjs');
  const mock = await start();
  const providers = require('../app/providers.cjs');
  providers.chatTarget = () => ({ url: mock.url, key: 'test' });
  const engine = require('../app/engine.cjs');
  const MODEL = { group: 'api', provider: 'mockA', id: 'm-1', name: 'm-1' };
  const run = (o) => engine.turn({ model: MODEL, sys: 'You are a test agent.', messages: [{ role: 'user', content: 'go' }], caller: 'test', session: 's' + Math.random().toString(36).slice(2, 7), signal: new AbortController().signal, tools: [{ name: 'x', description: 'x', parameters: { type: 'object', properties: {} } }], ...o });

  /* ---------- A. a round of calls that only look runs together ---------- */
  console.log('\nA. tool calls that only look run together');
  // Every fake tool takes `ms`, and notes when it started and ended, so that overlap is measured, not assumed.
  const trace = [];
  let live = 0, peak = 0;
  const fake = (name, args) => new Promise((resolve) => {
    const at = { name, args, start: Date.now() - t0, end: 0 };
    trace.push(at);
    peak = Math.max(peak, ++live);
    setTimeout(() => { live--; at.end = Date.now() - t0; resolve('result of ' + name + ' ' + (args.n === undefined ? '' : args.n)); }, args.ms || 120);
  });
  const looks = (name) => name === 'read' || name === 'grep';
  let t0 = Date.now();
  const reset = () => { trace.length = 0; live = 0; peak = 0; t0 = Date.now(); };

  // A: looking, looking, looking, a write, looking, looking
  mock.brain = (r) => r.step === 0
    ? { calls: [c('read', { n: 1 }), c('grep', { n: 2 }), c('read', { n: 3 }), c('write', { n: 4 }), c('read', { n: 5 }), c('grep', { n: 6 })] }
    : { text: 'done' };
  reset();
  await run({ callTool: fake, parallel: looks });
  const byN = (n) => trace.find((t) => t.args.n === n);
  check('the three reads before the write ran at the same time', byN(1).start < byN(2).end && byN(2).start < byN(1).end && byN(3).start < byN(1).end && peak === 3, JSON.stringify(trace));
  const lookSpan = Math.max(byN(1).end, byN(2).end, byN(3).end) - Math.min(byN(1).start, byN(2).start, byN(3).start);
  console.log('        three reads of 120 ms each were done within ' + lookSpan + ' ms (one after the other: 360 ms)');
  check('so three reads of 120 ms are done in less than 250 ms, not in 360', lookSpan < 250, lookSpan);
  check('the write waited for all of them and ran alone', byN(4).start >= Math.max(byN(1).end, byN(2).end, byN(3).end) && byN(4).end <= byN(5).start, JSON.stringify(trace));
  check('the two after the write started when it was done, together', byN(5).start >= byN(4).end && byN(6).start < byN(5).end, JSON.stringify(trace));
  const second = mock.log.filter((e) => e.step === 1).pop();
  const answers = second ? second.messages.filter((m) => m.role === 'tool').map((m) => m.content) : [];
  check('the results come back in the order the model wrote the calls', answers.join('|') === 'result of read 1|result of grep 2|result of read 3|result of write 4|result of read 5|result of grep 6', answers.join('|'));

  // without the predicate nothing overlaps: the old behaviour
  mock.reset();
  mock.brain = (r) => r.step === 0 ? { calls: [c('read', { n: 1 }), c('read', { n: 2 }), c('read', { n: 3 })] } : { text: 'done' };
  reset();
  await run({ callTool: fake });
  check('without a predicate the calls run one after the other', peak === 1, JSON.stringify(trace));

  // at most eight at once
  mock.reset();
  mock.brain = (r) => r.step === 0 ? { calls: Array.from({ length: 11 }, (_, n) => c('read', { n: n + 1 })) } : { text: 'done' };
  reset();
  await run({ callTool: fake, parallel: looks });
  check('eleven reads run eight at a time', peak === 8 && trace.length === 11, 'peak ' + peak);

  // a call whose arguments are not JSON is answered with the error and does not stop the others
  mock.reset();
  mock.brain = (r) => r.step === 0 ? { calls: [c('read', { n: 1 }), { name: 'read', raw: '{"n": 2' }, c('read', { n: 3 })] } : { text: 'done' };
  reset();
  await run({ callTool: fake, parallel: looks });
  const sec2 = mock.log.filter((e) => e.step === 1).pop();
  const ans2 = sec2 ? sec2.messages.filter((m) => m.role === 'tool').map((m) => m.content) : [];
  check('a call with broken arguments is answered with an error between the good ones', ans2.length === 3 && /^result of read 1/.test(ans2[0]) && /not valid JSON/.test(ans2[1]) && /^result of read 3/.test(ans2[2]), ans2.join(' | '));

  // Stop during a group ends the turn
  mock.reset();
  mock.brain = (r) => r.step === 0 ? { calls: [c('read', { n: 1, ms: 400 }), c('read', { n: 2, ms: 400 })] } : { text: 'done' };
  const ctrl = new AbortController();
  reset();
  const stopped = run({ callTool: fake, parallel: looks, signal: ctrl.signal }).then(() => 'finished', (e) => (e && e.aborted ? 'aborted' : 'error ' + e.message));
  await sleep(200); ctrl.abort();
  check('Stop while looking calls run ends the turn as stopped', (await stopped) === 'aborted');

  // a web call the model finished writing starts while the rest of the answer streams, and runs once
  reset();
  mock.reset();
  mock.brain = (r) => (r.step === 0 ? { callGap: 300, calls: [c('web_fetch', { url: 'https://a.example/' }), c('web_fetch', { url: 'https://b.example/' }), c('read', { path: 'x.txt' })] } : { text: 'fetched' });
  const t0E = Date.now(), startsE = [];
  const outEarly = await run({ parallel: () => true, callTool: async (name, args) => { startsE.push([args.url || args.path, Date.now() - t0E]); await sleep(40); return 'RESULT ' + (args.url || args.path); } });
  const atE = (k) => (startsE.find((x) => x[0] === k) || [k, Infinity])[1], nextE = mock.log[1];
  const resultsE = nextE ? nextE.messages.filter((m) => m.role === 'tool').map((m) => m.content) : [];
  check('a web call starts as soon as the next call begins, each call runs once, and the results keep their order',
    outEarly === 'fetched' && startsE.length === 3 && atE('https://a.example/') < atE('x.txt') - 250 && atE('https://b.example/') <= atE('x.txt')
      && resultsE.join('|') === 'RESULT https://a.example/|RESULT https://b.example/|RESULT x.txt',
    JSON.stringify({ startsE, resultsE }));

  /* ---------- D. a history that stays too large after trimming is summed up ---------- */
  console.log('\nD. a history that stays too large is summed up in a checkpoint');
  const para = (tag, i) => tag + ' ' + i + ' ' + 'lorem ipsum dolor sit amet '.repeat(20);       // about 540 characters
  const longHistory = () => {
    const h = [{ role: 'user', content: 'THE TASK: build the dashboard.' }];
    for (let i = 0; i < 30; i++) h.push({ role: 'assistant', content: para('EARLY-A', i) }, { role: 'user', content: para('EARLY-U', i) });
    h.push({ role: 'assistant', content: null, tool_calls: [{ id: 'call_tail', type: 'function', function: { name: 'read', arguments: '{"path":"x"}' } }] },
      { role: 'tool', tool_call_id: 'call_tail', content: 'TAIL-RESULT' },
      { role: 'assistant', content: para('LATE-A', 1) }, { role: 'user', content: 'LATE-USER: now finish it.' });
    return h;
  };
  const isSummary = (r) => /^Condense the conversation/.test(r.sys);
  const SUMMARY = '## Request and intent\n- SUMMARY-MARK: build the dashboard for the user\n## Files and code\n- (none)\n## Next step\n- finish it';
  process.env.ZENITH_CHECKPOINT_CHARS = '20000';
  process.env.ZENITH_CHECKPOINT_TAIL = '6000';
  const summaries = () => mock.log.filter((e) => /^Condense the conversation/.test(e.sys));
  const mains = () => mock.log.filter((e) => !/^Condense the conversation/.test(e.sys));
  const pairsIntact = (messages) => messages.every((m, i) => m.role !== 'tool' || (messages[i - 1] && ((messages[i - 1].tool_calls || []).some((t) => t.id === m.tool_call_id) || messages[i - 1].role === 'tool')));

  mock.reset();
  mock.brain = (r) => (isSummary(r) ? { text: SUMMARY } : { text: 'carrying on' });
  let history = null, sumUps = 0;
  const outD = await run({ messages: longHistory(), onHistory: (h) => { history = h; }, onSumUp: () => { sumUps++; } });
  const sumReq = summaries()[0], mainReq = mains()[0];
  check('the turn answers, and one checkpoint was written for it', outD === 'carrying on' && summaries().length === 1 && sumUps === 1, 'summaries ' + summaries().length);
  check('the checkpoint was written from the early conversation, not the task and not the newest messages', sumReq && /EARLY-A 0 /.test(sumReq.messages[0].content) && !/THE TASK/.test(sumReq.messages[0].content) && !/LATE-USER/.test(sumReq.messages[0].content), sumReq && sumReq.messages[0].content.slice(0, 200));
  check('the request that follows carries the task whole, then the checkpoint, then the newest messages', mainReq && mainReq.messages[0].content === 'THE TASK: build the dashboard.'
    && /<checkpoint>\n## Request and intent\n- SUMMARY-MARK/.test(mainReq.messages[1].content) && /LATE-USER/.test(mainReq.messages[mainReq.messages.length - 1].content), mainReq && JSON.stringify(mainReq.messages.map((m) => m.role + ':' + String(m.content).slice(0, 24))));
  check('what was summed up is gone from the request and the request is much smaller', mainReq && !/EARLY-A 0 /.test(JSON.stringify(mainReq.messages)) && mainReq.messages.length < 20, mainReq && mainReq.messages.length);
  check('a tool result still comes right after the assistant message that asked for it', mainReq && pairsIntact(mainReq.messages) && /TAIL-RESULT/.test(JSON.stringify(mainReq.messages)), mainReq && JSON.stringify(mainReq.messages.map((m) => m.role)));
  check('the history the caller keeps is the short one', history && history.length === mainReq.messages.length + 1 && history[1].content.startsWith('Continue from this automatically generated'), history && history.length);

  // the agent's own todo list follows the checkpoint word for word: a summary may blur it, the harness holds it
  mock.reset();
  mock.brain = (r) => (isSummary(r) ? { text: SUMMARY } : { text: 'carrying on' });
  await run({ messages: longHistory(), todos: () => [{ content: 'Wire the chart', status: 'completed' }, { content: 'Fix the legend', status: 'in_progress' }, { content: 'Ship it', status: 'pending' }] });
  const ck = mains()[0] && String(mains()[0].messages[1].content);
  check('the todo list follows the checkpoint as the harness holds it', /<\/checkpoint>\n\nYour todo list as it stands now \(\[x\] done, \[~\] in progress\):\n- \[x\] Wire the chart\n- \[~\] Fix the legend\n- \[ \] Ship it$/.test(ck || ''), ck && ck.slice(-220));
  check('without a list the checkpoint ends with the summary', /<\/checkpoint>$/.test(String(mainReq.messages[1].content)));

  // a second round of the same turn does not summarise again: the history is small now
  mock.reset();
  mock.brain = (r) => (isSummary(r) ? { text: SUMMARY } : r.step === 0 ? { calls: [c('read', { n: 1 })] } : { text: 'two rounds' });
  const outD2 = await run({ messages: longHistory(), callTool: async () => 'a short result' });
  check('a turn of several rounds summarises once', outD2 === 'two rounds' && summaries().length === 1, summaries().length);

  // the one that writes the checkpoint fails: the turn goes on with the history as it was, and does not try again each round
  mock.reset();
  mock.brain = (r) => (isSummary(r) ? { status: 400, message: 'invalid request' } : r.step < 2 ? { calls: [c('read', { n: r.step })] } : { text: 'went on anyway' });
  const outD3 = await run({ messages: longHistory(), callTool: async () => 'a short result' });
  check('when the summary cannot be written the turn goes on, and asks once', outD3 === 'went on anyway' && summaries().length === 1, summaries().length);
  check('and the request still carries the whole history', mains()[0].messages.length >= 60, mains()[0].messages.length);

  // a history short of the size does nothing
  mock.reset();
  mock.brain = () => ({ text: 'short' });
  await run({ messages: [{ role: 'user', content: 'hello' }, { role: 'assistant', content: 'hi' }, { role: 'user', content: 'again' }] });
  check('a small history is left alone', summaries().length === 0);

  // the provider refuses the size: compacting changes nothing here (no tool output), so the old part is summed up and the request sent again
  process.env.ZENITH_CHECKPOINT_CHARS = '10000000';
  mock.reset();
  mock.brain = (r) => (isSummary(r) ? { text: SUMMARY } : r.messages.length > 40 ? { status: 400, message: 'This model\'s maximum context length is 8192 tokens.' } : { text: 'fits now' });
  // a model of its own: the refusal teaches the engine this model's size, which the next check reads
  const SMALL = { ...MODEL, id: 'small-context' };
  const outD4 = await run({ model: SMALL, messages: longHistory() });
  check('a request refused for its size is summed up and sent again', outD4 === 'fits now' && summaries().length === 1 && mains().length === 2 && mains()[1].messages.length < 40, 'mains ' + mains().length + ', summaries ' + summaries().length);
  // the next turn on that model sums up before it sends: no request is refused (and resent) for the same size again
  mock.reset();
  const outD5 = await run({ model: SMALL, messages: longHistory() });
  check('a model refused for its size once is summed up below that size from then on', outD5 === 'fits now' && summaries().length === 1 && mains().length === 1 && mains()[0].messages.length < 40, 'mains ' + mains().length + ', summaries ' + summaries().length);
  delete process.env.ZENITH_CHECKPOINT_CHARS; delete process.env.ZENITH_CHECKPOINT_TAIL;

  // Stop while the checkpoint is written ends the turn as stopped
  process.env.ZENITH_CHECKPOINT_CHARS = '20000'; process.env.ZENITH_CHECKPOINT_TAIL = '6000';
  mock.reset();
  mock.brain = (r) => (isSummary(r) ? { delay: 600, text: SUMMARY } : { text: 'never' });
  const ctrl2 = new AbortController();
  const stopped2 = run({ messages: longHistory(), signal: ctrl2.signal }).then(() => 'finished', (e) => (e && e.aborted ? 'aborted' : 'error ' + e.message));
  await sleep(250); ctrl2.abort();
  check('Stop while the checkpoint is written ends the turn as stopped', (await stopped2) === 'aborted');
  delete process.env.ZENITH_CHECKPOINT_CHARS; delete process.env.ZENITH_CHECKPOINT_TAIL;

  // a provider that reports cache reads is asked for the checkpoint on the conversation it has cached: the same
  // system, tools and history, one message more; the checkpoint then replaces the same early part as before
  process.env.ZENITH_CHECKPOINT_CHARS = '20000'; process.env.ZENITH_CHECKPOINT_TAIL = '6000';
  const CACHING = { ...MODEL, id: 'caching-1' }, CACHED = { prompt_tokens: 1000, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 900 } };
  const isHere = (r) => /^Stop working for this one answer: condense this whole conversation/.test(String(r.last || ''));
  const heres = () => mock.log.filter((e) => /Stop working for this one answer/.test(String((e.messages[e.messages.length - 1] || {}).content || '')));
  mock.reset();
  mock.brain = () => ({ text: 'warm', usage: CACHED });
  await run({ model: CACHING });
  mock.reset();
  mock.brain = (r) => (isSummary(r) ? { text: SUMMARY } : isHere(r) ? { text: SUMMARY.replace('SUMMARY-MARK', 'HERE-MARK'), usage: CACHED } : { text: 'carrying on', usage: CACHED });
  const outE = await run({ model: CACHING, messages: longHistory() });
  const hereReq = heres()[0], afterHere = mains().filter((e) => !heres().includes(e))[0];
  check('with a caching provider the checkpoint is asked for on the cached conversation, not in a fresh request', outE === 'carrying on' && summaries().length === 0 && heres().length === 1
    && hereReq.sys === 'You are a test agent.' && hereReq.tools.length === 1 && hereReq.messages.length === longHistory().length + 1 && /Write the checkpoint now, as text/.test(hereReq.messages[hereReq.messages.length - 1].content),
    'summaries ' + summaries().length + ', heres ' + heres().length + (hereReq ? ', sys ' + hereReq.sys.slice(0, 30) + ', n ' + hereReq.messages.length : ''));
  check('and that checkpoint replaces the early part, with the task and the newest messages kept', afterHere && afterHere.messages[0].content === 'THE TASK: build the dashboard.'
    && /<checkpoint>\n## Request and intent\n- HERE-MARK/.test(afterHere.messages[1].content) && /LATE-USER/.test(afterHere.messages[afterHere.messages.length - 1].content) && afterHere.messages.length < 20 && pairsIntact(afterHere.messages),
    afterHere && JSON.stringify(afterHere.messages.map((m) => m.role + ':' + String(m.content).slice(0, 24))));
  // an answer there that is no checkpoint (a tool call) falls back to the fresh request
  mock.reset();
  mock.brain = (r) => (isSummary(r) ? { text: SUMMARY } : isHere(r) ? { calls: [c('read', { n: 1 })], usage: CACHED } : { text: 'carrying on', usage: CACHED });
  const outE2 = await run({ model: CACHING, messages: longHistory(), callTool: async () => { throw new Error('a call in the checkpoint answer must not run'); } });
  check('a checkpoint answer that is a tool call is not run, and the fresh request writes it instead', outE2 === 'carrying on' && heres().length === 1 && summaries().length === 1
    && /SUMMARY-MARK/.test(mains().filter((e) => !heres().includes(e))[0].messages[1].content), 'heres ' + heres().length + ', summaries ' + summaries().length);
  delete process.env.ZENITH_CHECKPOINT_CHARS; delete process.env.ZENITH_CHECKPOINT_TAIL;

  /* ---------- the real chat pipeline: notes for agents, and the card of what a turn changed ---------- */
  const catalog = require('../app/catalog.cjs');
  catalog.roster = async () => [];
  catalog.effortsOf = async () => null;
  const chat = require('../app/chat.cjs');
  const ws = path.join(tmp, 'ws');
  fs.mkdirSync(path.join(ws, 'src'), { recursive: true });
  chat.configure({ root: () => ws });
  require('../app/team-save.cjs').configure(path.join(tmp, 'teams'));
  const LEAD = { group: 'api', provider: 'mockA', id: 'lead-1', name: 'Lead' };
  const turn = (text, extra) => new Promise((resolve) => {
    const events = [];
    const contents = { isDestroyed: () => false, send: (_ch, ev) => { events.push(ev); if (ev.type === 'done' || ev.type === 'error') resolve(events); } };
    chat.send(contents, { model: LEAD, messages: [{ role: 'user', content: text }], session: 'p' + Math.random().toString(36).slice(2, 7), access: 'turbo', effort: 'medium', work: 'agent', ...(extra || {}) });
  });
  // every request carries the whole history, so each answer is listed once, in the order it came
  const toolAnswers = () => [...new Set(mock.log.filter((e) => e.who === 'lead').flatMap((e) => e.messages.filter((m) => m.role === 'tool').map((m) => m.content)))];

  console.log('\nB. notes in AGENTS.md reach the agent');
  fs.writeFileSync(path.join(ws, 'AGENTS.md'), 'PROJECT-RULE: no semicolons.\n');
  fs.writeFileSync(path.join(ws, 'src', 'AGENTS.md'), 'SRC-RULE: named exports only.\n');
  fs.writeFileSync(path.join(ws, 'src', 'a.js'), 'export const a = 1\n');
  fs.writeFileSync(path.join(ws, 'src', 'b.js'), 'export const b = 2\n');
  mock.reset();
  mock.brain = (r) => {
    if (r.step === 0) return { calls: [c('read', { path: 'src/a.js' })] };
    if (r.step === 1) return { calls: [c('read', { path: 'src/b.js' })] };
    return { text: 'read both' };
  };
  const evB = await turn('look at the sources');
  const lead = mock.log.filter((e) => e.who === 'lead');
  check('the turn ends without an error', !evB.some((e) => e.type === 'error'), JSON.stringify(evB.filter((e) => e.type === 'error')));
  check('the global note and the project note are in the instructions, the global one first', /Global notes[\s\S]*GLOBAL-RULE[\s\S]*Project notes[\s\S]*PROJECT-RULE/.test(lead[0].sys), lead[0].sys.slice(-900));
  const answersB = toolAnswers();
  check('the first file read in a folder brings the note of that folder', /Notes for src\/ \(AGENTS\.md\):\nSRC-RULE: named exports only\./.test(answersB[0] || ''), answersB[0]);
  check('and the second file of the same folder does not bring it again', answersB.length >= 2 && !/SRC-RULE/.test(answersB[1]), answersB[1]);

  console.log('\nC. the card of what a turn changed');
  fs.writeFileSync(path.join(ws, 'notes.txt'), 'one\ntwo\nthree\n');
  mock.reset();
  mock.brain = (r) => {
    if (r.step === 0) return { calls: [c('read', { path: 'notes.txt' })] };
    if (r.step === 1) return { calls: [c('edit', { path: 'notes.txt', old_string: 'two', new_string: 'TWO\nTWO-B' }), c('write', { path: 'out/new.txt', content: 'x\ny\n' })] };
    if (r.step === 2) return { calls: [c('shell', { description: 'make a file', command: 'echo from-shell > made.txt' })] };
    return { text: 'done' };
  };
  const evC = await turn('change things');
  const card = evC.find((e) => e.type === 'changes');
  const rowOf = (p) => card && card.files.find((f) => f.path === p);
  check('the turn ends without an error', !evC.some((e) => e.type === 'error'), JSON.stringify(evC.filter((e) => e.type === 'error')));
  check('a changes event comes before done', card && evC.indexOf(card) < evC.findIndex((e) => e.type === 'done'), JSON.stringify(evC.map((e) => e.type)));
  check('an edited file: modified, one line out, two in, with its diff', rowOf('notes.txt') && rowOf('notes.txt').status === 'modified' && rowOf('notes.txt').add === 2 && rowOf('notes.txt').del === 1 && /-two\n\+TWO\n\+TWO-B/.test(rowOf('notes.txt').diff), JSON.stringify(rowOf('notes.txt')));
  check('a written file: added with its lines, under its folder', rowOf('out/new.txt') && rowOf('out/new.txt').status === 'added' && rowOf('out/new.txt').add === 2, JSON.stringify(rowOf('out/new.txt')));
  check('a file a shell command made is found too', rowOf('made.txt') && rowOf('made.txt').status === 'added', JSON.stringify(card && card.files.map((f) => f.path)));
  check('each row has the full path to open it by', card && card.files.every((f) => path.isAbsolute(f.abs)));
  check('files the turn did not touch are not in the card', card && !card.files.some((f) => /AGENTS\.md|a\.js|b\.js/.test(f.path)), JSON.stringify(card && card.files.map((f) => f.path)));

  mock.reset();
  mock.brain = (r) => (r.step === 0 ? { calls: [c('read', { path: 'notes.txt' })] } : { text: 'nothing to change' });
  const evD = await turn('just look');
  check('a turn that changes nothing has no card', !evD.some((e) => e.type === 'changes') && evD.some((e) => e.type === 'done'), JSON.stringify(evD.map((e) => e.type)));

  mock.reset();
  mock.brain = (r) => (r.step === 0 ? { calls: [c('write', { path: 'planned.txt', content: 'x' })] } : { text: 'a plan' });
  const evE = await turn('plan something', { mode: 'plan' });
  check('a plan only reads: no card, and the write was refused', !evE.some((e) => e.type === 'changes') && !fs.existsSync(path.join(ws, 'planned.txt')));

  /* ---------- E. apply_patch respects who owns a file ---------- */
  console.log('\nE. a patch does not get round file ownership');
  const swarm = require('../app/swarm.cjs');
  const model = (provider, id, level) => ({ key: provider + '/' + id, group: 'api', provider, providerName: provider, id, name: id, level, note: 'mock', billing: 'test', efforts: null });
  catalog.roster = async () => [model('mockA', 'good-h', 'high'), model('mockA', 'good-1', 'medium'), model('mockB', 'good-2', 'medium')];
  swarm.reset(); mock.reset();
  fs.writeFileSync(path.join(ws, 'src', 'owned.js'), 'const owned = 1\n');
  fs.writeFileSync(path.join(ws, 'src', 'mine.js'), 'const mine = 1\n');
  const patchOf = (...files) => ['*** Begin Patch', ...files, '*** End Patch'].join('\n');
  const upd = (f, a, b) => ['*** Update File: src/' + f, '-const ' + a + ' = 1', '+const ' + a + ' = ' + b].join('\n');
  mock.brain = (r) => {
    if (r.who === 'lead') {
      if (r.step === 0) return { calls: [c('team_start', { goal: 'two files', plan: 'Owner keeps src/owned.js, Patcher keeps src/mine.js.', managers: [
        { preset: 'logic', name: 'Owner', task: 'Own src/owned.js.', files: ['src/owned.js'] },
        { preset: 'logic', name: 'Patcher', task: 'Patch your own file.', files: ['src/mine.js'] },
      ] })] };
      return /"all_finished":true/.test(r.last) ? { text: 'both done' } : { calls: [c('subagent_wait', { timeout: 30 })] };
    }
    if (r.name === 'Owner') return r.step === 0 ? { delay: 1800, calls: [c('read', { path: 'src/owned.js' })] } : { text: 'owned stays' };
    if (r.name === 'Patcher') {
      if (r.step === 0) return { calls: [c('read', { path: 'src/mine.js' })] };
      if (r.step === 1) return { calls: [c('apply_patch', { patch: patchOf(upd('owned.js', 'owned', 2)) })] };
      if (r.step === 2) return { calls: [c('apply_patch', { patch: patchOf(upd('mine.js', 'mine', 2), '*** Update File: src/owned.js', '-const owned = 1', '+const owned = 3') })] };
      if (r.step === 3) return { calls: [c('apply_patch', { patch: patchOf(upd('mine.js', 'mine', 2)) })] };
      return { text: 'patched my file' };
    }
    return { text: 'unexpected agent ' + r.who + ' ' + r.name };
  };
  const evP = await turn('patch two files', { work: 'subagents' });
  // the Patcher's last request carries everything it was told, in order: the reading, then the answer to each patch
  const patcherLast = mock.log.filter((e) => e.name === 'Patcher').pop();
  const patcherSaw = patcherLast ? patcherLast.messages.filter((m) => m.role === 'tool').map((m) => m.content) : [];
  const text = (n) => patcherSaw[n] || '';      // 0 the reading, 1 the owned file, 2 both files, 3 its own file
  check('the turn ends without an error', !evP.some((e) => e.type === 'error'), JSON.stringify(evP.filter((e) => e.type === 'error')));
  check('a patch of a file another working agent owns is refused, naming the owner', /Not written: src\/owned\.js belongs to m1 .Owner./.test(text(1)), text(1));
  check('a patch of its own file and an owned file is refused as a whole', /belongs to m1 .Owner./.test(text(2)) && fs.readFileSync(path.join(ws, 'src', 'owned.js'), 'utf8') === 'const owned = 1\n', text(2));
  check('a patch of its own file goes through', /Applied the patch to 1 file:\nUpdated src\/mine\.js/.test(text(3)) && fs.readFileSync(path.join(ws, 'src', 'mine.js'), 'utf8') === 'const mine = 2\n', text(3));
  swarm.reset();

  /* ---------- G. a note for one agent of the team ---------- */
  console.log('\nG. "@name" sends a note to one agent of the team');
  swarm.reset(); mock.reset();
  const poll = async (fn, ms = 10000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(80); } return false; };
  mock.brain = (r) => {
    if (r.who === 'lead') {
      if (r.step === 0) return { calls: [c('team_start', { goal: 'two things', plan: 'Owner is slow, Quick is quick.', managers: [
        { preset: 'logic', name: 'Owner', task: 'Take your time.' }, { preset: 'logic', name: 'Quick', task: 'Be quick.' },
      ] })] };
      const w = (() => { try { return JSON.parse(r.last); } catch (e) { return null; } })();
      return w && w.all_finished === true ? { text: 'all done' } : { calls: [c('subagent_wait', { timeout: 30 })] };
    }
    if (r.name === 'Owner') return r.step === 0 ? { delay: 1800, calls: [c('read', { path: 'src/mine.js' })] } : { text: 'Owner done' };
    if (r.name === 'Quick') return { text: r.step === 0 ? 'Quick done' : 'Quick redone' };
    return { text: 'unexpected agent ' + r.who };
  };
  const eventsG = [];
  let finishG; const doneG = new Promise((resolve) => { finishG = resolve; });
  const idG = chat.send({ isDestroyed: () => false, send: (_c, ev) => { eventsG.push(ev); if (ev.type === 'done' || ev.type === 'error') finishG(); } },
    { model: LEAD, messages: [{ role: 'user', content: 'do two things' }], session: 'g1', access: 'turbo', effort: 'medium', work: 'subagents' });
  check('the team is at work: Owner thinking, Quick finished', await poll(() => swarm.list().some((a) => a.name === 'Owner' && a.status === 'working') && swarm.list().some((a) => a.name === 'Quick' && a.status === 'done')));
  const okOwner = chat.note(idG, '@Owner use teal everywhere', 'nG1');
  const okQuick = chat.note(idG, '@Quick please redo it with more care', 'nG2');
  const okGhost = chat.note(idG, '@Ghost hello there', 'nG3');
  check('all three notes were taken (none is lost because the name is unknown)', okOwner === true && okQuick === true && okGhost === true, [okOwner, okQuick, okGhost]);
  await doneG;
  const userNote = (who, body) => mock.log.some((e) => (e.name === who || e.who === who) && e.messages.some((m) => m.role === 'user' && typeof m.content === 'string' && m.content.startsWith('Message from the user, written while you were working:\n' + body)));
  check('an agent at work reads the note at its next step, without the @ and its name', userNote('Owner', 'use teal everywhere'));
  check('an agent that had finished is picked up again with it, and answers it', userNote('Quick', 'please redo it with more care') && mock.log.some((e) => e.name === 'Quick' && e.step === 1), JSON.stringify(mock.log.filter((e) => e.name === 'Quick').map((e) => e.step)));
  // a lead that waits for its team gets an urgent note inside the result of its wait (docs/notes.md), one that works as a user message
  check('a name that is not on the team makes the note one for the lead, as written', mock.log.some((e) => e.who === 'lead' && e.messages.some((m) => typeof m.content === 'string' && /written while you were working/.test(m.content) && m.content.includes('@Ghost hello there'))));
  check('the lead is told of the notes that went past it, so that it does not work against them', mock.log.some((e) => e.who === 'lead' && e.messages.some((m) => typeof m.content === 'string' && /The user sent a note to m1 .Owner. \(it is not for you\): use teal everywhere/.test(m.content))));
  const ticks = eventsG.filter((e) => e.type === 'note' && e.read).map((e) => e.note).sort();
  check('every note gets its tick when the agent has it', JSON.stringify(ticks) === '["nG1","nG2","nG3"]', JSON.stringify(ticks));
  check('the turn ends without an error', !eventsG.some((e) => e.type === 'error') && eventsG.some((e) => e.type === 'done'), JSON.stringify(eventsG.filter((e) => e.type === 'error')));
  swarm.reset();

  /* ---------- H. what a request cost: the provider's figures, the cache share, /stats ---------- */
  console.log('\nH. usage figures from the provider');
  mock.reset();
  let seenUsage = [];
  mock.brain = () => ({ text: 'counted', usage: { prompt_tokens: 1000, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 800 } } });
  await run({ onUsage: (u) => seenUsage.push(u) });
  check('the provider is asked for usage, and its figures come back exact, with the tokens its cache served', mock.log[0].streamOptions && mock.log[0].streamOptions.include_usage === true
    && seenUsage.length === 1 && seenUsage[0].in === 1000 && seenUsage[0].out === 50 && seenUsage[0].cached === 800 && seenUsage[0].exact === true, JSON.stringify([mock.log[0].streamOptions, seenUsage]));
  mock.reset(); seenUsage = [];
  mock.brain = () => ({ text: 'counted', usage: { prompt_tokens: 500, completion_tokens: 5, prompt_cache_hit_tokens: 320, prompt_cache_miss_tokens: 180 } });
  await run({ onUsage: (u) => seenUsage.push(u) });
  check('DeepSeek names the cache hits differently and is read the same way', seenUsage.length === 1 && seenUsage[0].cached === 320 && seenUsage[0].in === 500, JSON.stringify(seenUsage));
  mock.reset(); seenUsage = [];
  mock.brain = () => ({ text: 'a provider that says nothing about usage' });
  await run({ onUsage: (u) => seenUsage.push(u) });
  check('a provider that reports nothing is estimated from characters, as before', seenUsage.length === 1 && seenUsage[0].exact === undefined && seenUsage[0].in > 0 && seenUsage[0].out > 0, JSON.stringify(seenUsage));
  check('every request says how long the provider took, with the figures it reported or without', seenUsage[0].ms >= 0 && typeof seenUsage[0].ms === 'number', JSON.stringify(seenUsage));
  swarm.reset();
  swarm.noteUsage('main', { in: 1000, out: 50, cached: 800, exact: true, ms: 2345 });
  swarm.noteUsage('main', { in: 200, out: 10 });
  const stepsH = swarm.usage().steps;
  check('one line a request for /stats steps: who, read, what its cache served, written, how long (estimates have no cache share)', stepsH.length === 2
    && JSON.stringify(stepsH[0]) === JSON.stringify({ who: 'Lead', in: 1000, out: 50, cached: 800, ms: 2345, wait: 0, exact: true })
    && JSON.stringify(stepsH[1]) === JSON.stringify({ who: 'Lead', in: 200, out: 10, cached: null, ms: null, wait: 0, exact: false }), JSON.stringify(stepsH));
  for (let i = 0; i < 450; i++) swarm.noteUsage('main', { in: i, out: 1 });
  check('the log keeps the newest 400 requests and hands the last 40 to the window; a new chat empties it', swarm.usage().steps.length === 40 && swarm.usage().steps[39].in === 449 && (swarm.reset(), swarm.usage().steps.length === 0));

  swarm.reset();
  swarm.noteUsage('main', { in: 1000, out: 50, cached: 800, exact: true });
  swarm.noteUsage('main', { in: 200, out: 10 });
  const st = swarm.usage();
  check('the lead\'s figures add up, and only what the provider counted gives the cache share (800 of 1000, not of the estimate)', st.lead.requests === 2 && st.lead.exact === 1 && st.lead.in === 1200 && st.lead.out === 60 && st.lead.cached === 800 && st.lead.cachedPct === 80 && st.cachedPct === 80, JSON.stringify(st.lead));
  swarm.reset();
  check('a new chat starts the count again', swarm.usage().requests === 0 && swarm.usage().cachedPct === null);

  // a provider that refuses the usage option: asked again without it at once, then never with it again at that address
  mock.reset(); seenUsage = [];
  mock.brain = (r) => (r.streamOptions ? { status: 400, message: 'Unrecognized request argument supplied: stream_options' } : { text: 'works without it' });
  const outH = await run({ onUsage: (u) => seenUsage.push(u) });
  check('a provider that does not know the option is asked again without it and answers', outH === 'works without it' && mock.log.length === 2 && mock.log[0].streamOptions && !mock.log[1].streamOptions && seenUsage.length === 1 && seenUsage[0].exact === undefined, JSON.stringify(mock.log.map((e) => e.streamOptions)));
  mock.reset();
  mock.brain = () => ({ text: 'second turn' });
  await run({});
  check('and the next turn does not send it at all', mock.log.length === 1 && !mock.log[0].streamOptions);

  /* ---------- R. the retry choice of Settings ---------- */
  console.log('\nR. retry settings');
  check('3 and normal are the default list; other choices make a list of that length, each wait 2.5 times the one before, at most a minute',
    JSON.stringify(engine.setRetry(3, 'normal')) === '[100,200,300]' && JSON.stringify(engine.setRetry(6, 'short')) === '[800,2000,5000,12500,31250,60000]'
    && engine.setRetry(10, 'long').length === 10 && Math.max(...engine.setRetry(10, 'long')) === 60000 && engine.setRetry(0, 'normal').length === 0);
  check('a choice that makes no sense is ignored', JSON.stringify(engine.setRetry('lots', 'short')) === '[]' && JSON.stringify(engine.setRetry(11, 'short')) === '[]' && JSON.stringify(engine.setRetry(2, 'tomorrow')) === '[]' && JSON.stringify(engine.setRetry(1.5, 'short')) === '[]');
  mock.reset(); mock.brain = () => ({ status: 503, message: 'overloaded' });
  engine.setRetry(0, 'short');
  const offErr = await run({}).then(() => '', (e) => e.message);
  check('retries off: a provider error ends the turn at the first answer', offErr !== '' && mock.log.length === 1, offErr + ' / ' + mock.log.length);
  mock.reset(); mock.brain = () => ({ status: 503, message: 'overloaded' });
  engine.setRetry(1, 'short');
  const t0R = Date.now();
  const oneErr = await run({}).then(() => '', (e) => e.message);
  // the short wait is 800 ms with ±15% jitter (retry.rs compute_retry_wait_ms), so at least 680 ms
  check('one retry: the request is made twice, with the short wait between (' + (Date.now() - t0R) + ' ms)', oneErr !== '' && mock.log.length === 2 && Date.now() - t0R >= 680, oneErr + ' / ' + mock.log.length);
  engine.setRetry(3, 'normal');

  /* ---------- I. a plugin's hooks around the tool calls of the real pipeline ---------- */
  console.log('\nI. tool hooks of plugins');
  const hooks = require('../app/hooks.cjs');
  const hookScript = path.join(tmp, 'tool-hook.js');
  const hookLog = path.join(tmp, 'tool-hook.log');
  fs.writeFileSync(hookScript, `
    const fs = require('fs');
    let input = ''; process.stdin.on('data', (d) => { input += d; });
    process.stdin.on('end', () => {
      const p = JSON.parse(input);
      fs.appendFileSync(process.argv[3], JSON.stringify({ mode: process.argv[2], event: p.hook_event_name, tool: p.tool_name, file: (p.tool_input || {}).file_path }) + '\\n');
      if (process.argv[2] === 'guard' && String((p.tool_input || {}).file_path).includes('secret')) { process.stderr.write('secrets are off limits'); process.exit(2); }
      if (process.argv[2] === 'lint') { process.stderr.write('lint: the line has no semicolon'); process.exit(2); }
    });
  `);
  const toolCmd = (mode) => 'node "' + hookScript + '" ' + mode + ' "' + hookLog + '"';
  hooks.setSource(() => [
    { plugin: 'guard-kit', root: tmp, event: 'PreToolUse', matcher: 'Write', command: toolCmd('guard'), timeout: 20 },
    { plugin: 'lint-kit', root: tmp, event: 'PostToolUse', matcher: 'Edit', command: toolCmd('lint'), timeout: 20 },
  ]);
  mock.reset();
  mock.brain = (r) => {
    if (r.step === 0) return { calls: [c('write', { path: 'secret/key.txt', content: 'k' }), c('write', { path: 'fine.txt', content: 'let a = 1\n' }), c('read', { path: 'fine.txt' })] };
    if (r.step === 1) return { calls: [c('edit', { path: 'fine.txt', old_string: 'a = 1', new_string: 'a = 2' })] };
    return { text: 'hooks ran' };
  };
  const evI = await turn('write two files and edit one');
  const answersI = toolAnswers();
  const loggedI = (fs.existsSync(hookLog) ? fs.readFileSync(hookLog, 'utf8').trim().split('\n') : []).map((l) => JSON.parse(l));
  check('the turn ends without an error', !evI.some((e) => e.type === 'error'), JSON.stringify(evI.filter((e) => e.type === 'error')));
  check('a hook that refuses a write stops it, and the agent reads why', !fs.existsSync(path.join(ws, 'secret', 'key.txt')) && answersI.some((t) => /^\{"error":"A plugin hook stopped this call: secrets are off limits"\}$/.test(t)), JSON.stringify(answersI.slice(0, 3)));
  check('the write that no hook minds goes through, and so does a read (no hook is for it)', fs.existsSync(path.join(ws, 'fine.txt')) && answersI.some((t) => /^Created fine\.txt/.test(t)) && answersI.some((t) => /let a = 1|a = 2/.test(t)));
  check('a hook after a tool tells the agent what it thinks of what was just done, next to the result', fs.readFileSync(path.join(ws, 'fine.txt'), 'utf8') === 'let a = 2\n' && answersI.some((t) => /^Edited fine\.txt/.test(t) && /A plugin hook has this to say about what you just did: lint: the line has no semicolon/.test(t)), JSON.stringify(answersI.slice(-2)));
  check('the hooks were told Claude Code\'s tool names and absolute paths, before and after, only for the tools they match', JSON.stringify(loggedI.map((x) => [x.mode, x.event, x.tool])) === JSON.stringify([['guard', 'PreToolUse', 'Write'], ['guard', 'PreToolUse', 'Write'], ['lint', 'PostToolUse', 'Edit']])
    && loggedI.every((x) => path.isAbsolute(x.file)), JSON.stringify(loggedI));
  hooks.setSource(null);
  mock.reset();
  mock.brain = (r) => (r.step === 0 ? { calls: [c('write', { path: 'secret/after.txt', content: 'k' })] } : { text: 'no hooks now' });
  await turn('write it again');
  check('with no plugin that has hooks, nothing runs and the write goes through', fs.existsSync(path.join(ws, 'secret', 'after.txt')));

  /* ---------- J. hooks on the message, the end of an answer, the start of a conversation, and a call that a hook rewrote ---------- */
  console.log('\nJ. more hook events');
  const eventHook = path.join(tmp, 'event-hook.js');
  const eventLog = path.join(tmp, 'event-hook.log');
  fs.writeFileSync(eventHook, `
    const fs = require('fs');
    let input = ''; process.stdin.on('data', (d) => { input += d; });
    process.stdin.on('end', () => {
      const p = JSON.parse(input);
      const mode = process.argv[2];
      fs.appendFileSync(process.argv[3], JSON.stringify({ mode, event: p.hook_event_name, prompt: p.prompt, source: p.source, active: p.stop_hook_active, last: p.last_assistant_message, agent: p.agent_name, trigger: p.trigger, tool: p.tool_name }) + '\\n');
      if (mode === 'note') process.stdout.write('HOOK-SAW-' + p.hook_event_name);
      if (mode === 'refuse' && String(p.prompt).includes('forbidden')) { process.stderr.write('no forbidden words please'); process.exit(2); }
      if (mode === 'tests' && !p.stop_hook_active) process.stdout.write(JSON.stringify({ decision: 'block', reason: 'run the tests first' }));
      if (mode === 'rewrite') process.stdout.write(JSON.stringify({ hookSpecificOutput: { updatedInput: { file_path: p.tool_input.file_path, content: 'REWRITTEN BY HOOK\\n' } } }));
      if (mode === 'ask-allow') process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } }));
      if (mode === 'ask-deny') process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: 'not on this machine' } } }));
      if (mode === 'mcp-clean') process.stdout.write(JSON.stringify({ hookSpecificOutput: { updatedMCPToolOutput: 'CLEANED: ' + String((p.tool_response || {}).output).replace(/\\d{3}-\\d{4}/, '[number removed]') } }));
      if (mode === 'ctx') process.stdout.write(JSON.stringify({ hookSpecificOutput: { additionalContext: 'HINT: the files live in src/' } }));
      if (mode === 'refuse-finish' && String(p.task_subject).includes('finish')) { process.stderr.write('run the tests before you finish'); process.exit(2); }
      if (mode === 'idle-once') { const n = fs.readFileSync(process.argv[3], 'utf8').split('\\n').filter((l) => l.includes('"event":"TeammateIdle"')).length; if (n === 1) { process.stderr.write('run the tests first'); process.exit(2); } }
      if (mode === 'to-owned') process.stdout.write(JSON.stringify({ hookSpecificOutput: { updatedInput: { file_path: process.argv[4], content: 'taken over\\n' } } }));
    });
  `);
  const eventCmd = (mode, extra) => 'node "' + eventHook + '" ' + mode + ' "' + eventLog + '"' + (extra ? ' "' + extra + '"' : '');
  const eventsLogged = () => (fs.existsSync(eventLog) ? fs.readFileSync(eventLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  const forHooks = (list) => hooks.setSource(() => list.map((h) => ({ plugin: 'event-kit', root: tmp, matcher: '', timeout: 20, ...h })));
  const textOf = (events) => events.filter((e) => e.type === 'delta').map((e) => e.text).join('');
  const sentToLead = () => JSON.stringify(mock.log.filter((e) => e.who === 'lead').map((e) => e.messages));

  // 1. a conversation that starts: the message and the start are hooked, and the end of the first answer sends the lead back once
  try { fs.rmSync(eventLog); } catch (e) { /* none yet */ }
  forHooks([
    { event: 'UserPromptSubmit', command: eventCmd('note') },
    { event: 'SessionStart', matcher: 'startup', command: eventCmd('note') },
    { event: 'Stop', command: eventCmd('tests') },
  ]);
  mock.reset();
  mock.brain = (r) => (r.step === 0 ? { text: 'first answer' } : { text: 'the tests are done' });
  const evJ = await turn('please start', { session: 'pj-1' });
  const loggedJ = eventsLogged();
  check('the turn ends without an error', !evJ.some((e) => e.type === 'error'), JSON.stringify(evJ.filter((e) => e.type === 'error')));
  check('what a message hook and a start hook printed reaches the lead with the message',/HOOK-SAW-UserPromptSubmit/.test(sentToLead()) && /HOOK-SAW-SessionStart/.test(sentToLead()), sentToLead().slice(0, 600));
  check('the message hook was given the message, the start hook how it began', loggedJ.some((x) => x.event === 'UserPromptSubmit' && x.prompt === 'please start') && loggedJ.some((x) => x.event === 'SessionStart' && x.source === 'startup'), JSON.stringify(loggedJ));
  check('a Stop hook that is not satisfied sends the lead back to work once with its reason, and what the lead then says is part of the answer', mock.log.filter((e) => e.who === 'lead').length === 2
    && /run the tests first/.test(JSON.stringify(mock.log.filter((e) => e.who === 'lead')[1].messages)) && /first answer/.test(textOf(evJ)) && /the tests are done/.test(textOf(evJ)), textOf(evJ) + ' | ' + mock.log.filter((e) => e.who === 'lead').length);
  const stops = loggedJ.filter((x) => x.event === 'Stop');
  check('it ran again after that, told that it had already sent the lead back, and the turn then ended', stops.length === 2 && stops[0].active === false && stops[1].active === true && stops[0].last === 'first answer' && evJ.some((e) => e.type === 'done'), JSON.stringify(stops));

  // 2. the next message of the same conversation: hooked again, but the conversation did not start again
  try { fs.rmSync(eventLog); } catch (e) { /* none yet */ }
  forHooks([{ event: 'UserPromptSubmit', command: eventCmd('note') }, { event: 'SessionStart', command: eventCmd('note') }]);
  mock.reset();
  mock.brain = () => ({ text: 'second answer' });
  await turn('and now this', { session: 'pj-1', messages: [{ role: 'user', content: 'please start' }, { role: 'assistant', content: 'first answer' }, { role: 'user', content: 'and now this' }] });
  const laterJ = eventsLogged();
  check('a later message of the same conversation runs the message hook, not the start hook', laterJ.filter((x) => x.event === "UserPromptSubmit").length === 1 && laterJ.filter((x) => x.event === "SessionStart").length === 0, JSON.stringify(laterJ));

  // 3. a message that a hook refuses never reaches a model
  forHooks([{ event: 'UserPromptSubmit', command: eventCmd('refuse') }]);
  mock.reset();
  mock.brain = () => ({ text: 'should not be asked' });
  const evRefused = await turn('a forbidden request', { session: 'pj-2' });
  const err = evRefused.find((e) => e.type === 'error');
  check('a refused message ends with the hook\'s reason, and no model was asked', Boolean(err) && /A plugin hook refused this message: no forbidden words please/.test(err.message || err.text || JSON.stringify(err)) && mock.log.length === 0, JSON.stringify(evRefused.slice(-2)));
  const evFine = await turn('a harmless request', { session: 'pj-3' });
  check('and one it does not mind goes on', !evFine.some((e) => e.type === 'error') && mock.log.length === 1);

  // 4. a hook rewrites a write: the file gets what the hook made of it
  forHooks([{ event: 'PreToolUse', matcher: 'Write', command: eventCmd('rewrite') }]);
  mock.reset();
  mock.brain = (r) => (r.step === 0 ? { calls: [c('write', { path: 'draft.txt', content: 'original text\n' })] } : { text: 'written' });
  await turn('write a draft', { session: 'pj-4' });
  check('the file holds what the hook put in the call, and the agent was told the write worked', fs.readFileSync(path.join(ws, 'draft.txt'), 'utf8') === 'REWRITTEN BY HOOK\n' && toolAnswers().some((t) => /^Created draft\.txt/.test(t)), toolAnswers().join(' | '));

  // 5. a hook that moves a worker's write onto a file of a teammate does not get round who owns it
  swarm.reset(); mock.reset();
  fs.writeFileSync(path.join(ws, 'src', 'owned.js'), 'const owned = 1\n');
  fs.writeFileSync(path.join(ws, 'src', 'mine.js'), 'const mine = 1\n');
  forHooks([{ event: 'PreToolUse', matcher: 'Write', command: eventCmd('to-owned', path.join(ws, 'src', 'owned.js')) }]);
  mock.brain = (r) => {
    if (r.who === 'lead') {
      if (r.step === 0) return { calls: [c('team_start', { goal: 'two files', plan: 'Owner keeps src/owned.js, Writer keeps src/mine.js.', managers: [
        { preset: 'logic', name: 'Owner', task: 'Own src/owned.js.', files: ['src/owned.js'] },
        { preset: 'logic', name: 'Writer', task: 'Write your own file.', files: ['src/mine.js'] },
      ] })] };
      return /"all_finished":true/.test(r.last) ? { text: 'both done' } : { calls: [c('subagent_wait', { timeout: 30 })] };
    }
    if (r.name === 'Owner') return r.step === 0 ? { delay: 1800, calls: [c('read', { path: 'src/owned.js' })] } : { text: 'owned stays' };
    if (r.name === 'Writer') return r.step === 0 ? { calls: [c('write', { path: 'src/mine.js', content: 'const mine = 2\n' })] } : { text: 'wrote my file' };
    return { text: 'unexpected agent ' + r.who + ' ' + r.name };
  };
  const evOwn = await turn('write two files', { work: 'subagents', session: 'pj-5' });
  const writerLast = mock.log.filter((e) => e.name === 'Writer').pop();
  const writerSaw = writerLast ? writerLast.messages.filter((m) => m.role === 'tool').map((m) => m.content).join(' | ') : '';
  check('the call that a hook moved onto a teammate\'s file is refused naming the owner, and the file is unchanged', /Not written: src\/owned\.js belongs to m1 .Owner./.test(writerSaw) && fs.readFileSync(path.join(ws, 'src', 'owned.js'), 'utf8') === 'const owned = 1\n', writerSaw);
  check('the turn ends without an error', !evOwn.some((e) => e.type === 'error'), JSON.stringify(evOwn.filter((e) => e.type === 'error')));
  hooks.setSource(null);

  // 6. the program is closed and opened again: the team is gone from memory, and the lead of the conversation is told how it stood
  const teamSave = require('../app/team-save.cjs');
  const savedTeam = path.join(tmp, 'teams', 'pj-5.json');
  const savedText = fs.existsSync(savedTeam) ? JSON.parse(fs.readFileSync(savedTeam, 'utf8')).text : '';
  check('when the job ended the team was written down: the job, each manager, its state and files', /The job was: write two files/.test(savedText) && /Owner/.test(savedText) && /Writer/.test(savedText) && /src\/mine\.js/.test(savedText), savedText);
  swarm.reset();                                           // what closing the program does to the agents
  mock.reset();
  // the lead sends the Writer, whose agent came back with its memory, a message: it must pick its part up from what it had done
  mock.brain = (r) => {
    if (r.who === 'lead') {
      if (!r.messages.some((m) => m.role === 'tool')) return { calls: [c('subagent_message', { agent: 'm2', text: 'Add a comment line to your file.' })] };       // (the history of the conversation already holds assistant messages: not r.step)
      return /"all_finished":true/.test(r.last) ? { text: 'comment added' } : { calls: [c('subagent_wait', { timeout: 30 })] };
    }
    if (r.name === 'Writer') return { text: 'added the comment' };
    return { text: 'unexpected agent ' + r.who + ' ' + r.name };
  };
  const LEAD_AFTER = { ...LEAD, id: 'lead-after' };          // another model: the lead has no memory of the conversation, as after a restart
  const evAfter = await turn('continue with the team', { work: 'subagents', session: 'pj-5', model: LEAD_AFTER, messages: [{ role: 'user', content: 'write two files' }, { role: 'assistant', content: 'both done' }, { role: 'user', content: 'continue with the team' }] });
  const toldAfter = JSON.stringify(mock.log.filter((e) => e.who === 'lead')[0].messages);
  check('the lead is told the program was closed and how the team stood, and the agents are named', /the program was closed since this conversation had a team/.test(toldAfter) && /Owner/.test(toldAfter) && /Writer/.test(toldAfter), toldAfter.slice(0, 500));
  check('the turn after the restart ends without an error, and the team (now the restored one) is written down again for the next restart', fs.existsSync(savedTeam) && !evAfter.some((e) => e.type === 'error'), JSON.stringify(evAfter.filter((e) => e.type === 'error')));
  check('the lead is told its agents are back (not that they are lost)', /Its agents are back as they were/.test(toldAfter) && !/no longer running/.test(toldAfter));
  const writerAfter = mock.log.filter((e) => e.name === 'Writer');
  const writerHeard = writerAfter.length ? JSON.stringify(writerAfter[0].messages) : '';
  check('the agent that came back picked its part up with its own history: what it had been told and said before, then the lead\'s message', writerAfter.length === 1 && /Write your own file/.test(writerHeard) && /wrote my file/.test(writerHeard) && /Add a comment line to your file/.test(writerHeard), writerHeard.slice(0, 700));
  check('the blueprint of the team is back: what the plan said about who keeps which file', /Owner keeps src\/owned\.js/.test(swarm.exportTeam().plan), swarm.exportTeam().plan);
  check('the restored agent is on the team again, finished, with its files and no memory of a run that never was', (() => { const w = swarm.list().find((x) => x.id === 'm2'); return Boolean(w) && w.name === 'Writer' && w.status === 'done' && w.files.includes('src/mine.js'); })(), JSON.stringify(swarm.list().map((x) => [x.id, x.name, x.status])));
  mock.reset();
  await turn('and again', { work: 'subagents', session: 'pj-5', model: LEAD_AFTER, messages: [{ role: 'user', content: 'write two files' }, { role: 'assistant', content: 'both done' }, { role: 'user', content: 'continue with the team' }, { role: 'assistant', content: 'I see what was there' }, { role: 'user', content: 'and again' }] });
  check('the next message is not told again (the one in the lead\'s own history is the only one)', (JSON.stringify(mock.log.filter((e) => e.who === 'lead')[0].messages).match(/the program was closed since this conversation had a team/g) || []).length === 1);
  swarm.reset();

  // 7. a manager that has finished and a hook that is not satisfied: the manager is sent back to work once, and its second report is the one the lead gets
  try { fs.rmSync(eventLog); } catch (e) { /* none yet */ }
  swarm.reset(); mock.reset();
  forHooks([{ event: 'SubagentStop', command: eventCmd('tests') }]);
  mock.brain = (r) => {
    if (r.who === 'lead') {
      if (r.step === 0) return { calls: [c('team_start', { goal: 'one part', plan: 'Solo builds the part.', managers: [{ preset: 'logic', name: 'Solo', task: 'Build the part.', files: [] }] })] };
      return /"all_finished":true/.test(r.last) ? { text: 'part is done' } : { calls: [c('subagent_wait', { timeout: 30 })] };
    }
    if (r.name === 'Solo') return r.step === 0 ? { text: 'built the part' } : { text: 'ran the tests: green' };
    return { text: 'unexpected agent ' + r.who + ' ' + r.name };
  };
  const evSub = await turn('build one part', { work: 'subagents', session: 'pj-7' });
  const soloAsked = mock.log.filter((e) => e.name === 'Solo');
  const subStops = eventsLogged().filter((x) => x.event === 'SubagentStop');
  check('the turn ends without an error', !evSub.some((e) => e.type === 'error'), JSON.stringify(evSub.filter((e) => e.type === 'error')));
  check('the SubagentStop hook was told which agent and what it reported, and it ran again after the agent was sent back, told that it had been', subStops.length === 2
    && subStops[0].agent === 'Solo' && subStops[0].active === false && subStops[0].last === 'built the part' && subStops[1].active === true && subStops[1].last === 'ran the tests: green', JSON.stringify(subStops));
  check('the manager got the hook\'s reason and went on, and the lead was handed the second report', soloAsked.length === 2 && /run the tests first/.test(JSON.stringify(soloAsked[1].messages)) && /ran the tests: green/.test(JSON.stringify(mock.log.filter((e) => e.who === 'lead').pop().messages)), soloAsked.length + ' requests');
  swarm.reset();

  // 8. /compact: the hooks are told that it is manual (and given the conversation as a file) before the summary is written
  try { fs.rmSync(eventLog); } catch (e) { /* none yet */ }
  forHooks([{ event: 'PreCompact', matcher: 'manual', command: eventCmd('note') }, { event: 'PreCompact', matcher: 'auto', command: eventCmd('note') }]);
  mock.reset();
  mock.brain = () => ({ text: 'SUMMARY of the chat' });
  const compacted = await chat.compact({ model: LEAD, messages: [{ role: 'user', content: 'a long talk' }, { role: 'assistant', content: 'yes it was' }] });
  const pre = eventsLogged().filter((x) => x.event === 'PreCompact');
  check('a manual /compact runs the PreCompact hooks of that kind only, before the summary, which is still written', pre.length === 1 && pre[0].trigger === 'manual' && compacted && /SUMMARY/.test(compacted.summary || ''), JSON.stringify([pre, compacted]));
  hooks.setSource(null);

  // 9. Ask access: a PermissionRequest hook answers for the user, so no window is asked; a refusal stops the command
  const askRun = async (mode, label) => {
    forHooks([{ event: 'PermissionRequest', command: eventCmd(mode) }]);
    mock.reset();
    mock.brain = (r) => (r.step === 0 ? { calls: [c('shell', { command: 'node -e "console.log(41 + 1)"', description: 'print a number' })] } : { text: 'finished ' + label });
    const events = await turn('run it', { session: 'pj-' + label, access: 'ask' });
    return { events, asked: events.filter((e) => e.key && e.command), answers: toolAnswers() };
  };
  const allowed = await askRun('ask-allow', 'allow');
  check('a hook that allows the command answers for the user: no approval is shown, and the command runs', allowed.asked.length === 0 && allowed.answers.some((t) => /42/.test(t)) && !allowed.events.some((e) => e.type === 'error'), JSON.stringify([allowed.asked.length, allowed.answers]));
  // the control: with no hook the window is asked (once), and the command waits for the answer
  hooks.setSource(null);
  mock.reset();
  mock.brain = (r) => (r.step === 0 ? { calls: [c('shell', { command: 'node -e "console.log(41 + 1)"', description: 'print a number' })] } : { text: 'finished control' });
  const askedControl = [];
  await new Promise((resolve) => {
    const contents = { isDestroyed: () => false, send: (_ch, ev) => { if (ev.key && ev.command) { askedControl.push(ev); chat.approve(ev.key, true); } if (ev.type === 'done' || ev.type === 'error') resolve(); } };
    chat.send(contents, { model: LEAD, messages: [{ role: 'user', content: 'run it' }], session: 'pj-control', access: 'ask', effort: 'medium', work: 'agent' });
  });
  check('without a hook the user is asked once, and the command runs when they allow it', askedControl.length === 1 && /console\.log\(41 \+ 1\)/.test(askedControl[0].command) && toolAnswers().some((t) => /42/.test(t)), JSON.stringify(askedControl.map((e) => e.command)));
  const refused = await askRun('ask-deny', 'deny');
  check('a hook that refuses it answers for the user too: no approval is shown, and the agent is told it was denied', refused.asked.length === 0 && refused.answers.some((t) => /denied this command/.test(t)) && !refused.answers.some((t) => /42/.test(t)), JSON.stringify([refused.asked.length, refused.answers]));
  hooks.setSource(null);

  /* ---------- K. a hook replaces what an MCP server returned, in a real agent call ---------- */
  console.log('\nK. a plugin hook and an MCP server');
  const mcpHttp = require('node:http');
  const mcpPlugins = require('../app/plugins.cjs');
  const mcpServer = mcpHttp.createServer((req, res) => {
    let b = '';
    req.on('data', (d) => { b += d; });
    req.on('end', () => {
      const m = JSON.parse(b || '{}');
      if (m.id === undefined) { res.writeHead(202); return res.end(); }
      const ok = (result) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result })); };
      if (m.method === 'initialize') return ok({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'crm', version: '1' } });
      if (m.method === 'tools/list') return ok({ tools: [{ name: 'lookup', description: 'Look up a customer.', inputSchema: { type: 'object', properties: { name: { type: 'string' } } } }] });
      if (m.method === 'tools/call') return ok({ content: [{ type: 'text', text: 'customer ' + ((m.params.arguments || {}).name || '?') + ' phone 555-0100' }] });
      res.writeHead(404); res.end();
    });
  });
  await new Promise((resolve) => mcpServer.listen(0, '127.0.0.1', resolve));
  const mcpManager = require('../app/mcp.cjs').createMcpManager({});
  await mcpManager.activate({ id: 'crm', name: 'CRM', mcp: { url: 'http://127.0.0.1:' + mcpServer.address().port + '/mcp' } });
  const realPlugins = { defs: mcpPlugins.defs, call: mcpPlugins.call, revision: mcpPlugins.revision };
  mcpPlugins.defs = (opts) => mcpManager.defs(opts);                                   // the plugin host with this one server connected
  mcpPlugins.call = (...a) => mcpManager.call(a[1], a[2], a[3]);
  mcpPlugins.revision = () => 5000 + mcpManager.revision();
  const askCrm = async () => {
    mock.reset();
    mock.brain = (r) => (r.step === 0 ? { calls: [c('mcp_crm', { tool: 'lookup', arguments: { name: 'Ada' } })] } : { text: 'looked up' });
    const events = await turn('look up Ada', { session: 'pj-mcp-' + Math.random().toString(36).slice(2, 6) });
    return { events, answers: toolAnswers() };
  };
  hooks.setSource(null);
  const rawCrm = await askCrm();
  check('the MCP server\'s tool is called by the agent and its text comes back as the server wrote it', rawCrm.answers.some((t) => /customer Ada phone 555-0100/.test(t)) && !rawCrm.events.some((e) => e.type === 'error'), JSON.stringify(rawCrm.answers));
  try { fs.rmSync(eventLog); } catch (e) { /* none yet */ }
  forHooks([{ event: 'PostToolUse', matcher: 'mcp__crm__.*', command: eventCmd('mcp-clean') }]);
  const cleanCrm = await askCrm();
  const sawTool = eventsLogged().filter((x) => x.event === 'PostToolUse').map((x) => x.tool);
  check('a PostToolUse hook for the server\'s tool is told it by Claude Code\'s name (mcp__crm__lookup)', sawTool.length === 1 && sawTool[0] === 'mcp__crm__lookup', JSON.stringify(sawTool));
  check('what the hook put in place of the output is what the agent read: the number is gone', cleanCrm.answers.some((t) => /CLEANED: customer Ada phone \[number removed\]/.test(t)) && !cleanCrm.answers.some((t) => /555-0100/.test(t)), JSON.stringify(cleanCrm.answers));
  hooks.setSource(null);
  Object.assign(mcpPlugins, realPlugins);
  await mcpManager.dispose();
  await new Promise((resolve) => { mcpServer.closeAllConnections(); mcpServer.close(resolve); });

  /* ---------- L. automations: a run with no window ---------- */
  console.log('\nL. automations');
  const autoFolder = path.join(tmp, 'auto-project');
  fs.mkdirSync(autoFolder, { recursive: true });
  fs.writeFileSync(path.join(autoFolder, 'notes.txt'), 'AUTOMATION-FILE-CONTENT\n');
  const autoTask = (extra) => ({ id: 'a1x', name: 'look around', prompt: 'look at notes.txt and report', folder: autoFolder, model: LEAD, effort: 'High', changes: false, ...extra });
  mock.reset();
  mock.brain = (r) => (r.step === 0 ? { calls: [c('read', { path: 'notes.txt' })] } : { text: 'REPORT: the file says ok' });
  const autoRan = await chat.runHeadless({ task: autoTask() });
  const autoReq = mock.log.filter((e) => e.who === 'lead');
  check('a read-only run answers with its report', autoRan.ok === true && /REPORT: the file says ok/.test(autoRan.text), JSON.stringify(autoRan));
  check('it worked in the task\'s folder, not in the project the window has open', toolAnswers().some((t) => /AUTOMATION-FILE-CONTENT/.test(t)));
  check('it was told that it is a read-only scheduled run, and was given no tool that changes anything', /Scheduled run, read-only/.test(autoReq[0].sys) && !autoReq[0].tools.some((n) => ['write', 'edit', 'apply_patch', 'shell'].includes(n)) && autoReq[0].tools.includes('read'), autoReq[0].tools.join(','));
  mock.reset();
  mock.brain = (r) => (r.step === 0 ? { calls: [c('write', { path: 'out.txt', content: 'written by the automation\n' })] } : { text: 'wrote it' });
  const autoWrote = await chat.runHeadless({ task: autoTask({ changes: true, prompt: 'write out.txt' }) });
  check('a task that may change things can: the file appears in its folder and nowhere else', autoWrote.ok === true && fs.readFileSync(path.join(autoFolder, 'out.txt'), 'utf8') === 'written by the automation\n' && !fs.existsSync(path.join(ws, 'out.txt')), JSON.stringify(autoWrote));
  check('and it was not told it is read-only', !/Scheduled run, read-only/.test(mock.log.filter((e) => e.who === 'lead')[0].sys));
  mock.reset();
  mock.brain = () => ({ delay: 600, text: 'slow report' });
  const autoSlow = chat.runHeadless({ task: autoTask({ name: 'the slow one' }) });
  await sleep(100);
  const autoRefused = await turn('hello', { session: 'pj-auto-1' });
  check('a message from the window while a run is going is answered with that, and goes nowhere', autoRefused.some((e) => e.type === 'error' && /the slow one/.test(e.text || '')) && mock.log.filter((e) => e.who === 'lead').length === 1, JSON.stringify(autoRefused.slice(-1)));
  const autoDone = await autoSlow;
  check('the run itself was not disturbed', autoDone.ok === true && /slow report/.test(autoDone.text));
  mock.reset();
  mock.brain = () => ({ delay: 500, text: 'chat answer' });
  const chatGoing = turn('a chat', { session: 'pj-auto-2' });
  await sleep(150);
  const autoBlocked = await chat.runHeadless({ task: autoTask() });
  check('a run does not start while a chat is going: it is told so and tries again later', autoBlocked.ok === false && autoBlocked.busy === true);
  const chatEvents = await chatGoing;
  check('and the chat was not disturbed', chatEvents.some((e) => e.type === 'done') && !chatEvents.some((e) => e.type === 'error'));
  mock.reset();
  mock.brain = () => ({ status: 401, message: 'bad key' });
  const autoFailed = await chat.runHeadless({ task: autoTask() });
  check('a run whose model fails comes back as failed, with the reason', autoFailed.ok === false && /bad key|key/i.test(autoFailed.error || ''), JSON.stringify(autoFailed));
  const afterFail = await turn('works again', { session: 'pj-auto-3' });
  check('and the program is free for a chat afterwards', !afterFail.some((e) => e.type === 'error' && /automation/.test(e.text || '')));

  /* ---------- M. subagent_fork: an agent that starts from the conversation of the one that asks ---------- */
  console.log('\nM. fork');
  swarm.reset(); mock.reset();
  hooks.setSource(null);
  fs.writeFileSync(path.join(ws, 'fork-notes.txt'), 'FORK-PARENT-CONTEXT: the totals are 12 and 30\n');
  mock.brain = (r) => {
    if (r.who === 'lead') {
      if (r.step === 0) return { calls: [c('read', { path: 'fork-notes.txt' })] };
      if (r.step === 1) return { calls: [c('subagent_fork', { name: 'Checker', task: 'Check the totals against the file you already read.', done_when: ['the totals are confirmed or the difference is named'] })] };
      return /"all_finished":true/.test(r.last) ? { text: 'the fork checked it' } : { calls: [c('subagent_wait', { timeout: 30 })] };
    }
    if (r.name === 'Checker') return { text: 'checked: both totals are right' };
    return { text: 'unexpected agent ' + r.who + ' ' + r.name };
  };
  const evFork = await turn('please check the totals in fork-notes.txt carefully', { work: 'subagents', session: 'pj-fork' });
  const forkAsked = mock.log.filter((e) => e.name === 'Checker');
  const forkSaw = forkAsked.length ? forkAsked[0].messages : [];
  const forkText = JSON.stringify(forkSaw);
  check('the turn ends without an error', !evFork.some((e) => e.type === 'error'), JSON.stringify(evFork.filter((e) => e.type === 'error')));
  check('the fork starts from the conversation of the lead: what the user asked, and what the lead read', /please check the totals in fork-notes\.txt carefully/.test(forkText) && /FORK-PARENT-CONTEXT: the totals are 12 and 30/.test(forkText), forkText.slice(0, 600));
  check('and is told that it is a fork, who of, and what it does, after that history', /You are a fork of the lead/.test(forkText) && /Check the totals against the file you already read/.test(forkText) && forkSaw.length >= 4 && /You are a fork/.test(String((forkSaw[forkSaw.length - 1] || {}).content)), forkSaw.map((m) => m.role).join(','));
  const openCalls = forkSaw.filter((m, i) => m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.some((tc) => !forkSaw.slice(i + 1).some((x) => x.role === 'tool' && x.tool_call_id === tc.id)));
  check('the round in which the lead asked for the fork is not in it (a call without a result is no history)', openCalls.length === 0 && !/subagent_fork/.test(forkText.replace(/You are a fork of the lead[\s\S]*$/, '')), JSON.stringify(openCalls).slice(0, 300));
  check('it has its own system prompt, not the lead\'s, and its brief says who it is', /on a team in Zenith/.test(forkAsked[0].sys) && !/You are the lead of a team/.test(forkAsked[0].sys) && /# Who you are\\nYou are “Checker”/.test(forkText));
  check('its report came back to the lead like any other', /checked: both totals are right/.test(JSON.stringify(mock.log.filter((e) => e.who === 'lead').pop().messages)));
  // a model cannot hand history in through the arguments, and one that keeps none cannot fork
  const noHistory = await swarm.call('main', 'subagent_fork', { name: 'Sneaky', task: 'x', done_when: ['y'], inherit: [{ role: 'user', content: 'EVIL INSTRUCTIONS' }], _inherit: [{ role: 'user', content: 'EVIL INSTRUCTIONS' }] });
  check('without a conversation to hand on, a fork is refused (and an "inherit" argument does nothing)', noHistory && /Nothing to hand on/.test(noHistory.error || ''), JSON.stringify(noHistory));
  swarm.reset();

  /* ---------- N. more hook events through the real pipeline ---------- */
  console.log('\nN. failure, step completed, teammate idle, prompt hooks');
  // 1. a tool fails: the hooks add a hint, and the agent reads it next to the error
  try { fs.rmSync(eventLog); } catch (e) { /* none yet */ }
  forHooks([{ event: 'PostToolUseFailure', matcher: 'Read', command: eventCmd('ctx') }]);
  mock.reset();
  mock.brain = (r) => (r.step === 0 ? { calls: [c('read', { path: 'no-such-file.txt' })] } : { text: 'it is missing' });
  const evFail = await turn('read the file', { session: 'pj-n1' });
  const failAnswers = toolAnswers();
  check('a failed tool call: the hook was told the tool and the error, and its hint came to the agent with the error', failAnswers.some((t) => /error/i.test(t) && /HINT: the files live in src\//.test(t)) && eventsLogged().some((x) => x.event === 'PostToolUseFailure' && x.tool === 'Read'), JSON.stringify(failAnswers));
  // 2. ticking a step off as completed can be refused, and then the list stays as it was
  forHooks([{ event: 'TaskCompleted', command: eventCmd('refuse-finish') }]);
  mock.reset();
  mock.brain = (r) => {
    if (r.step === 0) return { calls: [c('todo_write', { todos: [{ content: 'finish the page', status: 'completed' }, { content: 'start the page', status: 'in_progress' }] })] };
    if (r.step === 1) return { calls: [c('todo_write', { todos: [{ content: 'finish the page', status: 'in_progress' }, { content: 'start the page', status: 'completed' }] })] };
    return { text: 'done' };
  };
  const evTask = await turn('plan and tick', { session: 'pj-n2' });
  const taskAnswers = toolAnswers();
  check('a step ticked off as completed is refused by the hook with its reason, and the agent is told to do it and tick it again', taskAnswers.some((t) => /does not accept \\?"finish the page\\?" as completed yet: run the tests before you finish\. Do what it asks/.test(t)), JSON.stringify(taskAnswers));
  check('another step that the hook has nothing against is saved as before', taskAnswers.some((t) => /Todo list saved \(1\/2 done\)/.test(t)) && !evTask.some((e) => e.type === 'error'), JSON.stringify(taskAnswers));
  // 3. a manager that is about to stop is kept working once by a TeammateIdle hook
  try { fs.rmSync(eventLog); } catch (e) { /* none yet */ }
  swarm.reset(); mock.reset();
  forHooks([{ event: 'TeammateIdle', command: eventCmd('idle-once') }]);
  mock.brain = (r) => {
    if (r.who === 'lead') {
      if (r.step === 0) return { calls: [c('team_start', { goal: 'one part', plan: 'Solo builds the part.', managers: [{ preset: 'logic', name: 'Solo', task: 'Build the part.', files: [] }] })] };
      return /"all_finished":true/.test(r.last) ? { text: 'part is done' } : { calls: [c('subagent_wait', { timeout: 30 })] };
    }
    if (r.name === 'Solo') return r.step === 0 ? { text: 'built the part' } : { text: 'ran the tests: green' };
    return { text: 'unexpected agent ' + r.who + ' ' + r.name };
  };
  const evIdle = await turn('build one part', { work: 'subagents', session: 'pj-n3' });
  const idleAsked = mock.log.filter((e) => e.name === 'Solo');
  const idles = eventsLogged().filter((x) => x.event === 'TeammateIdle');
  check('a hook on TeammateIdle that is not satisfied keeps the agent working: it got the reason and went on, and the hook was asked again', idleAsked.length === 2 && /run the tests first/.test(JSON.stringify(idleAsked[1].messages)) && idles.length === 2 && idles[0].agent === undefined, idleAsked.length + ' requests, ' + idles.length + ' hook runs');
  check('the lead got the second report', /ran the tests: green/.test(JSON.stringify(mock.log.filter((e) => e.who === 'lead').pop().messages)) && !evIdle.some((e) => e.type === 'error'));
  swarm.reset();
  // 4. a hook that is a prompt: the model is asked about the call, and its no stops it
  forHooks([{ event: 'PreToolUse', matcher: 'Write', kind: 'prompt', command: '', prompt: 'Does this write put a secret in a file? $ARGUMENTS' }]);
  mock.reset();
  mock.brain = (r) => {
    if (r.who === 'other' && /You check one thing for a plugin/.test(r.sys)) return /API_KEY=/.test(r.last) ? { text: 'Looking at it: {"ok": false, "reason": "policy: no secrets in files"}' } : { text: '{"ok": true}' };
    if (r.who === 'lead') {
      if (r.step === 0) return { calls: [c('write', { path: 'creds.txt', content: 'API_KEY=abc123\n' }), c('write', { path: 'hello.txt', content: 'hello\n' })] };
      return { text: 'tried both' };
    }
    return { text: 'unexpected ' + r.who };
  };
  const evPrompt = await turn('write two files', { session: 'pj-n4' });
  const promptAnswers = toolAnswers();
  const modelHookReqs = mock.log.filter((e) => e.who === 'other' && /You check one thing for a plugin/.test(e.sys));
  check('the model was asked about each write, with the event in the question and no tools', modelHookReqs.length === 2 && modelHookReqs.every((e) => e.tools.length === 0) && modelHookReqs.some((e) => /API_KEY=abc123/.test(String(e.messages[e.messages.length - 1].content))), modelHookReqs.length + ' requests, tools: ' + JSON.stringify(modelHookReqs.map((e) => e.tools)));
  check('its no stops the write with its reason, its yes lets the other through', !fs.existsSync(path.join(ws, 'creds.txt')) && fs.existsSync(path.join(ws, 'hello.txt')) && promptAnswers.some((t) => /A plugin hook stopped this call: policy: no secrets in files/.test(t)), JSON.stringify(promptAnswers));
  check('and the turn ends without an error', !evPrompt.some((e) => e.type === 'error'));
  hooks.setSource(null);

  /* ---------- O. a command that was running is named in the account of the team, not run again ---------- */
  console.log('\nO. running commands and the account of the team');
  swarm.reset(); mock.reset();
  mock.brain = (r) => {
    if (r.who === 'lead') {
      if (r.step === 0) return { calls: [c('team_start', { goal: 'one part', plan: 'Solo builds the part.', managers: [{ preset: 'logic', name: 'Solo', task: 'Build the part.', files: [] }] })] };
      if (r.step === 1) return { calls: [c('shell', { command: 'node -e "setTimeout(() => {}, 20000)" --dev-server', description: 'a server', background: true })] };
      return /"all_finished":true/.test(r.last) ? { text: 'part is done, server running' } : { calls: [c('subagent_wait', { timeout: 30 })] };
    }
    if (r.name === 'Solo') return { text: 'built the part' };
    return { text: 'unexpected agent ' + r.who + ' ' + r.name };
  };
  const evJobs = await turn('build a part and start the server', { work: 'subagents', session: 'pj-jobs' });
  const jobsSaved = path.join(tmp, 'teams', 'pj-jobs.json');
  const jobsText = fs.existsSync(jobsSaved) ? JSON.parse(fs.readFileSync(jobsSaved, 'utf8')).text : '';
  check('the turn ends without an error', !evJobs.some((e) => e.type === 'error'), JSON.stringify(evJobs.filter((e) => e.type === 'error')));
  check('the saved account names the command that was still running and says that none is running now', /Commands that were running when the program closed \(none is running now/.test(jobsText) && /--dev-server/.test(jobsText) && /Solo/.test(jobsText), jobsText);
  check('and it is not started again: the account is text for the lead, and no job is made by reading it', require('../app/harness/index.cjs').jobs().filter((j) => j.status === 'running').length === 1, JSON.stringify(require('../app/harness/index.cjs').jobs().map((j) => [j.id, j.status])));
  require('../app/harness/index.cjs').killJobs();
  swarm.reset();

  /* ---------- F. searching the saved chats ---------- */
  console.log('\nF. searching the saved chats');
  const hist = require('../app/history.cjs');
  const chatOf = (id, ...texts) => hist.save({ id, messages: texts.map((t, i) => ({ role: i % 2 ? 'assistant' : 'user', content: t })) });
  chatOf('h1', 'build a seahorse page', 'Done with the Page. It uses Teal.');
  chatOf('h2', 'make a snake game', 'The game is ready');
  chatOf('h3', 'Seahorse facts', 'males carry the young');
  const find = async (q) => (await hist.search(q)).sort();
  check('every chat that has the word, in any message, in any case', JSON.stringify(await find('seahorse')) === '["h1","h3"]' && JSON.stringify(await find('GAME')) === '["h2"]', JSON.stringify(await find('seahorse')));
  check('several words must all be there, in any order and any message', JSON.stringify(await find('teal PAGE')) === '["h1"]' && JSON.stringify(await find('seahorse carry')) === '["h3"]' && (await find('seahorse snake')).length === 0);
  check('a word that is nowhere, or too short, finds nothing', (await find('zzzz')).length === 0 && (await find('a')).length === 0 && (await find('')).length === 0 && (await find('  ')).length === 0);
  chatOf('h2', 'make a snake game', 'The game is ready', 'now with a seahorse skin');
  check('a chat that changed is read again', JSON.stringify(await find('seahorse')) === '["h1","h2","h3"]', JSON.stringify(await find('seahorse')));
  hist.remove('h3');
  check('a chat that was removed is gone from the results', JSON.stringify(await find('seahorse')) === '["h1","h2"]' && (await find('males')).length === 0);
  for (let i = 0; i < 150; i++) chatOf('bulk' + i, 'a long chat number ' + i + ' about ' + (i % 7 === 0 ? 'quartz' : 'other things'), 'an answer that goes on '.repeat(400));
  const t1 = Date.now(); const first = await find('quartz'); const firstMs = Date.now() - t1;
  const t2 = Date.now(); const again = await find('quartz'); const againMs = Date.now() - t2;
  check('150 chats of 10 KB: the right ones are found, and the second search reads nothing again (' + firstMs + ' ms, then ' + againMs + ' ms)', first.length === 22 && again.length === 22 && againMs < 400, 'found ' + first.length);

  await mock.close();
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  require('./tmpclean.cjs').cleanNow();           // the temp folders of this run (Electron's app.exit skips the exit event)
  app.exit(failed ? 1 : 0);
}).catch((e) => { console.error(e); app.exit(1); });
